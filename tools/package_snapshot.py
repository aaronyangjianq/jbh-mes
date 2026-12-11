"""Build a private offline MES application from read-only page captures."""

import argparse
from snapshot_coverage import merge_pages, write_coverage, write_parent_coverage
import year_archive
import csv
import hashlib
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sqlite3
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
            rows = []
            for row in clean["rows"]:
                if isinstance(row, list):
                    values = [str(cell).strip() for cell in row if cell is not None and str(cell).strip()]
                    if not values or values in (["暂无数据"], ["暂无记录"]):
                        continue
                rows.append(row)
            clean["rows"] = rows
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

    yearly = []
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
        if key in year_archive.NAMES.values():
            yearly.append(manifest_file.parent)
            continue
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
    return yearly


def build(src, out, baselines=()):
    if out.resolve().is_relative_to(ROOT):
        raise ValueError("含业务数据的文件须输出至代码仓库之外")
    catalog = read_catalog()
    expected = dict.fromkeys(catalog)
    expected["主页/主页"] = None
    by_path = {}
    files = dict.fromkeys([*baselines, *sorted(src.rglob("*.json"))])
    for f in files:
        if f.name == "manifest.json" or re.fullmatch(r"page-\d+\.json", f.name):
            continue
        if f.resolve().is_relative_to(out.resolve()):
            continue
        data = json.loads(f.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or not isinstance(data.get("pages"), dict):
            continue
        for name, p in data["pages"].items():
            if not isinstance(p, dict):
                raise ValueError(f"{f.name}: invalid page {name}")
            by_path.setdefault(name, []).append(scrub(p))
    yearly = add_arco_captures(src, catalog, by_path)
    if not by_path and not yearly:
        raise ValueError("输入目录中没有已采集的页面")
    pages = {key: merge_pages(parts, key) for key, parts in by_path.items()}
    out.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    output = {"schemaVersion": 1, "generatedAt": stamp, "pages": pages}
    source = out / "国内MES-正式页面快照.json"
    source.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    extra = []
    if yearly:
        archive = out / "国内MES-年度分页数据.sqlite"
        with sqlite3.connect(archive) as db:
            year_archive.initialize(db)
            batches = year_archive.read_batches(source)
            year_archive.import_snapshot(db, source, batches)
            for directory in yearly:
                year_archive.import_manifest(db, directory, batches)
            summary = out / "国内MES-年度分片核对.json"
            summary.write_text(json.dumps(year_archive.list_runs(db), ensure_ascii=False, indent=2), encoding="utf-8")
        extra = [archive,summary]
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
    detail_manifest = out / "国内MES-主表与逐父键分区核对.csv"
    audit = write_coverage(detail_manifest, catalog, pages)
    parent_manifest = out / "国内MES-逐父行只读详情核对.csv"
    write_parent_coverage(parent_manifest, catalog, pages)
    extra.append(parent_manifest)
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
        for path in (html, source, manifest, detail_manifest, *extra):
            z.write(path, path.name)
    print(json.dumps({"catalog": len(catalog), "observed": len(catalog.keys() & pages.keys()),
                      "parentKeys": sum(r["保存了详情的父键数"] for r in audit),
                      "unmatched": list(pages.keys() - expected.keys()), "files": [p.name for p in (html, source, manifest, detail_manifest, *extra, bundle)]}, ensure_ascii=False))


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--input", type=Path, required=True)
    args.add_argument("--output", type=Path, required=True)
    args.add_argument("--baseline", action="append", type=Path, default=[],
                      help="已有私有快照；可以重复指定，保留已核齐的主表与已有详情")
    config = args.parse_args()
    build(config.input, config.output, config.baseline)
