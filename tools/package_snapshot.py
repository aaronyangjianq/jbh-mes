"""Build a private offline MES application from read-only page captures."""

import argparse
import copy
import csv
import hashlib
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SECRET = re.compile(r"密码|口令|密钥|令牌|password|passwd|secret|token|authorization|cookie", re.I)
TOKEN_URL = re.compile(r"([?&](?:token|access_token|ticket|code|password)=)[^&\s]+", re.I)
PHONE = re.compile(r"手机|联系电话|联系方式|个人电话|mobile phone|phone number", re.I)
REDACT = "〔已隐去〕"


def read_catalog():
    script = "global.window={};require(process.argv[1]);process.stdout.write(JSON.stringify(window.MES_CATALOG))"
    data = subprocess.check_output(["node", "-e", script, str(ROOT / "catalog.js")])
    return {p["path"]: p for g in json.loads(data) for p in g["pages"]}


def scrub(value):
    if isinstance(value, list):
        return [scrub(item) for item in value]
    if isinstance(value, dict):
        clean = {k: scrub(v) for k, v in value.items() if not SECRET.search(k)}
        columns = clean.get("columns", [])
        if columns and "rows" in clean:
            hidden = [i for i, col in enumerate(columns) if SECRET.search(str(col)) or PHONE.search(str(col))]
            for row in clean["rows"]:
                if isinstance(row, list):
                    for i in hidden:
                        if i < len(row) and row[i]:
                            row[i] = REDACT
        if isinstance(clean.get("fields"), list):
            for field in clean["fields"]:
                if isinstance(field, list) and len(field) >= 2 and (SECRET.search(str(field[0])) or PHONE.search(str(field[0]))):
                    field[1] = REDACT if field[1] else ""
        return clean
    if isinstance(value, str):
        return TOKEN_URL.sub(r"\1" + REDACT, value)
    return value


def table_rows(page):
    return [len(table.get("rows", [])) for table in page.get("tables", [])]


def rank(page):
    counts = table_rows(page)
    return (page.get("scopeYear") == 2026, counts[0] if counts else 0, page.get("total") or 0, sum(counts[1:]),
            bool(page.get("complete")), str(page.get("capturedAt") or ""))


def combine(snapshots):
    # Repeated captures commonly include the first page twice, or an empty loading state.
    candidates = list(snapshots)
    runs = {}
    for p in snapshots:
        if all(p.get(k) is not None for k in ("pageNumber", "pageSize", "queryKey")):
            n, size = p["pageNumber"], p["pageSize"]
            if isinstance(n, int) and n > 0 and isinstance(size, int) and size > 0:
                key = (p["queryKey"], size, p.get("total"))
                group = runs.setdefault(key, {})
                if n not in group or rank(group[n]) < rank(p):
                    group[n] = p
    for (_, size, total), by_number in runs.items():
        if 1 not in by_number or not by_number[1].get("tables"):
            continue
        merged = copy.deepcopy(by_number[1])
        merged["tables"][0]["rows"] = []
        numbers = []
        for n, part in sorted(by_number.items()):
            if not part.get("tables") or part["tables"][0]["columns"] != merged["tables"][0]["columns"]:
                continue
            merged["tables"][0]["rows"].extend(part["tables"][0]["rows"])
            numbers.append(n)
        merged["capturedPageNumbers"] = numbers
        merged["complete"] = (isinstance(total, int) and len(merged["tables"][0]["rows"]) == total
                              and numbers == list(range(1, max(1, (total + size - 1) // size) + 1)))
        candidates.append(merged)
    best = copy.deepcopy(max(candidates, key=rank))
    for part in sorted(snapshots, key=rank, reverse=True):
        for k in ("details", "rowDetails", "detailsByRow", "variants"):
            if isinstance(part.get(k), dict):
                best.setdefault(k, {})
                for identifier, content in part[k].items():
                    best[k].setdefault(identifier, content)
        for k in ("panels", "groups", "filters", "actions", "buttons", "text"):
            if not best.get(k) and part.get(k):
                best[k] = part[k]
    return best


def status(page):
    if page is None:
        return "待采集"
    total = page.get("total")
    counts = table_rows(page)
    if total == 0 and page.get("complete") and not sum(counts):
        return "当前查询为空"
    if counts and isinstance(total, int) and total > 0:
        return "主表行数核齐" if page.get("complete") and total == counts[0] else "主表部分采集"
    if any(counts):
        return "已采明细，总数待核"
    return "已查看页面，按当前条件展示"


def json_for_script(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def add_arco_captures(src, catalog, by_path):
    """Verify live collector fragments before adding them to a private package."""
    def digest(obj):
        encoded = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()

    for manifest_file in sorted(src.rglob("manifest.json")):
        manifest = json.loads(manifest_file.read_text(encoding="utf-8-sig"))
        if manifest.get("format") != "mes-arco-pages-v1":
            continue
        identity = manifest["identity"]
        title = identity["title"].split(" - ")[-1].strip()
        paths = [path for path, schema in catalog.items() if schema["title"] == title]
        if len(paths) != 1:
            raise ValueError(f"无法从浏览器标题确定唯一正式菜单：{title}")
        key = paths[0]
        group, title = key.split("/", 1)
        rows, stamp, totals = [], None, []
        for expected, part in enumerate(sorted(manifest_file.parent.glob("page-*.json")), 1):
            data = json.loads(part.read_text(encoding="utf-8-sig"))
            if (part.name != f"page-{expected:08d}.json" or data["number"] != expected
                    or digest(identity) != data["identityDigest"] or digest(data["rows"]) != data["rowsDigest"]):
                raise ValueError(f"分页或摘要校验失败：{part.name}")
            rows.extend(data["rows"])
            if len(rows) != data["cumulativeRows"]:
                raise ValueError(f"分页累计行数不符：{part.name}")
            totals.append(data["total"])
            stamp = data["capturedAt"]
        if not totals:
            continue
        if len(rows) != manifest["rowsSaved"] or len(totals) != manifest["pagesSaved"]:
            raise ValueError(f"请先恢复采集或核对清单：{manifest_file.name}")
        total = totals[-1]
        complete = bool(manifest.get("sourceComplete") and len(set(totals)) == 1 and total == len(rows))
        page = {"title": title, "group": group, "capturedAt": stamp, "source": "MES 页面只读分页",
                "total": total, "complete": complete, "queryDescription": identity["query"],
                "tables": [{"title": title, "columns": identity["columns"], "rows": rows}],
                "notes": f"已读取 {len(totals)} 页。首次显示 {totals[0]} 条，末次显示 {total} 条。"}
        by_path.setdefault(key, []).append(scrub(page))


def build(src, out):
    if out.resolve().is_relative_to(ROOT):
        raise ValueError("含业务数据的文件须输出至代码仓库之外")
    catalog = read_catalog()
    expected = dict.fromkeys(catalog)
    expected["主页/主页"] = None
    by_path = {}
    for f in sorted(src.glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or "pages" not in data:
            continue
        for name, p in data["pages"].items():
            if not isinstance(p, dict):
                raise ValueError(f"{f.name}: invalid page {name}")
            by_path.setdefault(name, []).append(scrub(p))
    add_arco_captures(src, catalog, by_path)
    if not by_path:
        raise ValueError("输入目录中没有已采集的页面")
    pages = {key: combine(parts) for key, parts in by_path.items()}
    out.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    output = {"schemaVersion": 1, "generatedAt": stamp, "pages": pages}
    source = out / "国内MES-正式页面快照.json"
    source.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    manifest = out / "国内MES-逐页采集清单.csv"
    with manifest.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["模块", "页面", "数据覆盖", "正式页面显示条数", "已采主表行", "其余表已采行",
                         "查询条件（页面当前值）", "快照时间", "页面备注"])
        for key in dict.fromkeys([*expected, *pages]):
            p = pages.get(key)
            scope = "、".join(f"{v['label']}={v['value']}" for v in (p or {}).get("filters", [])
                             if isinstance(v, dict) and v.get("label") and v.get("value"))
            counts = table_rows(p or {})
            group, _, title = key.partition("/")
            writer.writerow([group, title, status(p), (p or {}).get("total"), counts[0] if counts else 0,
                             sum(counts[1:]), (p or {}).get("queryDescription") or scope,
                             (p or {}).get("capturedAt"), (p or {}).get("notes")])
    index = (ROOT / "index.html").read_text(encoding="utf-8")
    if "<!-- MES_SNAPSHOT -->" not in index:
        raise ValueError("HTML 模板缺少快照插入位置")
    index = index.replace("<!-- MES_SNAPSHOT -->", "<script data-mes-embedded>window.MES_SNAPSHOT=" + json_for_script(output) + ";</script>")
    for name in re.findall(r'<script src="([\w.-]+\.js)"></script>', index):
        code = (ROOT / name).read_text(encoding="utf-8")
        index = index.replace(f'<script src="{name}"></script>', "<script>" + code.replace("</script", "<\\/script") + "</script>")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    index = index.replace('<link rel="stylesheet" href="styles.css">', "<style>" + css + "</style>")
    html = out / "国内MES-正式数据离线原型.html"
    html.write_text(index, encoding="utf-8")
    bundle = out / "国内MES-离线原型与数据.zip"
    with zipfile.ZipFile(bundle, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for path in (html, source, manifest):
            z.write(path, path.name)
    print(json.dumps({"catalog": len(catalog), "observed": len(catalog.keys() & pages.keys()),
                      "unmatched": list(pages.keys() - expected.keys()), "files": [p.name for p in (html, source, manifest, bundle)]}, ensure_ascii=False))


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--input", type=Path, required=True)
    args.add_argument("--output", type=Path, required=True)
    config = args.parse_args()
    build(config.input, config.output)
