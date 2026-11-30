# 用途：守住「元素 → 源码位置」的边界——相对路径标识、歧义不当精确行、
# 混合页仍可反查运行时弹窗、td 标数据 / th 标表头、自检探针不退化。
#
# 运行（在 skills/visual-page-editor 目录下）：
#   python -m unittest discover -s evals -p test_sources.py
import html as html_lib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

VPE = Path(__file__).resolve().parents[1]
SCRIPTS = VPE / "scripts"
sys.path.insert(0, str(SCRIPTS))
import make_annotator  # noqa: E402

TPL_A = """<div class="card">
<p class="dup">甲重复文案</p>
<p class="dup2">乙重复文案</p>
<h1 id="only-a">甲模板独有段落</h1>
<table id="unique-tbl"><tr><th>唯一表头</th><td>0.43</td></tr></table>
<table id="explicit-tbl"><tbody><tr><th>显式表头</th><td>0.44</td></tr></tbody></table>
</div>
"""

TPL_B = """<div class="card">
<p class="dup">甲重复文案</p>
<p class="dup2">乙重复文案</p>
<h1 id="only-b">乙模板独有段落</h1>
<div class="other">乙模板结尾</div>
</div>
"""

APP_JS = """// mock source
document.getElementById("js-only").addEventListener("click", () => {
  const el = document.createElement("div");
  el.id = "popup";
  el.textContent = "对话框内容";
  document.body.appendChild(el);
});
"""

PAGE = """<!doctype html>
<html><head><meta charset="utf-8"><title>page</title></head>
<body>
<p>页面独有</p>
<div class="card" data-src="tpl_a/tpl.html:1">
  <p class="dup" data-src="tpl_a/tpl.html:2">甲重复文案</p>
  <p class="dup2" data-src="tpl_b/tpl.html:3">乙重复文案</p>
  <h1 id="only-a" data-src="tpl_a/tpl.html:4">甲模板独有段落</h1>
  <h1 id="only-b" data-src="tpl_b/tpl.html:4">乙模板独有段落</h1>
  <table id="unique-tbl" data-src="tpl_a/tpl.html:5"><tr><th>唯一表头</th><td>0.43</td></tr></table>
  <table id="explicit-tbl"><tbody><tr><th>显式表头</th><td>0.44</td></tr></tbody></table>
</div>
<canvas id="cv" width="300" height="150"></canvas>
<div style="height:1400px"></div>
</body></html>
"""

MIXED = """<!doctype html>
<html><head><meta charset="utf-8"><title>mixed</title></head>
<body>
<p>混合页独有</p>
<section data-src="src/app.js:2"><button id="btn">打开</button></section>
<div id="popup">弹窗标题</div>
</body></html>
"""

CLASS_SRC = """<div>alpha 只是说明文字</div>
<div class="beta">beta 类</div>
"""

NEW_RUNTIME = (
    "window.__VPE_CAPABILITIES__ = window.__VPE_CAPABILITIES__ || {};\n"
    "window.__VPE_CAPABILITIES__.multiCandidateAmbiguous = true;\n"
    "window.__VPE_CAPABILITIES__.fullLexicon = true;\n"
)


def write_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def inline_json(html, name):
    marker = "window.%s=" % name
    if marker not in html:
        return None
    return json.loads(html.split(marker, 1)[1].split(";</script>", 1)[0])


def has_cls(entry, name):
    return name in (entry.get("cls") or "").split()


class SourcesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._td = tempfile.TemporaryDirectory(prefix="vpe-sources-")
        cls.root = Path(cls._td.name)
        cls.proj = cls.root / "proj"
        cls.tpl_a = cls.proj / "tpl_a" / "tpl.html"
        cls.tpl_b = cls.proj / "tpl_b" / "tpl.html"
        cls.app_js = cls.proj / "src" / "app.js"
        cls.class_src = cls.proj / "misc.py"
        cls.page = cls.proj / "page.html"
        cls.mixed = cls.proj / "mixed.html"
        write_text(cls.tpl_a, TPL_A)
        write_text(cls.tpl_b, TPL_B)
        write_text(cls.app_js, APP_JS)
        write_text(cls.class_src, CLASS_SRC)
        write_text(cls.page, PAGE)
        write_text(cls.mixed, MIXED)
        cls.legacy_runtime = cls.root / "runtime-legacy.js"
        cls.capable_runtime = cls.root / "runtime-capable.js"
        write_text(cls.legacy_runtime,
                   "// 旧运行时：未声明 __VPE_CAPABILITIES__\n")
        write_text(cls.capable_runtime, NEW_RUNTIME)
        cls.sources = [cls.tpl_a, cls.tpl_b, cls.app_js]
        cls._idx = None

    @classmethod
    def tearDownClass(cls):
        cls._td.cleanup()

    def run_index(self):
        if self._idx is None:
            out = self.root / "index.json"
            cmd = [sys.executable, str(SCRIPTS / "index_elements.py"),
                   str(self.page), "-o", str(out)]
            for s in self.sources:
                cmd += ["--source", str(s)]
            proc = subprocess.run(cmd, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace")
            self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
            self._idx = json.loads(out.read_text(encoding="utf-8"))
        return self._idx

    def annotate(self, src, tag, sources, annotator=None):
        out = self.root / ("%s.annotate.html" % tag)
        cmd = [sys.executable, str(SCRIPTS / "make_annotator.py"),
               str(src), str(out)]
        for s in sources:
            cmd += ["--source", str(s)]
        if annotator:
            cmd += ["--annotator", str(annotator)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace")
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        return out.read_text(encoding="utf-8")

    def index_for(self, page, sources, tag):
        out = self.root / ("%s.index.json" % tag)
        cmd = [sys.executable, str(SCRIPTS / "index_elements.py"),
               str(page), "-o", str(out)]
        for s in sources:
            cmd += ["--source", str(s)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace")
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        return json.loads(out.read_text(encoding="utf-8"))

    def test_relative_source_identity(self):
        idx = self.run_index()
        by_id = {e["id"]: e for e in idx["elements"] if e.get("id")}
        self.assertEqual(by_id["only-a"]["src"][0]["file"], "tpl_a/tpl.html")
        self.assertEqual(by_id["only-a"]["src"][0]["line"], 4)
        self.assertEqual(by_id["only-b"]["src"][0]["file"], "tpl_b/tpl.html")
        self.assertEqual(by_id["only-b"]["src"][0]["line"], 4)
        self.assertEqual({s["file"] for s in idx["sources"]},
                         {"tpl_a/tpl.html", "tpl_b/tpl.html", "src/app.js"})

    def test_static_ambiguous_not_promoted(self):
        html = self.annotate(self.page, "page", self.sources)
        index = inline_json(html, "__VPE_INDEX__")
        self.assertIsNotNone(index)
        elems = self.run_index()["elements"]
        for text, line in (("甲重复文案", 2), ("乙重复文案", 3)):
            e = next(e for e in elems if has_cls(e, "dup" if text.startswith("甲") else "dup2"))
            entry = index[e["path"]]
            self.assertIsNone(entry["coord"], entry)
            self.assertEqual(entry["confidence"], "ambiguous", entry)
            self.assertGreaterEqual(len(entry["candidates"]), 2, entry)
            self.assertEqual({c["file"] for c in entry["candidates"]},
                             {"tpl_a/tpl.html", "tpl_b/tpl.html"})
            self.assertTrue(all(c["line"] == line for c in entry["candidates"]))

    def test_mixed_page_keeps_lexicon(self):
        html = self.annotate(self.mixed, "mixed", self.sources)
        lex = inline_json(html, "__VPE_LEXICON__")
        self.assertIsNotNone(lex)
        self.assertEqual(set(lex["files"]),
                         {"tpl_a/tpl.html", "tpl_b/tpl.html", "src/app.js"})
        self.assertIn("id:popup", lex["lex"])
        self.assertEqual(lex["lex"]["id:popup"], [[2, 4]])

    def test_table_cells_marked_data(self):
        idx = self.run_index()
        cells = [e for e in idx["elements"] if e["tag"] in ("td", "th")]
        self.assertGreaterEqual(len(cells), 2)
        for e in cells:
            kinds = {s.get("kind") for s in e["src"]}
            if e["tag"] == "td":
                self.assertIn("data", kinds, e)
                self.assertTrue(any("可能来自数据源" in (s.get("why") or "")
                                    for s in e["src"]), e)
            else:
                self.assertIn("header", kinds, e)
                self.assertNotIn("data", kinds, e)
                self.assertTrue(any("表头" in (s.get("why") or "")
                                    for s in e["src"]), e)
        divs = [e for e in idx["elements"] if e["tag"] == "div"]
        self.assertFalse(any(s.get("kind") in ("data", "header")
                             for e in divs for s in e["src"]))

    def test_mixed_lexicon_keeps_template_sources(self):
        page = self.root / "mixed-runtime.html"
        tpl = self.root / "mixed-runtime-tpl.html"
        js = self.root / "mixed-runtime.js"
        write_text(page, '<meta charset="utf-8">'
                        '<div data-src="mixed-runtime.js:1"></div>'
                        '<div id="known-popup" class="status-line">状态</div>')
        write_text(tpl, '<div id="known-popup" class="status-line">{{ status }}</div>')
        write_text(js, 'el.className = "status-line";\n')
        html = self.annotate(page, "mixed-runtime", [tpl, js],
                             annotator=self.legacy_runtime)
        full = inline_json(html, "__VPE_LEXICON_FULL__")
        self.assertIsNotNone(full)
        self.assertEqual(set(full["files"]),
                         {"mixed-runtime-tpl.html", "mixed-runtime.js"})
        self.assertEqual(len(full["lex"]["cls:status-line"]), 2)
        safe = inline_json(html, "__VPE_LEXICON__")
        self.assertIsNotNone(safe)
        self.assertIn("id:known-popup", safe["lex"])
        self.assertNotIn("cls:status-line", safe["lex"])

        capable = self.annotate(page, "mixed-runtime-capable", [tpl, js],
                                annotator=self.capable_runtime)
        self.assertIsNone(inline_json(capable, "__VPE_LEXICON_FULL__"))
        merged = inline_json(capable, "__VPE_LEXICON__")
        self.assertIsNotNone(merged)
        self.assertEqual(set(merged["files"]),
                         {"mixed-runtime-tpl.html", "mixed-runtime.js"})
        self.assertIn("id:known-popup", merged["lex"])
        self.assertEqual(len(merged["lex"]["cls:status-line"]), 2)

    def test_mixed_lexicon_does_not_create_false_unique(self):
        page = self.root / "mixed-all.html"
        tpl = self.root / "mixed-tpl.html"
        gen = self.root / "mixed-gen.py"
        js = self.root / "mixed-app.js"
        write_text(page, '<meta charset="utf-8">'
                        '<div data-src="mixed-app.js:1"></div>'
                        '<div id="runtime-root"></div>')
        write_text(tpl, "<script>window.__MSG_TPL__="
                        "'导出完成（共 3 条），来自模板内联脚本';</script>")
        write_text(gen, "msg2 = '结算完成（共 5 条），来自生成器'\n")
        write_text(js, "console.log('导出完成（共 3 条），请检查');\n"
                       "console.log('结算完成（共 5 条），请复核');\n")
        html = self.annotate(page, "mixed-all", [tpl, gen, js],
                             annotator=self.legacy_runtime)
        full = inline_json(html, "__VPE_LEXICON_FULL__")
        self.assertIsNotNone(full)
        self.assertEqual(set(full["files"]),
                         {"mixed-tpl.html", "mixed-gen.py", "mixed-app.js"})
        anchors = full["lex"]
        self.assertIn("str:导出完成（共 3 条），来自模板内联脚本", anchors)
        self.assertIn("str:导出完成（共 3 条），请检查", anchors)
        self.assertIn("str:结算完成（共 5 条），来自生成器", anchors)
        self.assertIn("str:结算完成（共 5 条），请复核", anchors)
        # 未声明能力的运行时只拿唯一 id：文本锚点不进安全表，避免把模板文案当运行时弹窗。
        safe = inline_json(html, "__VPE_LEXICON__")
        self.assertIsNone(safe)

        capable = self.annotate(page, "mixed-all-capable", [tpl, gen, js],
                                annotator=self.capable_runtime)
        self.assertIsNone(inline_json(capable, "__VPE_LEXICON_FULL__"))
        merged = inline_json(capable, "__VPE_LEXICON__")
        self.assertIsNotNone(merged)
        self.assertEqual(set(merged["files"]),
                         {"mixed-tpl.html", "mixed-gen.py", "mixed-app.js"})
        # 四处互不相同的文案各自唯一，跨来源合并后不产生多候选或假唯一。
        for anchor in anchors:
            self.assertEqual(len(merged["lex"][anchor]), 1, anchor)
        self.assertEqual(set(merged["lex"]), set(anchors))

    def test_runtime_without_capability_only_exposes_ids(self):
        self.assertTrue(make_annotator.runtime_supports_multi_candidates(
            "window.__VPE_CAPABILITIES__ = { multiCandidateAmbiguous: true };"))
        page = self.root / "capability.html"
        tpl = self.root / "capability-tpl.html"
        write_text(page, '<meta charset="utf-8">'
                        '<div id="runtime-root"></div>'
                        '<div id="known-id">已知</div>'
                        '<div class="badge-a">徽标</div>')
        write_text(tpl, '<span id="known-id" class="badge-a">徽标</span>\n'
                        '<span class="status-line">状态</span>\n')
        old = self.annotate(page, "capability-old", [tpl],
                            annotator=self.legacy_runtime)
        safe = inline_json(old, "__VPE_LEXICON__")
        self.assertIsNotNone(safe)
        self.assertIn("id:known-id", safe["lex"])
        self.assertFalse(any(k.startswith(("cls:", "str:")) for k in safe["lex"]))
        full = inline_json(old, "__VPE_LEXICON_FULL__")
        self.assertIn("cls:badge-a", full["lex"])

        runtime = self.root / "new-runtime.js"
        write_text(runtime, NEW_RUNTIME)
        new = self.annotate(page, "capability-new", [tpl], annotator=runtime)
        new_lex = inline_json(new, "__VPE_LEXICON__")
        new_full = inline_json(new, "__VPE_LEXICON_FULL__")
        self.assertIsNone(new_full)
        self.assertIn("cls:badge-a", new_lex["lex"])

        commented = self.root / "commented-runtime.js"
        write_text(commented, "// multiCandidateAmbiguous: true\n"
                              "window.__VPE_CAPABILITIES__ = { fullLexicon: true };\n")
        old_again = self.annotate(page, "capability-commented", [tpl],
                                  annotator=commented)
        self.assertIsNotNone(inline_json(old_again, "__VPE_LEXICON_FULL__"))

    def test_class_strategy_requires_class_attr(self):
        page = self.root / "class-attr.html"
        write_text(page, '<div id="class-attr" class="alpha beta"></div>')
        idx = self.index_for(page, [self.class_src], "class-attr")
        e = next(e for e in idx["elements"] if e.get("id") == "class-attr")
        hits = [(s["file"], s["line"]) for s in e["src"]
                if s.get("file") and s.get("line")]
        self.assertEqual(hits, [("misc.py", 2)])

    def test_class_candidates_order_independent(self):
        page = self.root / "class-order.html"
        a = self.root / "class-order-a.py"
        b = self.root / "class-order-b.py"
        write_text(page, '<div id="class-order" class="status-line"></div>')
        write_text(a, '<div class="status-line">A</div>')
        write_text(b, '<div class="status-line">B</div>')
        first = self.index_for(page, [a, b], "class-order-ab")
        second = self.index_for(page, [b, a], "class-order-ba")
        one = next(e for e in first["elements"] if e.get("id") == "class-order")
        two = next(e for e in second["elements"] if e.get("id") == "class-order")
        self.assertEqual({(s["file"], s["line"]) for s in one["src"]},
                         {("class-order-a.py", 1), ("class-order-b.py", 1)})
        self.assertEqual({(s["file"], s["line"]) for s in one["src"]},
                         {(s["file"], s["line"]) for s in two["src"]})
        html = self.annotate(page, "class-order", [a, b])
        entry = inline_json(html, "__VPE_INDEX__")["#class-order"]
        self.assertIsNone(entry["coord"], entry)
        self.assertEqual(entry["confidence"], "ambiguous", entry)
        self.assertEqual(len(entry["candidates"]), 2, entry)

    def test_duplicate_id_path_not_promoted(self):
        page = self.root / "dup-id.html"
        src = self.root / "dup-id-src.html"
        write_text(page, '<meta charset="utf-8">'
                        '<div id="slot">第一槽位</div>\n'
                        '<div id="slot">第二槽位</div>')
        write_text(src, '<p>第一槽位</p>\n<p>第二槽位</p>')
        idx = self.index_for(page, [src], "dup-id")
        slots = [e for e in idx["elements"] if e.get("id") == "slot"]
        self.assertEqual(len(slots), 2)
        self.assertEqual({e["path"] for e in slots}, {"#slot"})
        entry = inline_json(self.annotate(page, "dup-id", [src]),
                            "__VPE_INDEX__")["#slot"]
        self.assertIsNone(entry["coord"], entry)
        self.assertEqual(entry["confidence"], "ambiguous", entry)
        self.assertEqual({(c["file"], c["line"]) for c in entry["candidates"]},
                         {("dup-id-src.html", 1), ("dup-id-src.html", 2)})

    def test_duplicate_id_counts_unlocated_nodes(self):
        page = self.root / "dup-id-partial.html"
        src = self.root / "dup-id-partial-src.html"
        write_text(page, '<meta charset="utf-8">'
                        '<div id="slot">无来源槽位</div>\n'
                        '<div id="slot">有来源槽位</div>')
        write_text(src, '<p>有来源槽位</p>')
        idx = self.index_for(page, [src], "dup-id-partial")
        slots = [e for e in idx["elements"] if e.get("id") == "slot"]
        self.assertEqual([len(e["src"]) for e in slots], [0, 1])
        entry = inline_json(self.annotate(page, "dup-id-partial", [src]),
                            "__VPE_INDEX__")["#slot"]
        self.assertIsNone(entry["coord"], entry)
        self.assertEqual(entry["confidence"], "ambiguous", entry)
        self.assertEqual([(c["file"], c["line"]) for c in entry["candidates"]],
                         [("dup-id-partial-src.html", 1)])
        self.assertIn("2 个元素", entry["why"])
        self.assertIn("1 个没有定位条目", entry["why"])

    def test_default_sources_skips_generated_copies(self):
        scan = self.root / "scan"
        scan.mkdir()
        page = scan / "page.html"
        write_text(page, '<meta charset="utf-8">'
                        '<div id="hist-only">历史副本独有</div>'
                        '<div id="app-only">应用独有</div>')
        write_text(scan / "page.annotate.html",
                   '<html><script>window.__VPE_PAGE__={};</script>'
                   '<div id="hist-only">历史副本独有</div></html>')
        write_text(scan / "custom-output.html",
                   '<html><script>window.__VPE_PAGE__={};</script>'
                   '<div id="hist-only">历史副本独有</div></html>')
        (scan / "src").mkdir()
        write_text(scan / "src" / "app.js",
                   'const tpl = \'<div id="app-only">应用独有</div>\';\n')
        out = scan / "out.html"
        cmd = [sys.executable, str(SCRIPTS / "make_annotator.py"),
               str(page), str(out)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace")
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        index = inline_json(out.read_text(encoding="utf-8"), "__VPE_INDEX__")
        self.assertIsNotNone(index)
        self.assertIn("#app-only", index)
        hist = index.get("#hist-only")
        self.assertTrue(hist is None or hist["coord"] is None, hist)
        for entry in index.values():
            for c in entry.get("candidates") or []:
                self.assertNotIn("annotate", c["file"])
                self.assertNotIn("custom-output", c["file"])

    def test_implicit_tbody_matches_browser_dom(self):
        idx = self.index_for(self.page, self.sources, "dom")
        paths = [e["path"] for e in idx["elements"]
                 if e["tag"] in ("td", "th")]
        self.assertIn("#unique-tbl > tbody > tr > th", paths)
        self.assertNotIn("#unique-tbl > tr > th", paths)
        self.assertIn("#unique-tbl > tbody > tr > td", paths)

        exe = make_annotator.find_browser()
        if not exe:
            self.skipTest("本机无 Edge/Chrome，无法回查浏览器 DOM")
        annotated = self.annotate(self.page, "dom", self.sources)
        probe = ('<script>(function(){var out={paths:[],queries:{}};'
                 'for(var k in window.__VPE_INDEX__){'
                 'if(k.indexOf("unique-tbl")>=0||k.indexOf("explicit-tbl")>=0)'
                 'out.paths.push(k);}'
                 'out.paths.forEach(function(k){try{'
                 'out.queries[k]=document.querySelectorAll(k).length;'
                 '}catch(e){out.queries[k]=-1;}});'
                 'out.explicitTbody=document.querySelectorAll('
                 '"#explicit-tbl > tbody > tr > th").length;'
                 'out.explicitDirect=document.querySelectorAll('
                 '"#explicit-tbl > tr > th").length;'
                 'var d=document.createElement("div");d.id="VPE_DOMPROBE";'
                 'd.textContent=JSON.stringify(out);document.body.appendChild(d);'
                 '})();</script>')
        probe_path = self.root / "dom-probe.html"
        write_text(probe_path, annotated.replace("</body>", probe + "</body>", 1))
        with tempfile.TemporaryDirectory(prefix="vpe-dom-") as profile:
            cmd = [exe, "--headless=new", "--disable-gpu", "--no-sandbox",
                   "--user-data-dir=" + profile, "--virtual-time-budget=3000",
                   "--dump-dom", probe_path.as_uri()]
            proc = subprocess.run(cmd, capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=120)
        self.assertEqual(proc.returncode, 0, proc.stderr[-800:])
        m = re.search(r'<div id="VPE_DOMPROBE">(.*?)</div>', proc.stdout, re.S)
        self.assertIsNotNone(m, proc.stdout[-800:])
        result = json.loads(html_lib.unescape(m.group(1)))
        self.assertIn("#unique-tbl > tbody > tr > th", result["paths"])
        self.assertEqual(result["queries"]["#unique-tbl > tbody > tr > th"], 1)
        self.assertEqual(result["queries"].get("#unique-tbl > tr > th", 0), 0)
        self.assertEqual(result["explicitTbody"], 1)
        self.assertEqual(result["explicitDirect"], 0)

    def test_truth_counts(self):
        idx = self.run_index()
        by_id = {e["id"]: e for e in idx["elements"] if e.get("id")}
        truth = {"only-a": ("tpl_a/tpl.html", 4), "only-b": ("tpl_b/tpl.html", 4)}
        correct = wrong = refused = 0
        for eid, (file, line) in truth.items():
            src = by_id[eid]["src"]
            cand = next((s for s in src if s.get("file") and s.get("line")), None)
            if not cand:
                refused += 1
            elif (cand["file"], cand["line"]) == (file, line):
                correct += 1
            else:
                wrong += 1
        ambiguous = sum(1 for e in idx["elements"]
                        if len({(s["file"], s["line"]) for s in e["src"]
                                if s.get("file") and s.get("line")}) > 1)
        print("来源文件 %d 个；元素 %d 个；真值（同名模板身份）%d 项："
              "正确 %d、错指 %d、拒答 %d；多候选元素 %d 个"
              % (len(idx["sources"]), len(idx["elements"]), len(truth),
                 correct, wrong, refused, ambiguous))
        self.assertEqual((correct, wrong, refused), (2, 0, 0))

    def test_verify_probe_still_passes(self):
        out = self.root / "page.verify.html"
        cmd = [sys.executable, str(SCRIPTS / "make_annotator.py"),
               str(self.page), str(out), "--verify"]
        for s in self.sources:
            cmd += ["--source", str(s)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=240,
                              env=dict(os.environ, PYTHONIOENCODING="utf-8"))
        log = proc.stdout + proc.stderr
        if "未找到 Edge/Chrome" in log and "已跳过" in log:
            self.skipTest("本机无 Edge/Chrome，无法执行 --verify 探针")
        self.assertEqual(proc.returncode, 0, log[-1200:])
        self.assertNotIn("✗", log)
        self.assertIn("✓ 进入/退出批注模式", log)


if __name__ == "__main__":
    unittest.main()
