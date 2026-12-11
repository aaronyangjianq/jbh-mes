"""Evidence-based MES snapshot reconciliation and private per-page audit."""

import copy
import csv
import json
from collections import Counter


YEAR_PAGES = {"生产管理/SN管理", "生产管理/测试数据", "生产管理/上位机测试数据"}
DETAIL_KEYS = ("details", "rowDetails", "detailsByRow")
KNOWN_KEYS = {"产品管理/产品列表": ["产品编码"], "计划管理/生产工序计划": ["生产订单编号"],
              "生产工序汇报/生产订单": ["生产订单编号"], "返工管理/返工单": ["返工单号"]}


def natural(value):
    """Only accept an unambiguous whole count, never a mixed scope description."""
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    if isinstance(value, str):
        clean = value.replace(",", "").strip()
        if clean.isascii() and clean.isdigit():
            return int(clean)
    return None


def token(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def main_rows(record):
    tables = record.get("tables") or []
    return tables[0].get("rows") or [] if tables else []


def scope_score(path, page):
    if path in YEAR_PAGES:
        return int(str(page.get("scopeYear", "")) == "2026")
    if page.get("scopeKind") == "all":
        return 2
    filtered = any((f.get("value") or "") not in ("", "全部", "所有") for f in (page.get("filters") or [])
                   if isinstance(f, dict))
    return 1 if filtered or page.get("scopeKind") == "filtered" else 2


def number_verified(record):
    n = natural(record.get("total"))
    if n is None or record.get("complete") is not True:
        return False
    return n == len(main_rows(record))


def table_score(table):
    rows = table.get("rows") or []
    total = natural(table.get("total"))
    complete = table.get("complete") is True and total == len(rows)
    empty = table.get("status") == "empty_verified" and not rows
    return (complete or empty, len(rows), table.get("capturedAt") or "")


def merge_table(left, right):
    kept, other = (right, left) if table_score(right) >= table_score(left) else (left, right)
    result = copy.deepcopy(kept)
    src = {tuple(t["parentPath"]):t for t in other.get("nestedTables") or [] if isinstance(t.get("parentPath"),list)}
    dest = {tuple(t["parentPath"]):t for t in result.get("nestedTables") or [] if isinstance(t.get("parentPath"),list)}
    for path in sorted(src, key=len):
        if not path or not all(isinstance(n,int) and n>=0 for n in path):
            continue
        source_parent = other if len(path)==1 else src.get(path[:-1],{})
        dest_parent = result if len(path)==1 else dest.get(path[:-1],{})
        i = path[-1]
        a, b = source_parent.get("rows") or [], dest_parent.get("rows") or []
        if i>=min(len(a),len(b)) or a[i]!=b[i] or source_parent.get("columns")!=dest_parent.get("columns"):
            continue
        if path not in dest or table_score(src[path]) > table_score(dest[path]):
            dest[path] = copy.deepcopy(src[path])
    if dest:
        result["nestedTables"] = [dest[k] for k in sorted(dest)]
    return result


def merge_sections(old, new, *, kind):
    """Merge same-parent evidence. Preserve prior tabs across sparse recaptures."""
    result = copy.deepcopy(old)
    for item in new:
        if not isinstance(item, dict):
            if item not in result:
                result.append(copy.deepcopy(item))
            continue
        title = item.get("title") or item.get("name")
        matches = [i for i, kept in enumerate(result) if isinstance(kept, dict) and
                   (kept.get("title") or kept.get("name")) == title]
        if not title or len(matches) != 1:
            if item not in result:
                result.append(copy.deepcopy(item))
            continue
        idx = matches[0]
        previous = result[idx]
        if kind == "tables":
            result[idx] = merge_table(previous, item)
        else:
            result[idx] = merge_detail(previous, item)
    return result


def merge_detail(old, new):
    if not isinstance(old, dict) or not isinstance(new, dict):
        return copy.deepcopy(new or old)
    result = copy.deepcopy(old)
    for key, value in new.items():
        if not value and key not in ("total", "complete"):
            continue
        if key in ("tables", "panels", "sections", "groups") and isinstance(value, list):
            result[key] = merge_sections(result.get(key) or [], value, kind=key)
        elif key == "fields" and isinstance(value, list):
            kept = result.get(key) or []
            def field_identity(field):
                if isinstance(field, list) and len(field)>=2:
                    return "", str(field[0])
                if isinstance(field, dict) and field.get("label"):
                    return str(field.get("group","")), str(field["label"])
                return None
            keys = {field_identity(v) for v in value} - {None}
            result[key] = [v for v in kept if field_identity(v) not in keys] + copy.deepcopy(value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def detail_records(page):
    merged = {}
    for field in DETAIL_KEYS:
        for key, detail in (page.get(field) or {}).items():
            merged[key] = merge_detail(merged.get(key, {}), detail)
    return merged


def row_positions(page):
    rows = main_rows(page)
    stamp = page.get("capturedAt")
    result = {}
    if not stamp or not number_verified(page):
        return result
    for item in page.get("snapshotRowDetails") or []:
        i = item.get("rowIndex")
        if (type(i) is int and 0 <= i < len(rows) and item.get("capturedAt") == stamp and
            item.get("row")==rows[i] and isinstance(item.get("detail"),dict)):
            result[i] = item
    return result


def merge_pages(records, path):
    candidates = list(records)
    def rank(page):
        return (bool(page.get("tables")), scope_score(path, page), number_verified(page), len(main_rows(page)),
                str(page.get("capturedAt") or ""))

    # Slices refer to one immutable query, including filters, columns, page size and total.
    # An unverified slice must never displace a previously complete snapshot.
    runs = {}
    for entry in candidates:
        n, size, total = (natural(entry.get(k)) for k in ("pageNumber", "pageSize", "total"))
        if not (n and size and entry.get("queryKey") and entry.get("tables") and total is not None):
            continue
        query = (token(entry["queryKey"]), size, total, token(entry["tables"][0].get("columns")),
                 token(entry.get("filters") or []), token(entry.get("scopeYear")), str(entry.get("runId") or ""))
        parts = runs.setdefault(query, {})
        if n not in parts or rank(entry) > rank(parts[n]):
            parts[n] = entry
    for (_, size, total, *_), parts in runs.items():
        if 1 not in parts:
            continue
        merged = copy.deepcopy(parts[1])
        last = max(1, (total + size - 1) // size)
        all_rows, saved, hashes = [], [], set()
        for n, part in sorted(parts.items()):
            rows = main_rows(part)
            expected = size if n < last else total - (last - 1) * size
            signature = token(rows)
            if n > last or len(rows) != expected or (rows and signature in hashes):
                continue
            hashes.add(signature)
            all_rows.extend(rows)
            saved.append(n)
        merged["tables"][0]["rows"] = all_rows
        merged["capturedPageNumbers"] = saved
        merged["complete"] = len(saved) == last and len(all_rows) == total
        candidates.append(merged)
    best = copy.deepcopy(max(candidates, key=rank))
    position_records = row_positions(best)
    details = {}
    # Parent keys may be single confirmed business values or JSON-encoded tuples.
    ordered = sorted(candidates, key=lambda p: str(p.get("capturedAt") or ""))
    for part in ordered:
        if part.get("snapshotRowDetails") and part.get("capturedAt")==best.get("capturedAt") and main_rows(part)==main_rows(best):
            position_records.update(row_positions(part))
        keys = part.get("detailKeyFields") or ([part["primaryKey"]] if isinstance(part.get("primaryKey"), str) else None)
        if keys and best.get("detailKeyFields") and keys != best["detailKeyFields"]:
            raise ValueError(f"{path} 的详情父键定义有冲突")
        if keys:
            best["detailKeyFields"] = keys
        for identifier, data in detail_records(part).items():
            details[identifier] = merge_detail(details.get(identifier, {}), data)
        if part.get("variants"):
            for key, value in part["variants"].items():
                existing = best.setdefault("variants", {}).get(key, {})
                best["variants"][key] = merge_detail(existing, value)
        for key, value in (part.get("queries") or {}).items():
            existing = best.setdefault("queries", {}).get(key, {})
            best["queries"][key] = merge_detail(existing, value)
        for k in ("panels", "groups", "filters", "actions", "buttons", "text", "detailPlacement"):
            if not best.get(k) and part.get(k):
                best[k] = copy.deepcopy(part[k])
    if details:
        best["details"] = details
        for k in DETAIL_KEYS[1:]:
            best.pop(k, None)
    if position_records:
        best["snapshotRowDetails"] = list(position_records.values())
    else:
        best.pop("snapshotRowDetails", None)
    return best


def section_results(detail):
    for key in ("panels", "groups", "sections", "tables"):
        for value in detail.get(key) or []:
            if not isinstance(value, dict):
                continue
            name = value.get("title") or value.get("name")
            if name:
                yield name, value
            if key != "tables":
                yield from section_results(value)


def audit_page(path, schema, page):
    p = page or {}
    details = detail_records(p)
    rows = main_rows(p)
    totals = natural(p.get("total"))
    declared = list(dict.fromkeys([*(schema.get("detailTabs") or []),
                                   *[x["title"] for x in schema.get("sections") or [] if x.get("title")]]))
    titles, all_verified, section_rows = Counter(), Counter(), 0
    positions = row_positions(p)
    nested_rows = 0
    for detail in [*details.values(), *(v["detail"] for v in positions.values())]:
        if not isinstance(detail, dict):
            continue
        seen, verified = set(), set()
        for title, section in section_results(detail):
            seen.add(title)
            entries = section.get("rows") or []
            section_rows += len(entries)
            nested_rows += sum(len(t.get("rows") or []) for t in section.get("nestedTables") or [])
            if (section.get("status") == "empty_verified" and not entries or
                section.get("complete") is True and natural(section.get("total")) == len(entries)):
                verified.add(title)
        titles.update(seen)
        all_verified.update(verified)
    needs_parent = schema.get("kind") == "list" and bool(declared or
                  set(schema.get("actions") or []) & {"查看", "明细", "详情", "预览", "报工进度"})
    missing = max(0, len(rows) - len(details) - len(positions)) if needs_parent else None
    return {"模块": path.partition("/")[0], "页面": path.partition("/")[2], "页面类型": schema.get("kind"),
            "主表状态": ("待采" if page is None else "当前范围行数核齐" if number_verified(p) else
                         "当前范围部分收录" if totals is not None else "未核对总数"),
            "主表正式总数": totals, "主表已收行": len(rows),
            "页面其他表已收行（未必关联父行）": sum(len(t.get("rows") or []) for t in (p.get("tables") or [])[1:]),
            "保存了详情的父键数": len(details), "按同批次完整行及行次绑定的详情数":len(positions),
            "已存父记录详情数（含行次）": len(details)+len(positions), "已收主表行减去已存详情数（待核下限）": missing,
            "已识别的页面分区或详情页签": "、".join(declared),
            "按父键有内容的分区数（逐区）": "；".join(f"{k}={n}" for k,n in titles.items()),
            "按父键已核齐的分区数（逐区）": "；".join(f"{k}={n}" for k,n in all_verified.items()),
            "父键下已采子表行": section_rows, "子表下继续展开的行数": nested_rows,
            "范围说明": p.get("queryDescription") or p.get("notes") or "",
            "快照时间": p.get("capturedAt") or ""}


def write_coverage(target, catalog, pages):
    records = [audit_page(key, catalog.get(key, {}), pages.get(key)) for key in dict.fromkeys([*catalog, *pages])]
    with target.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)
    return records


def write_parent_coverage(target, catalog, pages):
    with target.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["模块/页面", "所存主表行次", "绑定字段", "父业务键", "详情状态", "已见详情分区", "已核齐分区", "待核分区"])
        for path, schema in catalog.items():
            p = pages.get(path, {})
            details = detail_records(p)
            declared = list(dict.fromkeys([*(schema.get("detailTabs") or []),
                       *[x["title"] for x in schema.get("sections") or [] if x.get("title")]]))
            if schema.get("kind") != "list" or not (details or declared or
                    set(schema.get("actions") or []) & {"查看", "明细", "详情", "预览", "报工进度"}):
                continue
            tables = p.get("tables") or []
            columns = tables[0].get("columns") or [] if tables else []
            keys = p.get("detailKeyFields") or KNOWN_KEYS.get(path, [])
            indices = [columns.index(k) for k in keys if columns.count(k) == 1]
            def identify(row):
                if not keys or len(indices) != len(keys) or any(i >= len(row) for i in indices):
                    return ""
                vals = [str(row[i]).strip() for i in indices]
                if not all(vals):
                    return ""
                return vals[0] if len(vals)==1 else encode_key(vals)
            rows = main_rows(p)
            ids = [identify(row) for row in rows]
            counts = Counter(ids)
            claimed = set()
            positions = row_positions(p)
            for n, identifier in enumerate(ids, 1):
                key = identifier
                if identifier and len(keys) == 1 and key not in details and encode_key([key]) in details:
                    key = encode_key([key])
                linked = details.get(key) if counts[identifier] == 1 and identifier else None
                state = ("缺少已验证父键" if not identifier else "父键重复，待核" if counts[identifier] != 1
                         else "已存只读详情" if isinstance(linked,dict) and linked else "待采只读详情")
                if n-1 in positions:
                    linked = positions[n-1]["detail"]
                    state = "已存只读详情（同批次完整行及行次绑定）"
                sections, verified = set(), set()
                if linked:
                    claimed.add(key)
                    for name, section in section_results(linked):
                        sections.add(name)
                        if table_score(section)[0]:
                            verified.add(name)
                writer.writerow([path,n,"、".join(keys),identifier,state,"、".join(sorted(sections)),
                                 "、".join(sorted(verified)), "、".join(s for s in declared if s not in verified)])
            for stray in details.keys() - claimed:
                writer.writerow([path,"","、".join(keys),stray,"已存详情，待与唯一主表行核对","","",""])


def encode_key(values):
    return json.dumps(values, ensure_ascii=False, separators=(",", ":"))
