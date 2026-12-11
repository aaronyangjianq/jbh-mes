"""Archive both read-only factory journal views for keys from the MES main list."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
import re
import sqlite3
import time

from capture_arco import digest, read_json, route, write_json
from playwright.sync_api import Error as BrowserError, sync_playwright


PAGE = "工厂日志管理/全部工厂日志"
TITLE = "mes - 全部工厂日志"
ROUTE = "/#/productionLog/allFactoryLog"
DOM = Path(__file__).with_name("factory_journal_view.js").read_text(encoding="utf-8")
METRICS = {
    "总勤务时间": "总勤务时间(",
    "实际作业时间(分)": "实际作业时间(分)",
    "标准作业时间(分)": "标准作业时间(分)",
    "TEEP": "TEEP(%)",
    "OEE": "OEE(%)",
}


def now():
    return datetime.now(timezone.utc).isoformat()


def number(value):
    try:
        parsed = Decimal(str(value).replace("%", "").replace(",", "").strip())
    except InvalidOperation:
        return None
    return parsed if parsed.is_finite() else None


def agrees_with_list(values, fields):
    for column, prefix in METRICS.items():
        expected = number(values.get(column, ""))
        if expected is None:
            continue
        actual = next((number(field["value"]) for field in fields
                       if field["label"].startswith(prefix)), None)
        if actual is None or abs(actual - expected) > Decimal("0.011"):
            return False
    return True


def has_key(fields, key):
    return any(field.get("label") == "单据编号" and field.get("value") == key for field in fields)


def read_view(page, kind, key, list_values=None):
    # An early detail view can already contain the right document number while its KPI fields are empty.
    deadline = time.monotonic() + 50
    signature = None
    since = 0
    while time.monotonic() < deadline:
        if route(page) != ROUTE:
            raise ValueError("当前页面已经离开全部工厂日志")
        result = page.evaluate(DOM, kind)
        if kind == "list":
            if result and result["keys"] == [key] and re.fullmatch(r"共\s*1\s*条", result["total"]):
                return result
        else:
            settled = result and (kind == "history" or
                                  (has_key(result["fields"], key)
                                   and agrees_with_list(list_values or {}, result["fields"])))
            current = digest(result) if settled else None
            if current and current == signature and time.monotonic() - since >= 2.5:
                return result
            if signature != current:
                signature, since = current, time.monotonic()
        time.sleep(0.5)
    raise ValueError("界面未稳定，或父单、行数、工时与主表不一致")


def journal_keys(snapshot):
    table = snapshot["pages"][PAGE]["tables"][0]
    column = table["columns"].index("单据编号")
    keys = [row[column] for row in table["rows"]]
    if not all(isinstance(key, str) and key.strip() for key in keys) or len(set(keys)) != len(keys):
        raise ValueError("主表含空或重复的单据编号")
    return keys


def checked_detail(key, detail):
    history = detail.get("actionDetails", {}).get("操作日志", {})
    return (detail.get("parentKey") == key and detail.get("sourcePage", PAGE) == PAGE
            and detail.get("captureStatus") == "observed" and has_key(detail.get("fields", []), key)
            and history.get("action") == "操作日志" and history.get("complete") is True)


def packet(key, detail):
    return {"pages": {PAGE: {"primaryKey": "单据编号", "detailKeyFields": ["单据编号"],
                             "details": {key: detail}}}}


def observe(page, key):
    if route(page) != ROUTE or page.title() != TITLE:
        raise ValueError("当前标签不是国内 MES 的全部工厂日志")
    label = page.locator("label", has_text=re.compile(r"^单据编号$"))
    box = page.locator("main .arco-form-item:visible").filter(has=label).locator("input:visible")
    box.fill(key)
    page.get_by_role("button", name="搜索", exact=True).click()
    read_view(page, "list", key)

    row = page.locator("main table.arco-table-element tbody tr:visible").filter(
        has=page.get_by_text(key, exact=True))
    row.get_by_role("button", name="操作日志", exact=True).click()
    history = read_view(page, "history", key)
    modal = page.locator(".arco-modal:visible").filter(has=page.get_by_text("操作日志", exact=True))
    modal.get_by_role("button", name="取消", exact=True).click()
    modal.wait_for(state="hidden")

    current = read_view(page, "list", key)
    row.get_by_role("button", name="查看", exact=True).click()
    page.wait_for_load_state("networkidle", timeout=60000)
    detail = read_view(page, "detail", key, current["values"])
    history["capturedAt"] = now()
    detail.update(parentKey=key, capturedAt=now(), actionDetails={"操作日志": history})
    return packet(key, detail)


def collect(args):
    source = read_json(args.source)
    keys = journal_keys(source)
    existing = source["pages"][PAGE].get("details", {}).copy()
    for path in args.existing:
        existing.update(read_json(path).get("pages", {}).get(PAGE, {}).get("details", {}))
    pending = []
    for key in keys:
        target = args.out / ("journal-" + digest(key) + ".json")
        if target.exists():
            prior = read_json(target)["pages"][PAGE]["details"][key]
            if not checked_detail(key, prior):
                raise ValueError("已有分片未通过父单和双详情校验")
        elif key in existing and checked_detail(key, existing[key]):
            write_json(target, packet(key, existing[key]))
        else:
            pending.append((key, target))
    print(f"来源 {len(keys)} 笔，已核 {len(keys)-len(pending)} 笔，待采 {len(pending)} 笔。")
    if not pending:
        return

    with sync_playwright() as runner:
        browser = runner.chromium.launch(headless=False)
        try:
            context = browser.new_context()
            context.new_page().goto("https://jms.jinboway.com/#/home", wait_until="domcontentloaded")
            input("请在独立浏览器中登录协同平台，打开国内 MES 的全部工厂日志，然后按回车。")
            pages = [p for p in context.pages if p.title() == TITLE and route(p) == ROUTE]
            if len(pages) != 1:
                raise ValueError("独立浏览器中需要一个已登录的全部工厂日志标签")
            page = pages[0]
            for count, (key, target) in enumerate(pending[:args.limit], 1):
                write_json(target, observe(page, key))
                print(f"本次已核 {count} 笔，剩余 {len(pending)-count} 笔。", flush=True)
                page.get_by_role("button", name="返回", exact=True).click()
        finally:
            browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="含全部工厂日志主表的私有 JSON")
    parser.add_argument("--out", required=True, type=Path, help="私有输出目录")
    parser.add_argument("--existing", action="append", type=Path, default=[],
                        help="已有双详情的私有快照，可以重复提供")
    parser.add_argument("--limit", type=int, help="本轮最多新查几笔，默认读取所有待采单据")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit 必须为正整数")
    args.out.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(args.out / ".journal-lock.sqlite", timeout=0)) as lock:
        lock.execute("BEGIN EXCLUSIVE")
        collect(args)


if __name__ == "__main__":
    try:
        main()
    except (BrowserError, OSError, ValueError, KeyError, sqlite3.OperationalError, KeyboardInterrupt) as error:
        message = str(error) if isinstance(error, ValueError) else type(error).__name__
        print("采集已停止，已写入分片保留。" + message)
        raise SystemExit(1)
