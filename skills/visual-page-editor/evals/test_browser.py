#!/usr/bin/env python3
"""真实浏览器回归：visual-page-editor 批注运行时。

只依赖标准库与已安装的 Playwright；浏览器优先使用系统 Edge（不下载驱动）。
所有 fixture 都写临时目录，不进入仓库。
运行：python skills/visual-page-editor/evals/test_browser.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright
except Exception:  # pragma: no cover - 环境缺 Playwright 时给出可读信息
    print("需要 Playwright Python 包：python -m pip show playwright", file=sys.stderr)
    raise SystemExit(2)

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
MAKE = SKILL / "scripts" / "make_annotator.py"
ASSET = SKILL / "assets" / "annotator.js"
EDGE_CANDIDATES = [
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def find_edge() -> str:
    for path in EDGE_CANDIDATES:
        if path.is_file():
            return str(path)
    return ""


def run_make(src: Path, out: Path, *extra: str) -> subprocess.CompletedProcess:
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    proc = subprocess.run(
        [sys.executable, str(MAKE), str(src), str(out), *extra],
        cwd=str(SKILL),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    if proc.returncode != 0:
        raise AssertionError(
            "make_annotator 失败：\nstdout:\n%s\nstderr:\n%s" % (proc.stdout, proc.stderr)
        )
    return proc


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D401 - 静音访问日志
        pass


class Fixtures:
    def __init__(self, root: Path):
        self.root = root
        shutil.copyfile(ASSET, root / "annotator.js")
        self.main_html = """<!doctype html>
<html><head><meta charset="utf-8"><title>VPE browser fixture</title>
<style>
body{font-family:sans-serif;margin:24px}
#wrap{padding:12px;border:1px solid #ddd;width:380px}
.card{padding:24px;border:1px solid #ccc;margin:8px 0}
</style></head><body>
<h1 id="title" data-src="src/app.js:1">VPE fixture</h1>
<section id="wrap" data-src="src/app.js:2">
  <div id="card1" class="card" data-src="src/app.js:3"><span id="alpha" data-src="src/app.js:6">Alpha</span><p id="sub">Sub note</p> card</div>
  <div id="card2" class="card" data-src="src/app.js:4">Beta card</div>
</section>
<canvas id="cv" width="120" height="40" data-src="src/app.js:5"></canvas>
<div style="height:1600px"></div>
<script>
var c = document.getElementById('cv');
var g = c.getContext('2d');
g.fillStyle = '#0a0';
g.fillRect(0, 0, 80, 40);
</script>
</body></html>"""
        write(root / "main/src/app.js", "\n".join([
            "export function alpha() { return 'Alpha'; }",
            "export function beta() { return 'Beta'; }",
            "export const cardOne = 'Alpha card';",
            "export const cardTwo = 'Beta card';",
            "export const canvasLabel = 'canvas';",
            "export const badge = 'Alpha';",
        ]) + "\n")
        write(root / "main/fixture.html", self.main_html)
        run_make(root / "main/fixture.html", root / "main/page.html")

        write(root / "ver/src/app.js", "export const title = 'version fixture';\n")
        self.ver_sources = []
        for tag, note in [
            ("v1", "Version one card, stable bytes"),
            ("v2", "Version two card, changed bytes and longer text"),
            ("v3", "Version three card, changed again for the archive chain"),
        ]:
            html = """<!doctype html>
<html><head><meta charset="utf-8"><title>%s</title></head><body>
<h1 id="title" data-src="src/app.js:1">%s title</h1>
<div id="card1" data-src="src/app.js:1">%s</div>
<div style="height:1200px"></div>
</body></html>""" % (tag, tag, note)
            src = root / ("ver/%s.html" % tag)
            write(src, html)
            self.ver_sources.append(src)
        run_make(self.ver_sources[0], root / "ver/page.html")

        weak = """<!doctype html>
<html><head><meta charset="utf-8"><title>weak evidence fixture</title>
<script>
window.__VPE_PAGE__ = { path: '/weak/weak.html', sha256: 'a' + '0'.repeat(63), bytes: 512, title: 'weak evidence fixture' };
window.__VPE_INDEX__ = {
  '#amb': {
    coord: null,
    confidence: 'ambiguous',
    why: 'two files share the same markup',
    kind: 'logic',
    line_text: null,
    candidates: [
      { coord: 'src/a.js:10', file: 'src/a.js', line: 10, line_text: 'export const x = 1;', kind: 'literal', confidence: 'medium', why: 'duplicated literal' },
      { coord: 'src/b.js:20', file: 'src/b.js', line: 20, line_text: 'export const x = 1;', kind: 'literal', confidence: 'medium', why: 'duplicated literal' }
    ]
  },
  '#weak': {
    coord: 'src/a.js:10',
    confidence: 'medium',
    why: 'only a class anchor matched',
    kind: 'logic',
    line_text: 'export const x = 1;'
  }
};
</script></head><body>
<div id="amb">Ambiguous card</div>
<div id="weak" class="weakcard">Weak card</div>
<div style="height:800px"></div>
<script src="/annotator.js"></script>
</body></html>"""
        write(root / "weak/weak.html", weak)

        tie = """<!doctype html>
<html><head><meta charset="utf-8"><title>class tie fixture</title>
<script>
window.__VPE_PAGE__ = { path: '/tie/tie.html', sha256: 'b' + '0'.repeat(63), bytes: 512, title: 'class tie fixture' };
window.__VPE_LEXICON__ = {
  v: 1,
  files: { '0': 'src/app.js', '1': 'src/tpl_a/card.html', '2': 'src/tpl_b/card.html' },
  lines: { 'src/app.js:5': 'renderStatus(text)', 'src/tpl_a/card.html:4': '<div class="status-line">', 'src/tpl_b/card.html:6': '<div class="status-line">' },
  lex: { 'cls:status-line': [[1, 4], [0, 5], [2, 6]] }
};
</script></head><body>
<div id="runtime-root"><div class="status-line">状态：运行中</div></div>
<div style="height:800px"></div>
<script src="/annotator.js"></script>
</body></html>"""
        write(root / "tie/tie.html", tie)

        multi = """<!doctype html>
<html><head><meta charset="utf-8"><title>multi candidate fixture</title>
<script>
window.__VPE_PAGE__ = { path: '/multi/multi.html', sha256: 'd' + '0'.repeat(63), bytes: 512, title: 'multi candidate fixture' };
window.__VPE_LEXICON__ = {
  v: 1,
  files: { '0': 'src/app.js', '1': 'src/tpl_a/card.html', '2': 'src/tpl_b/card.html' },
  lines: { 'src/app.js:7': "const dup = 'DupItem';", 'src/tpl_a/card.html:4': '<div>DupItem</div>', 'src/tpl_b/card.html:6': '<p>DupItem</p>' },
  lex: {
    'id:vote-a': [[0, 1]],
    'id:vote-b': [[0, 2]],
    'str:DupItem': [[0, 7], [1, 4], [2, 6]]
  }
};
</script></head><body>
<div id="mwrap"><div id="vote-a">A</div><div id="vote-b">B</div><div class="dup-text">DupItem</div></div>
<div style="height:800px"></div>
<script src="/annotator.js"></script>
</body></html>"""
        write(root / "multi/multi.html", multi)

        text = """<!doctype html>
<html><head><meta charset="utf-8"><title>text exact fixture</title>
<script>
window.__VPE_PAGE__ = { path: '/text/text.html', sha256: 'c' + '0'.repeat(63), bytes: 512, title: 'text exact fixture' };
window.__VPE_LEXICON__ = {
  v: 1,
  files: { '0': 'src/app.js', '1': 'src/tpl_a/card.html' },
  lines: {
    'src/app.js:1': "return 'Alpha';",
    'src/app.js:6': "badge = 'Alpha';",
    'src/tpl_a/card.html:3': '<span>Alpha card</span>'
  },
  lex: {
    'str:Alpha': [[0, 1], [0, 6]],
    'str:Alpha card': [[1, 3]]
  }
};
</script></head><body>
<div id="txt">Alpha</div>
<div style="height:800px"></div>
<script src="/annotator.js"></script>
</body></html>"""
        write(root / "text/text.html", text)


def serve(root: Path) -> ThreadingHTTPServer:
    handler = partial(QuietHandler, directory=str(root))
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def reset(page, url: str) -> None:
    page.goto(url)
    page.evaluate("localStorage.clear();")
    page.goto(url)
    page.wait_for_timeout(80)


def enter(page) -> None:
    page.evaluate("__VPE__.enter();")
    page.wait_for_timeout(220)


def exit_mode(page) -> None:
    page.evaluate("__VPE__.exit();")
    page.wait_for_timeout(120)


def state(page) -> dict:
    return page.evaluate(
        """() => {
          const s = window.__VPE__.state;
          const host = document.getElementById('__vpe_host');
          function pack(x) {
            return {
              id: x.d ? (x.d.idAttr || null) : null,
              tag: x.d ? x.d.tag : null,
              kind: x.kind || null,
              src: x.d ? (x.d.src || null) : null,
              anchor: x.anchor || null
            };
          }
          return {
            active: !!s.active,
            annotations: s.annotations.map(function (a) {
              return { comment: a.comment, kind: a.kind, targets: a.targets, time: a.time };
            }),
            selected: s.selected.map(pack),
            archived: (s.archived || []).map(function (a) {
              return {
                savedAt: a.savedAt,
                storedSha: a.storedPage ? a.storedPage.sha256 : null,
                currentSha: a.currentPage ? a.currentPage.sha256 : null,
                comments: (a.annotations || []).map(function (x) { return x.comment; })
              };
            }),
            versionStatus: s.versionStatus,
            storageState: s.storageState,
            saveError: s.saveError || null,
            lastArchiveExportAt: s.lastArchiveExportAt || null,
            placeMode: s.placeMode || null,
            list: !!(host && host.shadowRoot && host.shadowRoot.querySelector('.list')),
            archivePanel: !!(host && host.shadowRoot && host.shadowRoot.querySelector('.panel'))
          };
        }"""
    )


def focus_tag(page):
    return page.evaluate(
        """() => {
          const h = document.getElementById('__vpe_host');
          const a = h && h.shadowRoot && h.shadowRoot.activeElement;
          return a ? a.tagName : null;
        }"""
    )


def center(page, selector: str) -> dict:
    box = page.locator(selector).bounding_box()
    if not box:
        raise AssertionError("找不到可见元素：" + selector)
    return {"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2}


def click_center(page, selector: str, modifiers=None) -> None:
    pt = center(page, selector)
    if modifiers:
        for key in modifiers:
            page.keyboard.down(key)
    page.mouse.click(pt["x"], pt["y"])
    if modifiers:
        for key in reversed(modifiers):
            page.keyboard.up(key)
    page.wait_for_timeout(140)


def row_index(page, element_id: str) -> int:
    return page.evaluate(
        """(id) => {
          const s = window.__VPE__.state;
          return (s.listItems || []).findIndex(function (it) {
            return it && it.d && it.d.idAttr === id;
          });
        }""",
        element_id,
    )


def row_center(page, element_id: str):
    return page.evaluate(
        """(id) => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const s = window.__VPE__.state;
          const idx = (s.listItems || []).findIndex(function (it) {
            return it && it.d && it.d.idAttr === id;
          });
          const rows = Array.from(sr.querySelectorAll('.list .row'));
          if (idx < 0 || idx >= rows.length) { return null; }
          const b = rows[idx].getBoundingClientRect();
          return { x: b.left + b.width * 0.6, y: b.top + b.height / 2 };
        }""",
        element_id,
    )


def click_row(page, element_id: str) -> None:
    pt = row_center(page, element_id)
    if not pt:
        raise AssertionError("列表中没有行：" + element_id)
    page.mouse.click(pt["x"], pt["y"])
    page.wait_for_timeout(140)


def click_checkbox(page, element_id: str) -> None:
    ok = page.evaluate(
        """(id) => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const s = window.__VPE__.state;
          const idx = (s.listItems || []).findIndex(function (it) {
            return it && it.d && it.d.idAttr === id;
          });
          const rows = Array.from(sr.querySelectorAll('.list .row'));
          if (idx < 0 || idx >= rows.length) { return false; }
          const ck = rows[idx].querySelector('.ck');
          if (!ck) { return false; }
          ck.click();
          return true;
        }""",
        element_id,
    )
    if not ok:
        raise AssertionError("没有勾选框：" + element_id)
    page.wait_for_timeout(120)


def click_list_button(page, text: str) -> bool:
    return page.evaluate(
        """(text) => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = Array.from(sr.querySelectorAll('.list .hd button')).find(function (x) {
            return x.textContent.indexOf(text) >= 0;
          });
          if (!b) { return false; }
          b.click();
          return true;
        }""",
        text,
    )


def click_toolbar_button(page, text: str) -> bool:
    return page.evaluate(
        """(text) => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = Array.from(sr.querySelectorAll('.bar button')).find(function (x) {
            return x.textContent.trim() === text;
          });
          if (!b) { return false; }
          b.click();
          return true;
        }""",
        text,
    )


def store_status(page) -> str:
    return page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = sr.querySelector('.bar button.store');
          return b ? b.textContent.trim() : '';
        }"""
    )


def open_store(page) -> None:
    page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = sr.querySelector('.bar button.store');
          if (b) { b.click(); }
        }"""
    )
    page.wait_for_timeout(80)


def click_store_action(page, text: str) -> bool:
    return page.evaluate(
        """(text) => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = Array.from(sr.querySelectorAll('.panel button')).find(function (x) {
            return x.textContent.trim() === text && getComputedStyle(x).display !== 'none';
          });
          if (!b) { return false; }
          b.click();
          return true;
        }""",
        text,
    )


def download_json(page, action) -> dict:
    with page.expect_download() as dl:
        action()
    path = dl.value.path()
    return json.loads(Path(path).read_text(encoding="utf-8"))


def export_data(page) -> dict:
    return json.loads(page.evaluate("__VPE__.exportText();"))


def archive_badge(page) -> dict:
    return page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = sr.querySelector('.bar button[title]') || null;
          const btns = Array.from(sr.querySelectorAll('.bar button')).map(function (x) {
            return { text: x.textContent.trim(), display: getComputedStyle(x).display };
          });
          return { buttons: btns, archiveText: b ? b.textContent.trim() : null };
        }"""
    )


def test_single_click_rows_and_hierarchy(page, base: str) -> None:
    reset(page, base + "/main/page.html")
    enter(page)
    assert state(page)["active"] is True

    click_center(page, "#alpha")
    s = state(page)
    assert len(s["selected"]) == 1, s
    assert s["selected"][0]["id"] == "alpha", s["selected"]
    assert s["selected"][0]["kind"] == "element", s["selected"]
    assert s["list"] is True, "单击后候选列表应保持打开"
    assert focus_tag(page) == "TEXTAREA", "单击后意见框应聚焦"

    click_row(page, "card1")
    s = state(page)
    assert len(s["selected"]) == 1 and s["selected"][0]["id"] == "card1", s["selected"]

    click_checkbox(page, "alpha")
    s = state(page)
    assert len(s["selected"]) == 2, s["selected"]
    assert s["selected"][0]["id"] == "card1", "勾选不得改变当前 anchor"
    assert s["selected"][1]["id"] == "alpha"
    assert s["selected"][1]["src"]["coord"] == "src/app.js:6", s["selected"][1]["src"]

    assert click_list_button(page, "父级"), "缺少父级按钮"
    s = state(page)
    assert [x["id"] for x in s["selected"]] == ["wrap", "alpha"], s["selected"]
    assert all(x["id"] != "card1" for x in s["selected"]), s["selected"]

    exit_mode(page)
    enter(page)
    click_center(page, "#alpha")
    assert click_list_button(page, "父级"), "缺少父级按钮"
    assert state(page)["selected"][0]["id"] == "card1"
    assert click_list_button(page, "子级"), "缺少子级按钮"
    assert state(page)["selected"][0]["id"] == "alpha"

    exit_mode(page)
    enter(page)
    click_center(page, "#sub")
    src = state(page)["selected"][0]["src"]
    assert src["confidence"] == "inherited" and src["coord"] == "src/app.js:3", src
    assert src["weak"] is True and src["degraded"] is True, src
    print("PASS 单击聚焦 / 行替换 / 勾选多选 / 层级切换 / 继承坐标降级")


def test_point_region_multi_and_export(page, base: str) -> None:
    reset(page, base + "/main/page.html")
    enter(page)

    click_center(page, "#card2", modifiers=["Control"])
    s = state(page)
    assert len(s["selected"]) == 1 and s["selected"][0]["kind"] == "point", s["selected"]
    assert s["list"] is False, "显式定点不应被自动展开的候选覆盖"
    assert focus_tag(page) == "TEXTAREA"
    page.evaluate("__VPE__.commit('point-note', 'question');")
    page.wait_for_timeout(80)

    b1 = page.locator("#card1").bounding_box()
    b2 = page.locator("#card2").bounding_box()
    x1, y1 = b1["x"] - 6, b1["y"] - 6
    x2, y2 = b2["x"] + b2["width"] + 6, b2["y"] + b2["height"] + 6
    page.keyboard.down("Shift")
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=6)
    page.mouse.up()
    page.keyboard.up("Shift")
    page.wait_for_timeout(180)
    s = state(page)
    assert len(s["selected"]) == 1 and s["selected"][0]["kind"] == "region", s["selected"]
    assert s["selected"][0]["anchor"] and s["selected"][0]["anchor"]["rect"]["w"] > 0
    assert s["list"] is True
    page.evaluate("__VPE__.commit('region-note', 'change-style');")
    page.wait_for_timeout(80)

    exit_mode(page)
    enter(page)
    click_center(page, "#alpha")
    click_checkbox(page, "card1")
    assert len(state(page)["selected"]) == 2
    page.evaluate("__VPE__.commit('multi-note', 'change-text');")
    page.wait_for_timeout(80)

    data = export_data(page)
    anns = data["annotations"]
    assert [a["kind"] for a in anns] == ["point", "region", "elements"], [a["kind"] for a in anns]
    point, region, multi = anns
    assert point["targets"][0]["type"] == "point"
    assert point["targets"][0]["kind"] == "point"
    assert point["anchor"]["mode"] == "point"
    assert point["targets"][0]["src"]["origin"] == "data-src"
    assert point["targets"][0]["src"]["coord"] == "src/app.js:4"
    assert region["targets"][0]["type"] == "region"
    assert region["anchor"]["mode"] == "region"
    assert region["targets"][0]["src"] is None
    assert multi["targets"][0]["type"] == "element"
    assert [t["type"] for t in multi["targets"]] == ["element", "element"]
    assert len(multi["targets"]) == 2
    print("PASS 定点 / 区域 / 多目标导出")


def test_explicit_point_region_buttons(page, base: str) -> None:
    reset(page, base + "/main/page.html")
    enter(page)

    assert click_toolbar_button(page, "定点"), "toolbar 应有定点按钮"
    click_center(page, "#card1")
    page.wait_for_timeout(120)
    s = state(page)
    assert len(s["selected"]) == 1 and s["selected"][0]["kind"] == "point", s["selected"]
    assert s["list"] is False, "显式定点不应展开候选列表"
    assert s["placeMode"] is None
    assert focus_tag(page) == "TEXTAREA"
    page.evaluate("__VPE__.commit('explicit-point', 'question');")
    page.wait_for_timeout(80)

    assert click_toolbar_button(page, "区域"), "toolbar 应有区域按钮"
    b1 = page.locator("#card1").bounding_box()
    b2 = page.locator("#card2").bounding_box()
    page.mouse.move(b1["x"] - 6, b1["y"] - 6)
    page.mouse.down()
    page.mouse.move(b2["x"] + b2["width"] + 6, b2["y"] + b2["height"] + 6, steps=6)
    page.mouse.up()
    page.wait_for_timeout(180)
    s = state(page)
    assert len(s["selected"]) == 1 and s["selected"][0]["kind"] == "region", s["selected"]
    assert s["selected"][0]["anchor"]["rect"]["w"] > 0
    assert s["placeMode"] is None
    click_checkbox(page, "card2")
    assert len(state(page)["selected"]) == 2
    page.evaluate("__VPE__.commit('explicit-region-multi', 'change-style');")
    page.wait_for_timeout(80)

    data = export_data(page)
    point, multi = data["annotations"]
    assert point["kind"] == "point"
    assert point["targets"][0]["type"] == "point"
    assert point["targets"][0]["anchor"]["mode"] == "point"
    assert point["targets"][0]["anchor"]["docPx"]
    assert multi["kind"] == "elements"
    assert [t["type"] for t in multi["targets"]] == ["region", "element"]
    assert multi["targets"][0]["anchor"]["mode"] == "region"
    assert multi["targets"][0]["anchor"]["rect"]["w"] > 0

    exit_mode(page)
    enter(page)
    click_center(page, "#card1")
    added = page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const items = __VPE__.state.listItems || [];
          const idx = items.findIndex(function (it) { return it.kind === 'point'; });
          const rows = Array.from(sr.querySelectorAll('.list .row'));
          const ck = idx >= 0 && rows[idx] && rows[idx].querySelector('.ck');
          if (!ck) { return false; }
          ck.click();
          return true;
        }"""
    )
    assert added, "列表应有点位复选框"
    s = state(page)
    assert [x["kind"] for x in s["selected"]] == ["element", "point"], s["selected"]
    page.evaluate("__VPE__.commit('point-member', 'question');")
    page.wait_for_timeout(80)

    exit_mode(page)
    enter(page)
    assert click_toolbar_button(page, "区域")
    b1 = page.locator("#card1").bounding_box()
    b2 = page.locator("#card2").bounding_box()
    page.mouse.move(b1["x"] - 6, b1["y"] - 6)
    page.mouse.down()
    page.mouse.move(b2["x"] + b2["width"] + 6, b2["y"] + b2["height"] + 6, steps=6)
    page.mouse.up()
    page.wait_for_timeout(180)
    page.evaluate("window.__vpeRegion = __VPE__.state.selected[0];")
    exit_mode(page)
    enter(page)
    click_center(page, "#card2")
    page.evaluate("__VPE__.toggle(window.__vpeRegion);")
    page.wait_for_timeout(80)
    s = state(page)
    assert [x["kind"] for x in s["selected"]] == ["element", "region"], s["selected"]
    page.evaluate("__VPE__.commit('region-member', 'change-style');")
    page.wait_for_timeout(80)

    data = export_data(page)
    point_member, region_member = data["annotations"][2], data["annotations"][3]
    assert point_member["kind"] == "elements"
    assert [t["type"] for t in point_member["targets"]] == ["element", "point"]
    assert point_member["targets"][1]["anchor"]["mode"] == "point"
    assert point_member["targets"][1]["anchor"]["docPx"]
    assert region_member["kind"] == "elements"
    assert [t["type"] for t in region_member["targets"]] == ["element", "region"]
    assert region_member["targets"][1]["anchor"]["mode"] == "region"
    assert region_member["targets"][1]["anchor"]["rect"]["w"] > 0
    print("PASS 显式定点/区域按钮与多目标几何（含非首 target）")


def test_class_tie_degrades(page, base: str) -> None:
    reset(page, base + "/tie/tie.html")
    enter(page)
    click_center(page, ".status-line")
    s = state(page)
    assert len(s["selected"]) == 1, s["selected"]
    src = s["selected"][0]["src"]
    assert src["coord"] is None, src
    assert src["confidence"] == "ambiguous", src
    files = {c["file"] for c in src["candidates"]}
    assert files == {"src/app.js", "src/tpl_a/card.html", "src/tpl_b/card.html"}, src
    assert len(src["candidates"]) == 3
    print("PASS 类名平票降级为候选")


def test_multi_candidate_region_cannot_pick(page, base: str) -> None:
    reset(page, base + "/multi/multi.html")
    enter(page)
    box = page.locator(".dup-text").bounding_box()
    page.mouse.click(box["x"] + 10, box["y"] + box["height"] - 2)
    page.wait_for_timeout(160)
    src = state(page)["selected"][0]["src"]
    assert src["coord"] is None, src
    assert src["confidence"] == "ambiguous", src
    coords = {c["file"] + ":" + str(c["line"]) for c in src["candidates"]}
    assert coords == {
        "src/app.js:7", "src/tpl_a/card.html:4", "src/tpl_b/card.html:6"
    }, src["candidates"]
    print("PASS 多候选不靠区域投票挑行")


def test_text_exact_beats_substring(page, base: str) -> None:
    reset(page, base + "/text/text.html")
    enter(page)
    click_center(page, "#txt")
    src = state(page)["selected"][0]["src"]
    assert src["confidence"] == "ambiguous", src
    files = {c["file"] for c in src["candidates"]}
    assert files == {"src/app.js"}, src["candidates"]
    assert {c["line"] for c in src["candidates"]} == {1, 6}, src["candidates"]

    page.evaluate(
        """() => {
          window.__VPE_LEXICON__.lex = { 'str:Alpha card': [[1, 3]] };
        }"""
    )
    exit_mode(page)
    enter(page)
    click_center(page, "#txt")
    src = state(page)["selected"][0]["src"]
    assert src["confidence"] == "low", src
    assert src["coord"] == "src/tpl_a/card.html:3", src
    assert src["weak"] is True and src["degraded"] is True, src
    assert "子串" in (src["why"] or ""), src
    print("PASS 精确文本优先 / 子串不得单独变精确行")


def test_version_restore_and_archive(page, fx: Fixtures, base: str) -> None:
    reset(page, base + "/ver/page.html")
    enter(page)
    click_center(page, "#card1")
    page.evaluate("__VPE__.commit('v1-note', 'question');")
    page.wait_for_timeout(80)

    page.reload()
    page.wait_for_timeout(150)
    s = state(page)
    assert len(s["annotations"]) == 1 and s["annotations"][0]["comment"] == "v1-note", s
    assert s["versionStatus"] == "match" and len(s["archived"]) == 0, s

    for idx, expected_archived, expected_comments in [
        (1, 1, {"v1-note"}),
        (2, 2, {"v1-note", "v2-note"}),
    ]:
        run_make(fx.ver_sources[idx], fx.root / "ver/page.html")
        page.reload()
        page.wait_for_timeout(180)
        s = state(page)
        assert len(s["annotations"]) == 0, "换版不得恢复旧批注：" + repr(s["annotations"])
        assert len(s["archived"]) == expected_archived, s["archived"]
        assert s["versionStatus"] == "mismatch", s["versionStatus"]
        archived_comments = {c for a in s["archived"] for c in a["comments"]}
        assert expected_comments.issubset(archived_comments), archived_comments
        assert s["annotations"] == [] or all(a["comment"] != "v1-note" for a in s["annotations"])
        enter(page)
        badge = archive_badge(page)
        assert any("旧版批注 (%d)" % expected_archived in b["text"] for b in badge["buttons"]), badge
        data = export_data(page)
        assert data["page"]["versionStatus"] == "mismatch"
        assert data["page"]["archivedCount"] == expected_archived

        if idx == 1:
            page.reload()
            page.wait_for_timeout(120)
            again = state(page)
            assert len(again["archived"]) == 1, "刷新不得重复归档"
            enter(page)
            click_center(page, "#card1")
            page.evaluate("__VPE__.commit('v2-note', 'change-text');")
            page.wait_for_timeout(80)
            page.reload()
            page.wait_for_timeout(150)
            s2 = state(page)
            assert len(s2["annotations"]) == 1 and s2["annotations"][0]["comment"] == "v2-note", s2
            assert len(s2["archived"]) == 1 and s2["versionStatus"] == "match", s2

    with page.expect_download() as dl:
        page.evaluate("__VPE__.exportArchived();")
    archived_payload = json.loads(Path(dl.value.path()).read_text(encoding="utf-8"))
    assert archived_payload["schema"] == "page-annotations/archive/v1"
    assert len(archived_payload["records"]) == 2
    shas = {r["storedPage"]["sha256"] for r in archived_payload["records"]}
    assert len(shas) == 2, shas
    print("PASS 同版恢复 / 换版归档 / v1→v2→v3 / 刷新不重复")


def test_archive_does_not_truncate(page, base: str) -> None:
    reset(page, base + "/ver/page.html")
    page.evaluate(
        """() => {
          const key = 'vpe::/ver/page.html';
          const akey = 'vpe::archived::/ver/page.html';
          const archived = [];
          for (let i = 0; i < 12; i++) {
            archived.push({
              archivedAt: '2026-01-01T00:00:00Z',
              storedPage: { sha256: String(i).padStart(64, '0'), bytes: i + 1 },
              currentPage: { sha256: 'f'.repeat(64) },
              savedAt: 'old-' + i,
              annotations: [{ comment: 'old-note-' + i, targets: [] }]
            });
          }
          localStorage.setItem(akey, JSON.stringify(archived));
          localStorage.setItem(key, JSON.stringify({
            schema: 'page-annotations/v1-proto',
            page: { sha256: 'e'.repeat(64), bytes: 9 },
            savedAt: 'current',
            annotations: [{ comment: 'new-page-note', targets: [] }]
          }));
        }"""
    )
    page.reload()
    page.wait_for_timeout(200)
    s = state(page)
    assert s["versionStatus"] == "mismatch", s
    assert len(s["archived"]) == 13, "归档不得截断到 12 条：" + str(len(s["archived"]))
    comments = {c for a in s["archived"] for c in a["comments"]}
    assert "old-note-0" in comments and "old-note-11" in comments, comments
    assert "new-page-note" in comments, comments
    assert s["annotations"] == [], s["annotations"]
    print("PASS 归档保留超过 12 条")


def test_quota_failure_keeps_original(page, base: str) -> None:
    reset(page, base + "/ver/page.html")
    page.evaluate(
        """() => {
          const key = 'vpe::/ver/page.html';
          localStorage.removeItem('vpe::archived::/ver/page.html');
          localStorage.setItem(key, JSON.stringify({
            schema: 'page-annotations/v1-proto',
            page: { sha256: 'd'.repeat(64), bytes: 1 },
            savedAt: 'quota-old',
            annotations: [{
              id: 'a1', comment: 'quota-old-note', kind: 'elements',
              targets: []
            }]
          }));
        }"""
    )
    page.add_init_script(
        """(() => {
          const desc = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
          window.__origSetItem = desc.value;
          Storage.prototype.setItem = function (key, value) {
            if (String(key).indexOf('vpe::archived::') === 0) {
              throw new DOMException('quota', 'QuotaExceededError');
            }
            return desc.value.call(this, key, value);
          };
        })();"""
    )
    page.reload()
    page.wait_for_timeout(240)
    s = state(page)
    assert s["versionStatus"] == "mismatch", s
    assert s["annotations"] == [], s["annotations"]
    assert len(s["archived"]) == 1, s["archived"]
    assert s["archived"][0]["comments"] == ["quota-old-note"], s["archived"]
    assert s["storageState"] == "blocked", s
    enter(page)
    assert store_status(page) == "归档阻断", store_status(page)

    stored = page.evaluate(
        "() => { const raw = localStorage.getItem('vpe::/ver/page.html');"
        " return raw ? JSON.parse(raw) : null; }"
    )
    assert stored and stored["annotations"][0]["comment"] == "quota-old-note", stored
    assert page.evaluate(
        "() => localStorage.getItem('vpe::archived::/ver/page.html')"
    ) is None

    with page.expect_download() as dl:
        page.evaluate("__VPE__.exportArchived();")
    payload = json.loads(Path(dl.value.path()).read_text(encoding="utf-8"))
    comments = {c for r in payload["records"] for c in
                [x.get("comment") for x in r.get("annotations", [])]}
    assert "quota-old-note" in comments, payload

    enter(page)
    click_center(page, "#card1")
    page.evaluate("__VPE__.commit('blocked-new-note', 'question');")
    page.wait_for_timeout(100)
    stored = page.evaluate(
        "() => JSON.parse(localStorage.getItem('vpe::/ver/page.html'))"
    )
    assert stored["annotations"][0]["comment"] == "quota-old-note", stored
    assert all(a["comment"] != "blocked-new-note" for a in stored["annotations"])
    s = state(page)
    assert s["storageState"] == "blocked", s
    assert store_status(page) == "归档阻断", store_status(page)

    page.reload()
    page.wait_for_timeout(220)
    s = state(page)
    assert s["versionStatus"] == "mismatch", s
    assert len(s["archived"]) == 1 and s["archived"][0]["comments"] == ["quota-old-note"], s
    assert page.evaluate(
        "() => !!localStorage.getItem('vpe::/ver/page.html')"
    )

    page.evaluate(
        """() => {
          if (window.__origSetItem) { Storage.prototype.setItem = window.__origSetItem; }
        }"""
    )
    enter(page)
    open_store(page)
    assert click_store_action(page, "重试保存"), "归档阻断时应有重试保存"
    page.wait_for_timeout(150)
    s = state(page)
    assert s["storageState"] == "saved", s
    assert len(s["archived"]) == 1, s
    assert page.evaluate(
        "() => JSON.parse(localStorage.getItem('vpe::/ver/page.html')).annotations.length"
    ) == 0, "重试归档成功后应写入不含旧批注的当前页"
    print("PASS 归档配额失败：原记录不删不覆盖、可导出、刷新仍在、重试可归档")


def test_current_key_quota_and_cleanup(page, base: str) -> None:
    """当前键写失败时只报仅内存；清理归档批次需先导出，取消不丢记录。"""
    reset(page, base + "/main/page.html")
    enter(page)
    click_center(page, "#alpha")
    page.evaluate("__VPE__.commit('seed-note', 'change-text');")
    page.wait_for_timeout(100)
    seed_raw = page.evaluate("() => localStorage.getItem('vpe::/main/page.html')")
    assert seed_raw, "首次提交应写入当前页"

    page_meta = export_data(page)["page"]
    page.evaluate(
        """(pageMeta) => {
          const key = 'vpe::archived::/main/page.html';
          localStorage.setItem(key, JSON.stringify([{
            archivedAt: '2026-01-01T00:00:00Z',
            storedPage: pageMeta,
            currentPage: pageMeta,
            savedAt: 'archive-old',
            annotations: [{ id: 'a9', comment: 'archive-note', targets: [] }]
          }]));
        }""",
        page_meta,
    )
    page.reload()
    page.wait_for_timeout(180)
    assert len(state(page)["annotations"]) == 1
    assert len(state(page)["archived"]) == 1

    page.add_init_script(
        """(() => {
          if (localStorage.getItem('__vpe_quota_off') === '1') { return; }
          const desc = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
          window.__origSetItem = desc.value;
          Storage.prototype.setItem = function (key, value) {
            if (String(key) === 'vpe::/main/page.html') {
              throw new DOMException('quota', 'QuotaExceededError');
            }
            return desc.value.call(this, key, value);
          };
        })();"""
    )
    page.reload()
    page.wait_for_timeout(180)
    enter(page)
    click_center(page, "#card2")
    page.evaluate("__VPE__.commit('memory-note', 'question');")
    page.wait_for_timeout(100)

    s = state(page)
    assert s["storageState"] == "memory", s
    assert store_status(page) == "仅内存", store_status(page)
    current_raw = page.evaluate("() => localStorage.getItem('vpe::/main/page.html')")
    assert current_raw == seed_raw, "写失败时当前键不得被覆盖"
    exported = export_data(page)
    assert {a["comment"] for a in exported["annotations"]} == {"seed-note", "memory-note"}, exported

    open_store(page)
    with page.expect_download() as dl:
        assert click_store_action(page, "导出当前批注"), "存储面板应有导出当前批注"
    current_payload = json.loads(Path(dl.value.path()).read_text(encoding="utf-8"))
    assert {a["comment"] for a in current_payload["annotations"]} == {"seed-note", "memory-note"}
    assert page.evaluate("() => localStorage.getItem('vpe::/main/page.html')") == seed_raw

    with page.expect_download() as dl2:
        assert click_store_action(page, "导出旧版归档"), "存储面板应有导出旧版归档"
    archived_payload = json.loads(Path(dl2.value.path()).read_text(encoding="utf-8"))
    assert len(archived_payload["records"]) == 1, archived_payload

    page.once("dialog", lambda d: d.dismiss())
    assert click_store_action(page, "清理已归档批次"), "存储面板应有清理入口"
    page.wait_for_timeout(120)
    assert len(state(page)["archived"]) == 1, "取消确认后不得删除归档"
    assert page.evaluate("() => !!localStorage.getItem('vpe::archived::/main/page.html')")

    page.once("dialog", lambda d: d.accept())
    assert click_store_action(page, "清理已归档批次")
    page.wait_for_timeout(150)
    assert len(state(page)["archived"]) == 0
    assert page.evaluate("() => localStorage.getItem('vpe::archived::/main/page.html')") is None
    assert page.evaluate("() => localStorage.getItem('vpe::/main/page.html')") == seed_raw, \
        "清理归档不得删除未归档的当前原件"

    page.evaluate(
        """() => {
          localStorage.setItem('__vpe_quota_off', '1');
          if (window.__origSetItem) { Storage.prototype.setItem = window.__origSetItem; }
        }"""
    )
    assert click_store_action(page, "重试保存"), "清理后应有重试保存"
    page.wait_for_timeout(150)
    s = state(page)
    assert s["storageState"] == "saved", s
    assert store_status(page) == "已保存", store_status(page)

    page.reload()
    page.wait_for_timeout(180)
    s = state(page)
    assert {a["comment"] for a in s["annotations"]} == {"seed-note", "memory-note"}, s
    assert len(s["archived"]) == 0
    print("PASS 当前键配额失败 / 清理取消无损 / 导出后清理恢复落盘")


def test_corrupt_archive_preserved(page, base: str) -> None:
    reset(page, base + "/ver/page.html")
    broken = '{not-json'
    page.evaluate(
        """(broken) => {
          localStorage.setItem('vpe::archived::/ver/page.html', broken);
          localStorage.setItem('vpe::/ver/page.html', JSON.stringify({
            schema: 'page-annotations/v1-proto',
            page: { sha256: 'e'.repeat(64), bytes: 1 },
            savedAt: 'corrupt-old',
            annotations: [{
              id: 'a1', comment: 'corrupt-old-note', kind: 'elements',
              targets: []
            }]
          }));
        }""",
        broken,
    )
    page.reload()
    page.wait_for_timeout(240)
    s = state(page)
    assert s["versionStatus"] == "mismatch", s
    assert len(s["archived"]) == 2, s["archived"]
    comments = {c for a in s["archived"] for c in a["comments"]}
    assert "corrupt-old-note" in comments, s["archived"]
    assert page.evaluate(
        "() => localStorage.getItem('vpe::archived::/ver/page.html')"
    ) == broken, "损坏的归档原串不得被覆盖"

    with page.expect_download() as dl:
        page.evaluate("__VPE__.exportArchived();")
    payload = json.loads(Path(dl.value.path()).read_text(encoding="utf-8"))
    assert any(r.get("raw") == broken for r in payload["records"]), payload
    assert any(
        c.get("comment") == "corrupt-old-note"
        for r in payload["records"] for c in r.get("annotations", [])
    ), payload

    page.reload()
    page.wait_for_timeout(220)
    assert page.evaluate(
        "() => localStorage.getItem('vpe::archived::/ver/page.html')"
    ) == broken, "刷新后仍应保留原串"
    print("PASS ARCHIVE_KEY 损坏：原串不覆盖、旧记录与原文均可导出")


def test_lexicon_full_precedence_and_safe_fallback(page, base: str, root: Path) -> None:
    """FULL 表优先；只有旧运行时的安全子集时不得给出 medium/精确行。"""
    page_meta = "{ path: '/lex/lex.html', sha256: 'c" + "0" * 63 + \
                "', bytes: 256, title: 'lexicon fixture' }"
    full = """{
      v: 1,
      files: ['app.js', 'tpl_a/card.html', 'gen.py'],
      lines: {
        'app.js:7': 'status text', 'tpl_a/card.html:4': 'status text',
        'gen.py:9': 'status text', 'app.js:8': 'vote'
      },
      lex: {
        'str:status text': [[0, 7], [1, 4], [2, 9]],
        'cls:status-line': [[0, 7], [1, 4], [2, 9]],
        'cls:vote': [[0, 8]]
      }
    }"""
    safe = """{
      v: 1,
      files: ['app.js', 'tpl_a/card.html', 'gen.py'],
      lines: { 'app.js:8': 'vote' },
      lex: { 'cls:vote': [[0, 8]] }
    }"""
    common = """<!doctype html><html><head><meta charset="utf-8"><title>lexicon fixture</title>
<style>.status-line{padding:10px;border:1px solid #ccc;width:240px}
.vote{display:inline-block;padding:4px}</style></head><body>
<div id="mwrap"><div id="vote-a" class="vote">A</div><div id="vote-b" class="vote">B</div>
<div class="status-line">status text</div></div>
<script>
window.__VPE_PAGE__ = %s;
window.__VPE_LEXICON__ = %s;
%s
</script><script src="/annotator.js"></script>
</body></html>""" % (page_meta, safe, "window.__VPE_LEXICON_FULL__ = " + full + ";")

    write(root / "lex/full.html", common)
    write(root / "lex/safe.html", common.replace(
        "window.__VPE_LEXICON_FULL__ = " + full + ";", ""))

    reset(page, base + "/lex/full.html")
    enter(page)
    click_center(page, ".status-line")
    src = state(page)["selected"][0]["src"]
    assert src["origin"] == "lexicon", src
    assert src["confidence"] == "ambiguous" and src["coord"] is None, src
    assert len(src["candidates"]) == 3, src
    assert {c["file"] for c in src["candidates"]} == {
        "app.js", "tpl_a/card.html", "gen.py"}, src

    reset(page, base + "/lex/safe.html")
    enter(page)
    click_center(page, ".status-line")
    src = state(page)["selected"][0]["src"]
    assert src["coord"] is None, "安全子集不得给出精确行：" + repr(src)
    assert src["confidence"] not in ("high", "medium"), src
    assert src["weak"] is True, src
    print("PASS LEXICON_FULL 优先 / 旧安全子集不冒精确行")


def test_weak_evidence(page, base: str) -> None:
    reset(page, base + "/weak/weak.html")
    enter(page)

    click_center(page, "#amb")
    s = state(page)
    src = s["selected"][0]["src"]
    assert src["confidence"] == "ambiguous" and src["coord"] is None, src
    assert src["weak"] is True and src["degraded"] is True, src
    assert len(src["candidates"]) == 2, src["candidates"]
    assert src["origin"] == "index"
    badge = page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = sr.querySelector('.panel .srcw') || sr.querySelector('.panel .srcb');
          return b ? b.textContent.trim() : null;
        }"""
    )
    assert badge == "候选 2", badge
    page.evaluate("__VPE__.commit('amb-note', 'question');")
    page.wait_for_timeout(80)

    exit_mode(page)
    enter(page)
    wbox = page.locator("#weak").bounding_box()
    page.mouse.click(wbox["x"] + 12, wbox["y"] + wbox["height"] / 2)
    page.wait_for_timeout(140)
    s = state(page)
    src = s["selected"][0]["src"]
    assert src["confidence"] == "medium" and src["coord"] == "src/a.js:10", src
    assert src["weak"] is True and src["degraded"] is True, src
    assert src["lineText"] == "export const x = 1;", src
    badge = page.evaluate(
        """() => {
          const sr = document.getElementById('__vpe_host').shadowRoot;
          const b = sr.querySelector('.panel .srcw') || sr.querySelector('.panel .srcb');
          return b ? b.textContent.trim() : null;
        }"""
    )
    assert badge == "弱证据", badge
    page.evaluate("__VPE__.commit('weak-note', 'change-style');")
    page.wait_for_timeout(80)

    data = export_data(page)
    amb = data["annotations"][0]["targets"][0]["src"]
    weak = data["annotations"][1]["targets"][0]["src"]
    assert amb["coord"] is None and len(amb["candidates"]) == 2
    for candidate in amb["candidates"]:
        assert set(candidate) == {"file", "line", "lineText", "kind", "confidence", "why"}, candidate
        assert "line_text" not in candidate
        assert isinstance(candidate["line"], int)
    assert weak["coord"] == "src/a.js:10" and weak["lineText"].startswith("export const")
    assert weak["weak"] is True and weak["degraded"] is True
    print("PASS 弱证据降级 / 候选字段 camelCase / 导出保留候选")


def test_unverified_and_old_target(page, base: str) -> None:
    reset(page, base + "/main/page.html")
    enter(page)
    click_center(page, "#alpha")
    page.evaluate("__VPE__.commit('legacy-note', 'question');")
    page.wait_for_timeout(80)

    page.evaluate(
        """() => {
          const key = 'vpe::' + location.pathname;
          const rec = JSON.parse(localStorage.getItem(key));
          delete rec.page.sha256;
          delete rec.page.bytes;
          const t = rec.annotations[0].targets[0];
          delete t.type;
          t.kind = 'element';
          localStorage.setItem(key, JSON.stringify(rec));
        }"""
    )
    page.reload()
    page.wait_for_timeout(180)
    s = state(page)
    assert len(s["annotations"]) == 1 and s["annotations"][0]["comment"] == "legacy-note", s
    assert s["versionStatus"] == "unverified", s["versionStatus"]
    target = s["annotations"][0]["targets"][0]
    assert target.get("type") is None and target.get("kind") == "element", target
    data = export_data(page)
    assert data["page"]["versionStatus"] == "unverified"
    assert data["annotations"][0]["targets"][0].get("type") is None
    print("PASS 缺指纹降级 unverified / 旧 target 无 type 原样保留")


def test_viewport_unchanged(page, base: str) -> None:
    reset(page, base + "/main/page.html")
    metric = """() => ({
      inner: window.innerWidth,
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    })"""
    before = page.evaluate(metric)
    enter(page)
    during = page.evaluate(metric)
    exit_mode(page)
    after = page.evaluate(metric)
    assert before == during == after, (before, during, after)
    widths = (before["inner"], before["client"], before["scroll"])
    assert widths[0] == widths[1] == widths[2], widths
    print("PASS 进入/退出前后正文视口宽度不变")


def test_legacy_probe(root: Path) -> None:
    src = root / "legacy/src/page.html"
    write(src.parent / "app.js", "export const target = 'legacy probe';\n")
    write(src, """<!doctype html>
<html><head><meta charset="utf-8"><title>legacy probe</title></head><body>
<h1>Legacy probe</h1>
<div id="target" data-src="app.js:1" style="margin-top:90px;width:320px;height:90px;border:1px solid #333">Target</div>
<canvas id="cv" width="160" height="60"></canvas>
<script>
var c = document.getElementById('cv');
var g = c.getContext('2d');
g.fillStyle = '#08f';
g.fillRect(0, 0, 90, 40);
</script>
<div style="height:1700px"></div>
</body></html>""")
    out = root / "legacy/page.annotate.html"
    proc = run_make(src, out, "--verify")
    text = proc.stdout + proc.stderr
    assert "VPE_SELFTEST" in text or "进入" in text, text
    fails = [line for line in text.splitlines() if "✗" in line]
    assert not fails, "\n".join(fails)
    oks = [line for line in text.splitlines() if "✓" in line]
    assert len(oks) >= 10, "旧探针检查项不足 10 条：\n" + text
    print("PASS 旧 SELFTEST 10 项无回归")


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="vpe-browser-") as td:
        root = Path(td)
        fx = Fixtures(root)
        httpd = serve(root)
        base = "http://127.0.0.1:%d" % httpd.server_address[1]
        edge = find_edge()
        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(channel="msedge", headless=True)
            except PlaywrightError:
                if not edge:
                    raise
                browser = pw.chromium.launch(executable_path=edge, headless=True)
            context = browser.new_context(
                viewport={"width": 1280, "height": 900}, accept_downloads=True
            )
            page = context.new_page()
            try:
                test_single_click_rows_and_hierarchy(page, base)
                test_point_region_multi_and_export(page, base)
                test_explicit_point_region_buttons(page, base)
                test_class_tie_degrades(page, base)
                test_multi_candidate_region_cannot_pick(page, base)
                test_text_exact_beats_substring(page, base)
                test_version_restore_and_archive(page, fx, base)
                test_archive_does_not_truncate(page, base)
                quota_ctx = browser.new_context(
                    viewport={"width": 1280, "height": 900}, accept_downloads=True
                )
                try:
                    test_quota_failure_keeps_original(quota_ctx.new_page(), base)
                finally:
                    quota_ctx.close()
                cleanup_ctx = browser.new_context(
                    viewport={"width": 1280, "height": 900}, accept_downloads=True
                )
                try:
                    test_current_key_quota_and_cleanup(cleanup_ctx.new_page(), base)
                finally:
                    cleanup_ctx.close()
                test_corrupt_archive_preserved(page, base)
                test_lexicon_full_precedence_and_safe_fallback(page, base, root)
                test_weak_evidence(page, base)
                test_unverified_and_old_target(page, base)
                test_viewport_unchanged(page, base)
                test_legacy_probe(root)
            finally:
                context.close()
                browser.close()
                httpd.shutdown()
        print("PASS 全部浏览器回归（临时目录 %s）" % root)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print("FAIL " + str(exc), file=sys.stderr)
        raise
