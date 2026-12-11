"""Pack the private snapshot into a self-contained HTML preview without dropping rows."""

import argparse
import base64
import gzip
from html import escape
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]


def build(snapshot, destination):
    if destination.resolve().is_relative_to(ROOT):
        raise ValueError("含正式数据的预览须写入代码仓库之外")
    template = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    template = template.replace('<link rel="stylesheet" href="styles.css">', "<style>" + css + "</style>")
    assets = re.findall(r'<script src="([\w.-]+\.js)"></script>', template)
    if not assets or assets[-1] != "app.js":
        raise ValueError("无法确认应用入口")
    blob = base64.b64encode(gzip.compress(snapshot.read_bytes(), mtime=0)).decode("ascii")
    marker = '<script type="application/octet-stream" id="mes-encoded">' + escape(blob) + "</script>"
    template = template.replace("<!-- MES_SNAPSHOT -->", marker)
    load = """
const buffer = Uint8Array.from(atob(document.getElementById('mes-encoded').textContent), c => c.charCodeAt(0));
const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
window.MES_SNAPSHOT = JSON.parse(await new Response(stream).text());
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
