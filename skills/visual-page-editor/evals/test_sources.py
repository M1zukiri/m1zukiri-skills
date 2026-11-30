# 用途：守住「元素 → 源码位置」的边界——相对路径标识、歧义不当精确行、
# 混合页仍可反查运行时弹窗、表格单元格标为数据驱动、自检探针不退化。
#
# 运行（在 skills/visual-page-editor 目录下）：
#   python -m unittest discover -s evals -p test_sources.py
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

VPE = Path(__file__).resolve().parents[1]
SCRIPTS = VPE / "scripts"

TPL_A = """<div class="card">
<p class="dup">甲重复文案</p>
<p class="dup2">乙重复文案</p>
<h1 id="only-a">甲模板独有段落</h1>
<table id="unique-tbl"><tr><th>唯一表头</th><td>0.43</td></tr></table>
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
        cls.page = cls.proj / "page.html"
        cls.mixed = cls.proj / "mixed.html"
        write_text(cls.tpl_a, TPL_A)
        write_text(cls.tpl_b, TPL_B)
        write_text(cls.app_js, APP_JS)
        write_text(cls.page, PAGE)
        write_text(cls.mixed, MIXED)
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

    def annotate(self, src, tag, sources):
        out = self.root / ("%s.annotate.html" % tag)
        cmd = [sys.executable, str(SCRIPTS / "make_annotator.py"),
               str(src), str(out)]
        for s in sources:
            cmd += ["--source", str(s)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace")
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)
        return out.read_text(encoding="utf-8")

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
        html = self.annotate(self.mixed, "mixed", [self.app_js])
        lex = inline_json(html, "__VPE_LEXICON__")
        self.assertIsNotNone(lex)
        self.assertEqual(lex["files"], ["app.js"])
        self.assertIn("id:popup", lex["lex"])
        self.assertEqual(lex["lex"]["id:popup"], [[0, 4]])

    def test_table_cells_marked_data(self):
        idx = self.run_index()
        cells = [e for e in idx["elements"] if e["tag"] in ("td", "th")]
        self.assertGreaterEqual(len(cells), 2)
        for e in cells:
            self.assertTrue(any(s.get("kind") == "data" for s in e["src"]), e)
            self.assertTrue(any("数据源" in (s.get("why") or "") for s in e["src"]), e)
        divs = [e for e in idx["elements"] if e["tag"] == "div"]
        self.assertFalse(any(s.get("kind") == "data"
                             for e in divs for s in e["src"]))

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
        print("来源文件 %d 个；元素 %d 个；真值 %d 项：正确 %d、错指 %d、拒答 %d；"
              "多候选元素 %d 个" % (len(idx["sources"]), len(idx["elements"]),
                                  len(truth), correct, wrong, refused, ambiguous))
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
