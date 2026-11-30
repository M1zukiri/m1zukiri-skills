---
name: visual-page-editor
description: 让用户在任意 HTML 页面上点选元素、添加批注与修改意见，并把每条批注精确对应回源码位置（文件 + 行号），供 agent 直接改源码。用于「页面上的某处要改，但说不清是哪个元素、改哪一行」的场景——尤其是页面由脚本或模板生成、手改 HTML 会被下次重新生成覆盖时。逐元素识别生成器注入、静态索引与运行时反查；混合页面里未标注的弹窗也能给候选，同名模板的重复文案并列候选并标 ambiguous，不按第一条武断指行；按页面哈希区分版本，旧版批注归档保留。对含 canvas 的页面移植像素以保证批注时图形非空白。触发词：批注页面、选中元素提意见、页面改哪里、元素对应源码、可视化页面的修改意见、annotate page、页面标注。
---

# visual-page-editor（页面元素的指认与批注）

用户看到页面上的问题，但说不清是哪个元素、该改哪一行。本 skill 把「指认」变成可点选的操作，并把元素对应回生成它的源码位置。

## 何时使用

用：

- 用户对某个 HTML 页面提出修改意见，但位置只能靠形容词描述（「那个表头」「右上角那块」「这张图的说明」）
- 页面由生成器或模板产出，直接改 HTML 会在下次重新生成时被覆盖
- 需要把「界面上的元素」与「源码里的行」建立可核对、可复核的对应关系

不用：

- 截图加箭头就够说清的（直接截图更快）
- 页面没有可改的源码（例如抓取存档的网页）——批注不出坐标，没有意义

## 工作流

### 1. 生成批注副本

```bash
python scripts/make_annotator.py <页面.html> [输出.html] [--source <源码文件>]...
```

副本是**单文件、零外部依赖**，可直接用 `file://` 打开。原页面**不做任何修改**（脚本只读它）。脚本会打印页面特征与坐标来源：

```
副本已生成: q1.annotate.html (0.78 MB)
  页面特征: canvas 16 · svg 4 · details 0 · 控件 2 · script 1 · 元素约 605
  [提示] 含 16 个 canvas：像素在进入批注时移植；图形若依赖参数，请先在原生模式调好参数再进入
  [提示] 含 2 个交互控件：快照内控件不可交互（值保留、拖动无效），请在进入批注前把参数调到位
  页面指纹: sha256 dc5ad5e9fdcf…  (746383 bytes)
  坐标来源: 离线反查 562 个元素（源文件 5 个）
  生成器指纹: 页面未声明（非 generate_page.py 产物，或页面版本过旧）
```

### 2. 用户在副本上批注

用户在浏览器里打开副本，点选元素、写意见、导出 JSON。

| 操作 | 效果 |
|---|---|
| `Alt+A` 或左下角悬浮按钮 | 进入 / 退出批注模式 |
| 单击元素 | 一次点击即选中最内层语义元素并加入待批注，焦点进入意见框；候选列表同时展开 |
| 点候选行正文 | 换当前目标（replace），不追加 |
| 点候选行首 `○` / `✓` | 多选加 / 减，不换当前目标 |
| 候选列表标题栏 `↑ 父级` / `↓ 子级` | 在当前选择与父 / 子元素间换目标；点中 `svg` / `path` 或图标里的文字时用它换到按钮 |
| `Shift` + 单击 / 拖拽 | 区域批注 |
| `Ctrl` + 单击 | 位置批注 |
| 拖浮层标题栏（工具栏最左侧是 `⠿`） | 移动工具栏、待批注面板、候选列表、批注列表 |
| 「让路」按钮，或按 `` ` `` | 所有浮层变淡并放行鼠标，点击穿透到页面；右下角「恢复浮层」或再按 `` ` `` 还原 |
| 点大头钉 | 收起图钉、区域框与候选列表；在别处点选会直接开始新的选择，不需要先解除固定 |
| 「旧版批注 (N)」 | 只读查看 / 单独导出已归档的旧版本批注（仅换版后出现，导出文件名 `annotations-archive.json`） |
| `Esc` | 先关闭列表，再退出模式 |
| 「导出」 | 下载 `annotations.json` |

一次点击已经完成「选中 + 加入待批注」，不需要先点候选行再提交。默认目标依次取：最内层带 `id` / `class` 的元素、最内层纯文本块、位置项；被点中的只是纯容器时，再从候选列表里选。候选列表用于改选：点行正文换目标，点行首方框多选。嵌套图标会先落最内层 `svg` / `path`，用 `↑ 父级` 换到承载点击行为的按钮，或用 `↓ 子级` 回去。

列表、图钉、高亮框都会跟随滚动。

浮层会压住页面元素，被压住的位置点不到——**先拖动挪开，或按「让路」让它整体穿过去**。

### 3. agent 按坐标改源码

读批注 JSON，对每条批注的 `targets[].src.coord` 定位源码，改完后重新生成页面并校验。

**先做版本对账**：批注里的 `page.sha256` + `bytes` 标识批注所依据的页面版本。同一路径、同一版本时，打开副本会自动恢复上次批注；版本不一致时，旧记录移到归档（`vpe::archived::<pathname>`，按路径保存，最多 12 条），当前版本不加载、也不随新版导出，工具栏出现「旧版批注 (N)」，并提示 `检测到 N 条旧版批注：已归档，不随本版导出`。归档可单独导出（文件名 `annotations-archive.json`，schema `page-annotations/archive/v1`，每条归档记录含 `storedPage` 与 `currentPage`）。导出的 `page` 字段带 `versionStatus`（`match` / `unverified` / `mismatch`）与 `archivedCount`。

**不要直接把旧版批注套到新页面**：先确认旧意见是否仍然成立，再在新版本上重新指认。手工页或缺少 `PAGE_META` 时没有哈希，`versionStatus` 为 `unverified`，仍会恢复但提示未核验。

**读 `confidence` 决定信到什么程度**：

| confidence | 含义 | 怎么用 |
|---|---|---|
| `high` | 强证据唯一命中（id、唯一文本等） | 可直接照着改 |
| `medium` | 动态 id 前缀、多处文本之一、class 等中等证据 | 先核对 `lineText` 与 `candidates` 再改 |
| `low` | class 名弱命中 | 只当线索，回源码确认 |
| `inherited` | 自身无锚点，继承最近祖先的 `high` / `medium` | 函数级，不精确到行 |
| `region` | 自身无锚点，只确定到区域（如某个弹窗的渲染函数） | 去该文件里找具体位置 |
| `ambiguous` | 多候选且区域投票未收敛 | 看 `candidates` 列出的全部候选行，逐条核对，不要取第一条 |
| `conflict` | 自身唯一命中与区域归属矛盾，疑为通用命名误命中 | **不要直接用**，按区域归属重新找 |
| `unknown` | 表格数据等无坐标 | 改模板不生效，回到数据源 |

`kind: "data"` 表示值来自数据源，是元素类型，不是 confidence。`candidates` 列出并列候选（静态索引最多 4 条，运行时反查按实际命中）；`file` 是相对所有 `--source` 公共父目录的 POSIX 路径，同名文件靠目录前缀区分；`lineText` 是该行原文（长行截断到 200 字符）。

界面上的来源徽标与字段对应：绿色坐标 = 精确行；`候选 N` = `ambiguous` / `conflict`；`区域归属` = `region`；`继承行` = `inherited`；`弱证据` = 其他低置信；`无精确行` = 有来源但没有 `coord`；`无坐标` = `src` 为 `null`。悬停徽标可看 `origin` / `confidence` / `coord` / `lineText` / `why` 与候选文件行。徽标只是提示，最终以导出 JSON 为准。

`src` 为 `null` 时，按 `cls` → `cssPath` → `text` 的顺序在源码里 grep：`cls` 通常就是源码里的 class 名，`cssPath` 用来在运行时 DOM 里定位父子关系，`text` 全文用来命中 JS 模板字符串。

同时读 `rect` 与 `section`：`rect.w` 能把「太宽了」这类模糊意见变成可核对的数字（如 674 = 720px 容器减内边距），`section` 能显示几条批注其实同属一个区域、可以合并处理。

批注里的目标：`annotation.kind` 为 `elements` / `point` / `region`；`targets[]` 每项带 `type`（`element` / `point` / `region`）与 `role`（`anchor` / `member`）。多选时主目标为 `anchor`，其余为 `member`，`kind` 为 `elements`；`point` / `region` 是单目标。旧批注只有 `kind`、没有 `type` 时按 `kind` 读，不要自行补造。

## 坐标体系

每个元素携带一个 `data-src` 字符串，粒度到具体子元素：

| 形式 | 含义 | 稳定性 |
|---|---|---|
| `scripts/x.py:84` | 项目源码的第 84 行 | 稳定 |
| `results/x.json#metrics.ber` | 结果数据里的字段 | 稳定 |
| `README.md#假设与局限` | 文档章节 | 稳定 |
| `gen:STAGE_META.matched_filter` | 生成器内的语义锚点 | 可 grep，不随行号漂移 |

`gen:` 前缀表示来源在**生成器**里而非项目源码里。生成器行号故意不写：改一次生成器所有行号就全废，而页面和基于页面的批注不会。锚点可以 grep，行号不能。

**粒度示例**：同一个方块，点方块本身得到 `scripts/x.py:51`（改行为），点方块里的中文标签得到 `gen:STAGE_META.<func>`（改文案）。

批注 JSON 里 `src` 的结构：

```json
{
  "coord": "templates/panel.html:173",
  "origin": "index",            // "data-src" = 生成器注入；"index" = 静态索引；"lexicon" = 运行时反查
  "own": true,                  // 该元素自身带标注（false = 继承自最近祖先）
  "confidence": "high",         // data-src 直读为 high
  "why": "文本唯一命中",
  "kind": "element",
  "lineText": "<h2>系统模型与仿真链路<span class=\"tag\">题面条件</span></h2>",
  "candidates": [
    {
      "file": "templates/panel.html",
      "line": 173,
      "lineText": "<h2>系统模型与仿真链路<span class=\"tag\">题面条件</span></h2>",
      "kind": "element",
      "confidence": "high",
      "why": "文本唯一命中"
    }
  ]
}
```

`origin: "data-src"` 时 `from` 是携带 `data-src` 的祖先标签名，`hop` 是向上找了几层（0 为自身）；其他来源 `from` 通常为 `null`、`hop` 为 0。`lineText` 是坐标那一行的原文，**先看它再决定怎么改**——它能立刻暴露坐标是否指对了地方。

歧义时不输出精确行，`coord` 为 `null`、`candidates` 列全部候选：

```json
{
  "coord": null,
  "origin": "lexicon",
  "own": true,
  "confidence": "ambiguous",
  "why": "同名模板重复文案，区域投票未收敛",
  "region": "templates/panel.html",
  "candidates": [
    { "file": "templates/a/panel.html", "line": 42, "lineText": "…", "kind": "element", "confidence": "high", "why": "文本唯一命中" },
    { "file": "templates/b/panel.html", "line": 42, "lineText": "…", "kind": "element", "confidence": "high", "why": "文本唯一命中" }
  ]
}
```

## 坐标来源自动分流

脚本逐元素判断来源，**不需要用户或 agent 预先分类**：

| 元素情况 | 来源 | 说明 |
|---|---|---|
| 自身或祖先带 `data-src` | `origin: "data-src"` | 直接读，`hop` 记录向上几层 |
| 无 `data-src`，静态 HTML 里已有 | `origin: "index"` | 生成时一次算好，点选即得 |
| 无 `data-src`，JS 运行时创建 | `origin: "lexicon"` | 点选时按字面量反查，覆盖弹窗、条件渲染、列表 |

「页面里有 `data-src`」不等于「整页都能读注入坐标」：混合页面照样补建静态索引和词典，未标注的运行时节点按 index → lexicon 顺序查。

点选时先查静态索引（生成时一次算好，点选即得），没命中才走运行时反查。

离线反查的默认源码集合是**页面同目录 + `src/` 子目录**下的 `.py`/`.js`/`.mjs`/`.ts`/`.html`。单文件可视化页通常是「组装脚本 + 模板 + 前端逻辑」三者拼成，只喂组装脚本会漏掉绝大部分字面量；把模板与前端逻辑一起喂进去，运行时文本才有来源可查。

**若反查结果不理想，先检查源码集合是否齐全**，用 `--source` 显式指定。**HTML 模板也要喂进去**——`id="btnOpenFile"` 这类锚点写在 HTML 里，只给 `src/*.js` 是查不到的。

## 运行时反查（覆盖 JS 生成的 DOM）

静态索引只能覆盖**静态 HTML 里已经存在**的元素。JS 运行时创建的弹窗、列表在索引里没有条目，而用户最想改的往往正是这些区域。

解法不是"预先遍历页面状态"（那要猜点哪些按钮、还要准备素材），而是**把反查推迟到点选那一刻**：生成时只把源码压成「字面量 → 候选位置」的倒排表，运行时 DOM 就是真身，不存在索引与状态失配，也就不需要进入状态。

四层锚点，命中即止：

| 层 | 依据 | 说明 |
|---|---|---|
| ① i18n key | 可见文本 → 文案字典反查 key → `T('key')` | 唯一性最高。需要页面暴露字典（`MC.i18n.dictOf` / `window.i18n` / `__I18N__`），探不到就跳过这层，不报错 |
| ② 文本字面量 | 元素文本是某个源码字面量的子串 | 硬编码中文靠这层 |
| ③ id | `id="…"` / `.id = '…'` | |
| ④ class | 取**候选最少**的那个 class | 合并所有 class 会让 `modal modal-wide` 退化成 `modal` 的 15 个候选 |

**有唯一解才给精确行。** 锚点命中多处时不猜：

- **区域投票**：以元素最近的有 id 的祖先把页面切块，块内每个元素各自主张来源文件（唯一命中 3 票、多候选 1 票），得票最多者为该区域的归属。
- **自身主张与区域归属矛盾 → 不采信**，标 `conflict`。通用命名（`modal-overlay` 在 9 个文件里都有）单看自身会产生看似合理实则错误的坐标，比没有坐标更危险。
- **多候选在区域内仍不唯一 → `ambiguous`**，把全部候选行列出。
- **自身无锚点（`thead`/`tr`/`td`）→ `region`**：给出区域归属文件，不给具体行。

**同名模板的重复文案不硬猜。** 两个模板里都有「确定」时，候选会带各自的相对路径（`templates/a/panel.html`、`templates/b/panel.html`）。区域投票不收敛就返回 `coord: null`、`confidence: "ambiguous"`，`candidates` 列全部候选，不输出精确行；若区域上下文能把范围收敛到一个文件，才给唯一行，并在 `why` 里说明「有 N 个候选，区域投票收敛到 X」。

**歧义不是失败，是拒答。** agent 不要把 `candidates[0]` 当答案：先看 `file` 与 `lineText` 区分模块，仍不能确定就问用户「改的是哪个页面区域 / 哪个组件」，或按 `region` 先找公共模板。

反查结果按三档统计，不承诺跨页面准确率：唯一候选且与真值一致算**正确**；只给 `region`、`ambiguous` 或无坐标算**拒答**；给出具体行但与真值不符算**错指**。每轮在带文件 / 行号真值的样例上分别统计这三项，样例与统计见 `evals/test_sources.py`。

## 让生成器产出坐标（可选，推荐）

页面由自己的生成器产出时，让生成器在渲染每个元素时写出 `data-src`，比离线反查更准（生成器本来就知道每段 HTML 的来源）。

约定只有一条：**元素上写 `data-src`**。子元素不写也可以，标注会向上继承到最近带 `data-src` 的祖先。

```python
def _src(coord: str) -> str:
    return f' data-src="{_html_escape(coord)}"' if coord else ""

# 项目源码位置用 文件:行号（稳定，不随生成器改动漂移）
f'<div class="stage"{_src(f"scripts/{file}:{line}")}>'
# 生成器自己的文案用语义锚点（可 grep，不写行号）
f'<span{_src(f"gen:STAGE_META.{func}")}>{label}</span>'
```

参考实现见另一些项目的 `generate_page.py`（被处理的页面自带的生成器），它覆盖了一份完整的注入点清单。

## 已知边界

- **运行时生成的 DOM 走另一条路径**：静态索引覆盖不到 JS 运行时创建的元素（弹窗、卡片、条件渲染列表），这类元素由**运行时反查**兜住（见上文），不需要预先遍历页面状态。反查仍可能给不出具体行：结构节点（`thead`/`tr`/`td`）只能给到区域归属，通用命名会标 `ambiguous`。
- **快照内交互控件失效**：`cloneNode` 不复制事件监听，所以 `<input>`/`<select>`/`<button>` 在批注模式下拖动无反应（值仍在）。**需要调参数时，先用原生模式调好，再进入批注模式**。脚本与进入提示都会报出失效控件数。
- **`disabled` 控件会被解除**：浏览器在命中测试阶段就丢弃 `disabled` 元素，连 `mousedown` 都不派发，表现为「点不动」而不是「点了没反应」。副本在进入时于**克隆体**上解除 `disabled`，原页面不受影响、退出后恢复，并在提示里报出解除数量。
- **canvas 像素需要移植**：克隆不复制 canvas 像素。脚本用 `drawImage` 逐个移植，进入时会报出移植数量。
- **结构性节点没有坐标**：`<head>`/`<style>`/`<title>`/`<meta>` 等节点与空态兜底元素不可批注，或无需溯源。
- **离线反查的「祖先继承」只回答「改哪个函数」**：表格单元格与动态模板片段自身没有字面量，只能继承容器位置，不精确到行。
- **`<td>`/`<th>` 带 `kind: "data"` 提示**：值来自数据源，改模板不生效。
- **候选文件是相对路径，基准不是项目根**：`candidates[].file` 相对本次所有 `--source` 的公共父目录（POSIX），跨目录时保留 `src/modal.js`、`tpl/a.html` 这样的前缀。`--source` 应放在同一盘、同一父目录下；跨盘符时公共父目录会退化，文件名可能失去区分度。
- **同名模板重复文案默认是歧义**：两个模板都有同一句文案时，返回 `ambiguous` 与多个相对路径候选，不给精确行。先按 `file` / `lineText` 区分，仍不能确定就问用户，不要按候选顺序改。
- **版本变化不销毁旧批注**：源页面重新生成后副本仍是旧的。对账靠 `page.sha256` + `bytes`；换版时旧记录归档、不随新版导出，归档可单独导出（见工作流第 3 步）。
- **旧读取器仍可用**：只读 `coord` / `confidence` / `why` / `kind` / `lineText` 的旧代码不会把歧义条目当精确行（歧义时 `coord` 为 `null`），`candidates` 被忽略也不影响导出。
- **自动化验证时不要调 `exportJSON()` / `exportArchived()`**：它们内部 `a.click()` 触发文件下载，无头浏览器会挂起等待。用 `window.__VPE__.exportText()` 取当前版本 JSON 文本，`window.__VPE__.archived()` 取归档数组，或直接读 `window.__VPE__.state.annotations`；`select(item)` / `focus()` 可复现点选与聚焦。

## 自检

```bash
python scripts/make_annotator.py <页面.html> <输出.html> --verify
```

`--verify` 注入探针、驱动无头浏览器跑一遍、直接打印逐项结论：

```
  [自检] 运行版本 0.1.0-p11
    ✓ 进入/退出批注模式      ✓ 图钉与点击对齐
    ✓ 快照建立与还原          ✓ 点选能展开候选
    ✓ canvas 像素移植         ✓ 连续点选不被吞
    ✓ disabled 控件可点       ✓ disabled 只改副本
    ✓ 让路能穿透              ✓ 让路可还原
```

覆盖快照建立/还原、canvas 移植前后 `toDataURL()` 是否一致、UI 挂载、图钉对齐、滚动跟随、点选与提交链路、`disabled` 隔离、让路穿透，以及 JS 异常。

页面没有 canvas 时 `canvas 像素移植` 会是 `✗`（没有可移植对象）；页面不足一屏时，`其余为 false 的项` 里的滚动项也会为 `false`。这两类都不是运行时回归失败。

## 场景回归

`evals/evals.json` 覆盖六类场景：混合页面（注入 + 未标注弹窗）、同名模板歧义、单击快速指认（含 `svg` / `path` 换目标）、版本归档、多目标 / 区域 / 位置、`conflict` 通用命名。

- `evals/test_sources.py`：带文件 / 行号真值的来源定位用例，按正确 / 拒答 / 错指统计。
- `evals/test_browser.py`：真实浏览器回归（Playwright + 系统 Edge），覆盖单击、多选、层级、版本归档与持久化。

改坐标逻辑或操作流程后，对应回归都要过。

## 临时文件

**无头浏览器的 profile 目录是一次性垃圾，不是可复用缓存。** 每个 `--user-data-dir` 会展开约 300–900 MB，且会话之间互不复用。

- 用 `--verify`：profile 由脚本在 `TemporaryDirectory` 里创建并删除。**不要自己拼 `--user-data-dir`** —— 每拼一次就在系统临时目录里留下一个几百 MB 的目录。
- 确需自己驱动浏览器时，profile 必须指向临时目录，并在同一个 `finally` 里删除。
- 项目目录里只应留下副本 HTML 与导出的 `annotations.json` / `annotations-archive.json`。浏览器 profile 出现在项目目录里，说明清理漏了。
