"""Incrementally archive the three large domestic MES lists from verified, private UI captures."""

import argparse
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import re
import sqlite3


ROOT = Path(__file__).resolve().parents[1]
TEST = "生产管理/测试数据"
PC = "生产管理/上位机测试数据"
SN = "生产管理/SN管理"
BATCH = "生产管理/生产批次"
NAMES = {p.partition("/")[2]: p for p in (TEST, PC, SN)}
DAY = re.compile(r"(?<!\d)(20\d\d-\d{2}-\d{2})(?!\d)")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(encode(value).encode("utf-8")).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def parsed_days(text):
    return [date.fromisoformat(d) for d in DAY.findall(text)]


def selected(filters):
    result = {}
    for f in filters:
        if isinstance(f, dict):
            label, shown = f.get("label"), f.get("value")
        else:
            label, inputs, values = f
            shown = " ".join([*[str(i[1]) for i in inputs if i[1]], *[str(v) for v in values if v]])
        if label and shown:
            result[str(label).rstrip("：:").strip()] = str(shown)
    return result


def classification(path, filters, batches):
    values = selected(filters)
    if path == SN:
        batch = values.get("生产批次号")
        if not batch or set(values) != {"生产批次号"} or batch not in batches:
            return "", "", "生产年份未核", ""
        day = batches[batch]
        return day, day, "按已核生产批次", batch
    dates = parsed_days(values.get("操作时间", ""))
    if len(dates) != 2 or dates[0] > dates[1] or any(d.year != 2026 for d in dates):
        return "", "", "日期范围未核", ""
    return dates[0].isoformat(), dates[1].isoformat(), ("操作时间" if set(values) == {"操作时间"} else "操作时间＋其他筛选"), ""


def read_batches(snapshot):
    batches = {}
    if snapshot:
        page = read(snapshot).get("pages", {}).get(BATCH, {})
        for table in page.get("tables", [])[:1]:
            cols = table["columns"]
            if not {"生产批次号", "生产时间"}.issubset(cols):
                continue
            for row in table["rows"]:
                key = str(row[cols.index("生产批次号")]).strip()
                days = parsed_days(str(row[cols.index("生产时间")]))
                if key and len(days) == 1 and days[0].year == 2026:
                    stamp = days[0].isoformat()
                    if key in batches and stamp != batches[key]:
                        raise ValueError("同一生产批次有冲突的生产日期")
                    batches[key] = stamp
    return batches


def initialize(db):
    db.executescript("""
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, path TEXT NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL,
        scope TEXT NOT NULL, batch TEXT NOT NULL, columns_json TEXT NOT NULL,
        description TEXT, source_total INTEGER, complete INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chunks (
        run TEXT REFERENCES runs(id), page INTEGER NOT NULL, digest TEXT NOT NULL,
        shown_total INTEGER, rows_count INTEGER NOT NULL, cumulative INTEGER NOT NULL,
        PRIMARY KEY(run,page));
    CREATE TABLE IF NOT EXISTS entries (
        run TEXT NOT NULL, page INTEGER NOT NULL, ordinal INTEGER NOT NULL, sn TEXT, row_json TEXT NOT NULL,
        PRIMARY KEY(run,page,ordinal), FOREIGN KEY(run,page) REFERENCES chunks(run,page)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS by_sn ON entries(sn,run);
    """)


def put_run(db, key, path, bounds, columns, description, total):
    db.execute("""INSERT OR IGNORE INTO runs(id,path,first_day,last_day,scope,batch,columns_json,description,source_total)
                  VALUES(?,?,?,?,?,?,?,?,?)""", (key, path, *bounds, encode(columns), description, total))


def write_chunk(db, key, path, columns, bounds, number, rows, signature, total, cumulative):
    if any(not isinstance(row, list) or len(row) != len(columns) for row in rows):
        raise ValueError("数据行与可见表头不一致")
    start, end, scope, batch = bounds
    if path in (TEST, PC) and start:
        i = columns.index("操作时间")
        for row in rows:
            days = parsed_days(str(row[i]))
            if len(days) != 1 or not start <= days[0].isoformat() <= end:
                raise ValueError("已显示的操作时间与分片查询范围不一致")
    if scope == "按已核生产批次" and any(str(row[columns.index("生产批次号")]).strip() != batch for row in rows):
        raise ValueError("列表中有其他批次，不能用于认定 SN 的生产年份")
    ix = columns.index("SN码" if path == SN else "产品SN码")
    with db:
        db.execute("INSERT INTO chunks VALUES(?,?,?,?,?,?)", (key,number,signature,total,len(rows),cumulative))
        db.executemany("INSERT INTO entries VALUES(?,?,?,?,?)",
                       ((key, number, n, str(row[ix]), encode(row)) for n,row in enumerate(rows)))


def import_manifest(db, directory, batches):
    manifest = read(directory / "manifest.json")
    if manifest.get("format") != "mes-arco-pages-v1":
        return
    ident = manifest["identity"]
    title = ident["title"].split(" - ")[-1].strip()
    path = NAMES.get(title)
    if not path:
        return
    bounds = classification(path, ident["filters"], batches)
    if bounds[2] in {"生产年份未核", "日期范围未核"}:
        raise ValueError(f"{path} 缺少可核对的 2026 年筛选或生产批次日期证据")
    key, columns = digest(ident), ident["columns"]
    put_run(db, key, path, bounds, columns, ident["query"], manifest["firstTotal"])
    db.commit()
    last_page, accumulated = db.execute("SELECT COALESCE(MAX(page),0),COALESCE(SUM(rows_count),0) FROM chunks WHERE run=?", (key,)).fetchone()
    if last_page > manifest["pagesSaved"]:
        raise ValueError("归档已有更多分片，请使用原始完整的采集目录续接")
    # Only the newest stored chunk is reread on resume. Each committed page is immutable.
    if last_page:
        last = read(directory / f"page-{last_page:08d}.json")
        prev = db.execute("SELECT digest FROM chunks WHERE run=? AND page=?", (key,last_page)).fetchone()[0]
        if last["rowsDigest"] != prev or digest(last["rows"]) != prev or last["identityDigest"] != key:
            raise ValueError("断点页摘要不一致，保留旧库")
    for number in range(last_page + 1, manifest["pagesSaved"] + 1):
        page = read(directory / f"page-{number:08d}.json")
        rows, total = page["rows"], page["total"]
        empty = (page.get("emptyState") == "暂无数据" and total == 0 and number == 1 and
                 not rows and ident["pageSize"] is None)
        expected = 0 if empty else min(ident["pageSize"], max(0,total - (number-1)*ident["pageSize"]))
        signature = digest(rows)
        if (page["number"] != number or page["identityDigest"] != key or signature != page["rowsDigest"] or
                len(rows) != expected or page["cumulativeRows"] != accumulated + len(rows)):
            raise ValueError(f"第 {number} 页的页码、行数或校验和不一致")
        accumulated += len(rows)
        write_chunk(db,key,path,columns,bounds,number,rows,signature,total,accumulated)
    if accumulated != manifest["rowsSaved"]:
        raise ValueError("采集清单的总行数与已写入行数不符")
    first,last = db.execute("SELECT MIN(shown_total),MAX(shown_total) FROM chunks WHERE run=?", (key,)).fetchone()
    complete = manifest.get("sourceComplete") and first == last == accumulated
    with db:
        db.execute("UPDATE runs SET complete=?,source_total=? WHERE id=?", (int(bool(complete)),last,key))


def import_snapshot(db, snapshot, batches):
    """A small earlier private snapshot is reference evidence, never a completed year by inference."""
    pages = read(snapshot)["pages"]
    for path in (TEST, PC, SN):
        p = pages.get(path)
        if not p or not p.get("tables"):
            continue
        table = p["tables"][0]
        rows, columns = table["rows"], table["columns"]
        bounds = classification(path,p.get("filters") or [],batches)
        if not rows:
            continue
        signature = digest(rows)
        key = digest(["旧快照",path,p.get("capturedAt"),signature])
        if db.execute("SELECT 1 FROM chunks WHERE run=?", (key,)).fetchone():
            continue
        put_run(db,key,path,bounds,columns,p.get("queryDescription"),p.get("total"))
        write_chunk(db,key,path,columns,bounds,1,rows,signature,p.get("total"),len(rows))


def list_runs(db):
    results = []
    for r in db.execute("""SELECT r.id,r.path,r.first_day,r.last_day,r.scope,r.source_total,r.complete,
                           COUNT(c.page),COALESCE(SUM(c.rows_count),0) FROM runs r LEFT JOIN chunks c
                           ON c.run=r.id GROUP BY r.id ORDER BY r.path,r.first_day,r.id"""):
        results.append(dict(zip(("id","page","from","to","scope","reportedTotal","complete","pagesSaved","rowsSaved"),r)))
    return results


def year_coverage(runs, until):
    if until.year != 2026:
        raise ValueError("截止日期须在 2026 年内")
    result = {}
    for path in (TEST, PC):
        days = set()
        for r in runs:
            if not r["complete"] or r["page"] != path or r["scope"] != "操作时间":
                continue
            start = date.fromisoformat(r["from"])
            end = min(date.fromisoformat(r["to"]), until)
            while start <= end:
                days.add(start.isoformat())
                start += timedelta(days=1)
        result[path] = {"verifiedDays": len(days), "requiredDays": (until - date(2026,1,1)).days+1,
                        "firstGap": next((d.isoformat() for i in range((until-date(2026,1,1)).days+1)
                                          if (d:=date(2026,1,1)+timedelta(days=i)).isoformat() not in days), None)}
    result[SN] = {"verifiedBatchQueries": sum(r["page"]==SN and r["complete"] and r["scope"]=="按已核生产批次" for r in runs),
                  "yearStatus": "须另外核齐全年生产批次及每个批次的 SN"}
    return result


def open_readonly(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def embed_small_runs(db, baseline, limit=10000):
    """Replace only proved complete date intervals; retain repeated official rows as displayed."""
    result = {}
    for path in (TEST,PC):
        page = baseline.get(path)
        if not page or not page.get("tables"):
            continue
        table = page["tables"][0]
        columns = table["columns"]
        rows = list(table["rows"])
        col = columns.index("操作时间")
        scopes = []
        remaining = limit
        for run in list_runs(db):
            if (run["page"] != path or run["scope"] != "操作时间" or not run["complete"] or
                    run["rowsSaved"] > remaining):
                continue
            lo, hi = run["from"], run["to"]
            if any(lo <= s["to"] and hi >= s["from"] for s in scopes):
                continue
            headers = json.loads(db.execute("SELECT columns_json FROM runs WHERE id=?", (run["id"],)).fetchone()[0])
            if headers != columns:
                continue
            # Keep any baseline evidence outside the complete interval, irrespective of duplicated
            # business values. Inside the interval the complete query supplies every occurrence.
            rows = [r for r in rows if not (lo <= str(r[col])[:10] <= hi)]
            rows.extend(json.loads(r[0]) for r in db.execute(
                "SELECT row_json FROM entries WHERE run=? ORDER BY page,ordinal", (run["id"],)))
            remaining -= run["rowsSaved"]
            scopes.append(dict(run))
        if scopes:
            import copy
            new = copy.deepcopy(page)
            new["tables"][0]["rows"] = rows
            new["complete"] = False
            new["scopeYear"] = 2026
            new["coveredIntervals"] = scopes
            new["coverageStatus"] = "部分日期已逐页核齐"
            new["notes"] = "；".join(f'{s["from"]} 至 {s["to"]} 核齐 {s["rowsSaved"]} 行' for s in scopes)
            new["notes"] += f"。年度筛选已存 {len(rows)} 行；其余日期仅含原已收录的记录。"
            result[path] = new
    return {"pages":result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    cmds = parser.add_subparsers(dest="cmd", required=True)
    imp = cmds.add_parser("import")
    imp.add_argument("--input", type=Path, help="一个或多个年度查询的分页清单所在目录")
    imp.add_argument("--snapshot", type=Path, help="较小的既有私有快照；同时读取其中的生产批次日期")
    info = cmds.add_parser("status")
    info.add_argument("--until", type=date.fromisoformat, required=True)
    emb = cmds.add_parser("embed")
    emb.add_argument("--baseline", type=Path, required=True)
    emb.add_argument("--out", type=Path, required=True)
    emb.add_argument("--limit", type=int, default=10000, help="每个列表可内置的已核整段记录上限")
    rows = cmds.add_parser("query")
    rows.add_argument("--run", required=True, help="status 提供的查询 id")
    rows.add_argument("--sn", help="完整 SN，精确查询")
    rows.add_argument("--after-page",type=int, default=0, help="上一组结果最后的页码")
    rows.add_argument("--after-row",type=int, default=-1, help="上一组结果最后的页内位置")
    rows.add_argument("--limit",type=int,default=50)
    args = parser.parse_args()
    if args.cmd == "import":
        if args.db.resolve().is_relative_to(ROOT) or not (args.input or args.snapshot):
            parser.error("请指定仓库外的私有数据库，以及采集目录或既有快照")
        args.db.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(args.db) as db:
            initialize(db)
            batches = read_batches(args.snapshot)
            if args.snapshot:
                import_snapshot(db,args.snapshot,batches)
            if args.input:
                for m in sorted(args.input.rglob("manifest.json")):
                    import_manifest(db,m.parent,batches)
            print(encode(list_runs(db)))
        return
    with open_readonly(args.db) as db:
        if args.cmd == "embed":
            if args.out.resolve().is_relative_to(ROOT) or args.limit < 0:
                parser.error("请指定仓库外的私有增量文件及非负数上限")
            output = embed_small_runs(db, read(args.baseline)["pages"], args.limit)
            args.out.parent.mkdir(parents=True,exist_ok=True)
            args.out.write_text(encode(output),encoding="utf-8")
            print(encode({k:len(v["tables"][0]["rows"]) for k,v in output["pages"].items()}))
        elif args.cmd == "status":
            runs = list_runs(db)
            print(encode({"runs": runs, "coverage": year_coverage(runs,args.until)}))
        else:
            if not 1 <= args.limit <= 600:
                parser.error("单次查询应为 1 到 600 行")
            found = db.execute("SELECT columns_json FROM runs WHERE id=?", (args.run,)).fetchone()
            if not found:
                parser.error("数据库内没有该查询 id")
            sql = "SELECT page,ordinal,row_json FROM entries WHERE run=? AND (page,ordinal)>(?,?)"
            params = [args.run,args.after_page,args.after_row]
            if args.sn is not None:
                sql += " AND sn=?"
                params.append(args.sn)
            res = list(db.execute(sql+" ORDER BY page,ordinal LIMIT ?", [*params,args.limit]))
            print(encode({"columns": json.loads(found[0]), "rows": [json.loads(t[2]) for t in res],
                          "nextCursor": list(res[-1][:2]) if res else None}))


if __name__ == "__main__":
    main()
