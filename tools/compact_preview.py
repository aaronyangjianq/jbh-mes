"""Pack the private snapshot into a self-contained HTML preview without dropping rows."""

import argparse
import base64
import gzip
from html import escape
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]

def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def pack_column(values):
    if not all(isinstance(v, str) for v in values):
        return values
    choices = [values]
    dictionary = list(dict.fromkeys(values))
    if len(dictionary) < len(values) * 0.85:
        indices = {v: i for i, v in enumerate(dictionary)}
        choices.append({"d": dictionary, "i": [indices[v] for v in values]})
    previous = ""
    prefixes, suffixes = [], []
    for value in values:
        n = 0
        for a, b in zip(previous, value):
            if a != b:
                break
            n += 1
        prefixes.append(n)
        suffixes.append(value[n:])
        previous = value
    choices.append({"p": prefixes, "s": suffixes})
    return min(choices, key=lambda obj: len(gzip.compress(encoded(obj), compresslevel=3, mtime=0)))


def pack(value):
    if isinstance(value, list):
        return [pack(item) for item in value]
    if not isinstance(value, dict):
        return value
    rows, columns = value.get("rows"), value.get("columns")
    if (isinstance(columns, list) and columns and isinstance(rows, list) and len(rows) >= 8 and
            "_mesColumns" not in value and all(isinstance(row, list) and len(row) == len(columns) for row in rows)):
        result = {k: pack(v) for k, v in value.items() if k != "rows"}
        result["_mesColumns"] = [pack_column(list(items)) for items in zip(*rows)]
        return result
    return {k: pack(v) for k, v in value.items()}


def build(snapshot, destination):
    if destination.resolve().is_relative_to(ROOT):
        raise ValueError("含正式数据的预览须写入代码仓库之外")
    template = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    template = template.replace('<link rel="stylesheet" href="styles.css">', "<style>" + css + "</style>")
    assets = re.findall(r'<script src="([\w.-]+\.js)"></script>', template)
    if not assets or assets[-1] != "app.js":
        raise ValueError("无法确认应用入口")
    compact = pack(json.loads(snapshot.read_bytes()))
    blob = base64.b64encode(gzip.compress(encoded(compact), mtime=0)).decode("ascii")
    marker = '<script type="application/octet-stream" id="mes-encoded">' + escape(blob) + "</script>"
    template = template.replace("<!-- MES_SNAPSHOT -->", marker)
    load = """
const buffer = Uint8Array.from(atob(document.getElementById('mes-encoded').textContent), c => c.charCodeAt(0));
const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
function unpackColumn(column) {
  if (Array.isArray(column)) return column;
  if (column.d) return column.i.map(i => column.d[i]);
  let previous = '';
  return column.s.map((suffix,i) => {
    previous = Array.from(previous).slice(0,column.p[i]).join('') + suffix;
    return previous;
  });
}
window.MES_SNAPSHOT = JSON.parse(await new Response(stream).text(), (_key, value) => {
  if (value && Array.isArray(value._mesColumns)) {
    const columns = value._mesColumns.map(unpackColumn);
    value.rows = Array.from({length: columns[0].length}, (_v, i) => columns.map(c => c[i]));
    delete value._mesColumns;
  }
  return value;
});
document.getElementById('mes-encoded').remove();
"""
    for asset in assets:
        code = (ROOT / asset).read_text(encoding="utf-8")
        if asset == "app.js":
            code = "(async () => {" + load + code + """})().catch(() => {
document.getElementById('app').textContent = '当前浏览器未能读取内置快照，请下载离线包并打开其中的 HTML。';
});"""
        template = template.replace(f'<script src="{asset}"></script>', "<script>" + code.replace("</script", "<\\/script") + "</script>")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(template, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.snapshot, args.output)
