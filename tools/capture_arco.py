"""Read a user-selected, already-filtered MES Arco list through its visible paginator."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import Error as BrowserError, sync_playwright


ORIGIN = "wms.jinboway.com"
VIEW = r"""
() => {
  const main = document.querySelector('main');
  const visible = e => e && e.getBoundingClientRect().width > 0 &&
    e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden';
  const text = e => (e?.innerText || '').trim();
  const list = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  if (!main) return null;
  const tables = list(main, '.arco-table').filter(t =>
    !t.parentElement.closest('.arco-table'));
  const pagers = list(main, '.arco-pagination');
  if (tables.length !== 1 || pagers.length !== 1)
    throw Error('只支持主区域恰好一张 Arco 表、一个分页器的页面');
  const table = tables[0], pager = pagers[0];
  if (list(main, '.arco-spin-loading,.arco-table-loading').length) return null;
  const head = list(table, 'thead tr');
  if (head.length !== 1 || [...head[0].cells].some(c => c.colSpan !== 1 || c.rowSpan !== 1))
    throw Error('不支持多级表头或多个固定表副本');
  const columns = [...head[0].cells].map((c,i)=>({name:text(c),i})).filter(c=>c.name);
  if (!columns.length || columns.some(c=>
    /密码|口令|密钥|令牌|验证码|password|secret|token|api.?key/i.test(c.name)))
    throw Error('表头不适合采集');
  const totalText = text(pager.querySelector('.arco-pagination-total'));
  const total = totalText.match(/共\s*([\d,]+)\s*条/);
  const size = text(pager).match(/([\d,]+)\s*条\s*\/\s*页/);
  const active = text(pager.querySelector('.arco-pagination-item-active'));
  if (!total || !size || !/^\d+$/.test(active)) return null;
  const bodies = list(table,'tbody');
  if (bodies.length > 1) throw Error('不支持表格副本或嵌套明细');
  const tr = bodies.length ? [...bodies[0].rows].filter(visible) : [];
  const n = Number(total[1].replaceAll(',','')), per = Number(size[1].replaceAll(',',''));
  const idx = Number(active), expected = Math.min(per, Math.max(0,n-(idx-1)*per));
  const body = tr.filter(r=>!(r.cells.length===1 && (r.cells[0].colSpan>1 || /暂无数据/.test(text(r)))));
  if (body.length!==expected || body.some(r=>r.cells.length!==head[0].cells.length)) return null;
  const filters = list(main,'.arco-form-item').filter(e => e.compareDocumentPosition(table) & 4)
    .map(e => {
      const inputs=list(e,'input').filter(i=>!['checkbox','radio','password','hidden'].includes(i.type));
      const label=text(e.querySelector('label,.arco-form-item-label'));
      const selected=list(e,'.arco-select-view-value,.arco-tag-content').map(text);
      return [label, inputs.map(i=>[i.placeholder||'',i.value]),selected];
    });
  const next=list(pager,'.arco-pagination-item-next');
  if (next.length!==1) throw Error('找不到唯一的下一页控件');
  return {title:document.title, number:idx, total:n, pageSize:per,
    columns:columns.map(c=>c.name), rows:body.map(r=>columns.map(c=>text(r.cells[c.i]))),
    filters, nextDisabled:next[0].classList.contains('arco-pagination-item-disabled') ||
    next[0].getAttribute('aria-disabled')==='true'};
}
"""


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def digest(obj):
    return hashlib.sha256(encode(obj).encode()).hexdigest()


def route(page):
    url = urlsplit(page.url)
    if url.scheme not in {"https", "http"} or url.hostname != ORIGIN:
        raise ValueError("请选择从协同平台进入的国内 MES 页面")
    return url.path + "#" + url.fragment.split("?")[0]


def read_stable(page, number=None, previous_hash=None):
    deadline = time.monotonic() + 65
    candidate = None
    while time.monotonic() < deadline:
        current = page.evaluate(VIEW)
        if current and (number is None or current["number"] == number):
            rows_hash = digest(current["rows"])
            signature = digest(current)
            if rows_hash != previous_hash and signature == candidate:
                return current, rows_hash
            candidate = signature
        else:
            candidate = None
        time.sleep(0.6)
    raise ValueError("页码、行数或内容未稳定，或翻页后内容未改变；请检查页面后续采")


def write_json(path, value):
    temp = path.with_suffix(".json.tmp")
    with temp.open("w", encoding="utf-8") as handle:
        handle.write(encode(value))
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def select_page(browser):
    input("请在打开的窗口中手动登录协同平台，进入国内 MES 单个列表，选好筛选条件和每页条数，然后按回车。")
    options = [p for c in browser.contexts for p in c.pages
               if urlsplit(p.url).hostname == ORIGIN]
    if not options:
        raise ValueError("此窗口内没有已打开的国内 MES 页面")
    for i, page in enumerate(options, 1):
        print(i, page.title(), route(page))
    choice = int(input("输入要采集的页面编号："))
    if not 1 <= choice <= len(options):
        raise ValueError("无此编号")
    return options[choice-1]


def collect(page, args):
    out = args.out
    manifest_path = out / "manifest.json"
    files = sorted(out.glob("page-*.json"))
    if any(f.name != f"page-{i:08d}.json" for i, f in enumerate(files, 1)):
        raise ValueError("已有分片不连续，请检查保存目录")
    old = read_json(manifest_path) if manifest_path.exists() else None
    if files and not old:
        raise ValueError("分片缺少 manifest.json")
    expected = len(files) or 1
    current, checksum = read_stable(page, expected)
    page_route = route(page)
    identity = {"title":current["title"], "route":page_route, "query":args.query,
                "filters":current["filters"], "columns":current["columns"], "pageSize":current["pageSize"]}
    if old and old["identity"] != identity:
        raise ValueError("页面、筛选描述、筛选控件、表头或每页条数发生变化")
    summary = old or {"format":"mes-arco-pages-v1","identity":identity,"firstTotal":current["total"],
                      "pagesSaved":0,"rowsSaved":0,"totalsStable":True,"sourceComplete":False}
    if files:
        last = read_json(files[-1])
        if (last["number"] != expected or last["rowsDigest"] != checksum
                or digest(last["rows"]) != checksum or last["identityDigest"] != digest(identity)):
            raise ValueError("当前页与已存最后一页不一致，请从新目录重新开始")
        summary.update(pagesSaved=expected, rowsSaved=last["cumulativeRows"],
                       totalsStable=last["totalsStable"] and summary["totalsStable"])
    print(f"{identity['title']} | {args.query} | 第 {expected} 页，每页 {identity['pageSize']} 条，当前共 {current['total']} 条")
    if input("确认这是正确的列表和筛选，输入 START：").strip() != "START":
        return
    write_json(manifest_path, summary)
    saved_now = 0
    while True:
        if route(page) != page_route or any(current[k] != identity[k] for k in ("title","filters","columns","pageSize")):
            raise ValueError("采集中页面或筛选发生变化，已停止")
        stable_totals = summary["totalsStable"] and current["total"] == summary["firstTotal"]
        if current["number"] > summary["pagesSaved"]:
            new_rows = summary["rowsSaved"] + len(current["rows"])
            entry = {"number":current["number"],"total":current["total"],"rows":current["rows"],
                     "rowsDigest":checksum,"identityDigest":digest(identity),"cumulativeRows":new_rows,
                     "totalsStable":stable_totals,"capturedAt":time.strftime("%Y-%m-%dT%H:%M:%S%z")}
            dest = out / f"page-{current['number']:08d}.json"
            if dest.exists():
                raise ValueError("目标分片已存在，停止以保留原文件")
            write_json(dest,entry)
            summary.update(pagesSaved=current["number"],rowsSaved=new_rows)
            saved_now += 1
        last_number = max(1, math.ceil(current["total"] / current["pageSize"]))
        terminal = current["number"] == last_number and current["nextDisabled"]
        summary.update(lastTotal=current["total"],totalsStable=stable_totals,
                       sourceComplete=terminal and stable_totals and summary["rowsSaved"]==current["total"])
        write_json(manifest_path,summary)
        if terminal or saved_now >= args.max_pages:
            return
        if current["nextDisabled"] or current["number"] >= last_number:
            raise ValueError("末页状态与总数不符，已保留分片")
        time.sleep(args.delay)
        # Revalidate the same visible page immediately before the sole navigation click.
        check = page.evaluate(VIEW)
        if check != current or route(page) != page_route:
            raise ValueError("翻页前页面内容发生变化，请核对后续采")
        page.locator("main .arco-pagination:visible .arco-pagination-item-next:visible").click(timeout=8000)
        current, checksum = read_stable(page,current["number"]+1,checksum)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--query",required=True,help="业务筛选说明，包括日期字段和起止日期")
    parser.add_argument("--max-pages",type=int,default=10,help="本次最多新增页数")
    parser.add_argument("--delay",type=float,default=2.0,help="连续读取之间至少等待的秒数")
    args = parser.parse_args()
    if args.max_pages < 1 or not math.isfinite(args.delay) or args.delay < 1 or not args.query.strip():
        parser.error("页数必须为正整数，延时至少1秒，筛选说明必须有内容")
    args.out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as runner:
        browser = runner.chromium.launch(headless=False)
        try:
            browser.new_page().goto("https://jms.jinboway.com/#/home",wait_until="domcontentloaded")
            page = select_page(browser)
            # A lock also protects against two processes racing on the same output.
            lock = args.out / ".capture.lock"
            with lock.open("x",encoding="utf-8") as handle:
                handle.write(str(os.getpid()))
            try:
                collect(page,args)
            finally:
                lock.unlink(missing_ok=True)
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, ValueError, BrowserError, OSError) as exc:
        print("采集结束。已完成的分片保留。",str(exc))
        raise SystemExit(1)
