/* 创建时间: 2026-10-11 20:15:44
 * visual-page-editor · 批注运行时（阶段 1 原型 v2）
 *
 * v2 相对 v1 的改动（依据实测反馈）：
 *   - 引入「大头钉」作为选择会话的可视锚点与开关：单击/拖拽后在该处立钉并展开列表，
 *     再点钉子即收起列表并结束该次选择。列表因此不再只能靠 Esc 关闭、不会长期遮盖页面。
 *   - 列表首项提供「📍 这个位置」/「▭ 这块区域」，使框选既能表达「对区域本身批注」，
 *     也能表达「选区域内的元素」。
 *   - 左下角待批注面板支持折叠。
 *
 * v1 相对 v0 的改动：
 *   - 「选择」与「写批注」解耦，批注面板常驻左下角，撤销浮动编辑器状态机。
 *   - 分层判据由「有无尺寸」改为「是否携带语义信息」。
 *   - 元素类型中文化；定点批注手势改为 Ctrl+单击。
 *
 * 设计约束：
 *   - 不改动宿主页面 DOM（除自身挂载点），非激活状态零交互监听
 *   - 所有 UI 置于 Shadow DOM，避免与宿主页面样式互相污染
 *   - 进入批注模式时建立 DOM 快照，批注作用于快照，退出即时还原
 *   - canvas 像素不被 cloneNode 复制，需显式移植
 */
(function () {
  'use strict';

  if (window.__VPE_LOADED__) { return; }
  window.__VPE_LOADED__ = true;

  var HOTKEY = { alt: true, key: 'a' };
  var STORAGE_KEY = 'vpe::' + location.pathname;
  var ARCHIVE_KEY = 'vpe::archived::' + location.pathname;
  var ARCHIVE_CORRUPT_RAW = null;

  // 副本生成器（make_annotator.py）注入的页面指纹：源页面 sha256 + 生成器指纹。
  // 副本是独立文件，浏览器无法回溯原始文件，故由生成副本的一侧提供。
  var PAGE_META = (typeof window.__VPE_PAGE__ === 'object' && window.__VPE_PAGE__)
    ? window.__VPE_PAGE__ : null;

  // 页面没有生成器注入的 data-src 时，副本生成器会离线反查元素来源并按
  // CSS 路径喂进来（键与 elementPath() 逐字一致）。
  var INDEX = (typeof window.__VPE_INDEX__ === 'object' && window.__VPE_INDEX__)
    ? window.__VPE_INDEX__ : null;

  function pageFingerprint() {
    var p = { path: location.pathname, title: document.title };
    if (PAGE_META) {
      p.sha256 = PAGE_META.sha256 || null;
      p.bytes = PAGE_META.bytes || null;
      p.sourcePath = PAGE_META.path || null;
      p.annotatedAt = PAGE_META.annotatedAt || null;
      if (PAGE_META['generator-sha256']) {
        p.generator = {
          file: PAGE_META.generator || null,
          sha256: PAGE_META['generator-sha256'],
          bytes: Number(PAGE_META['generator-bytes']) || null
        };
      }
    }
    return p;
  }
  var MAX_SHOWN = 3;
  var MAX_REGION_ITEMS = 40;

  // ---------------------------------------------------------------- 类型标签

  var TAG_LABEL = {
    div: '容器', span: '文本片段', p: '段落', a: '链接', br: '换行', hr: '分隔线',
    h1: '标题', h2: '标题', h3: '标题', h4: '标题', h5: '标题', h6: '标题',
    ul: '列表', ol: '列表', li: '列表项', dl: '定义列表', dt: '术语', dd: '说明',
    table: '表格', thead: '表头', tbody: '表体', tfoot: '表尾',
    tr: '表格行', td: '单元格', th: '表头格', caption: '表标题',
    section: '章节', article: '文章', nav: '导航', aside: '侧栏',
    header: '页眉', footer: '页脚', main: '主体',
    figure: '图表', figcaption: '图注', img: '图片',
    canvas: '画布', svg: '矢量图', g: '图形组', text: '图内文本',
    rect: '矩形', circle: '圆', path: '路径', line: '线段', tspan: '图内文本',
    details: '折叠区', summary: '折叠标题',
    code: '代码', pre: '代码块', kbd: '按键',
    button: '按钮', input: '输入控件', select: '下拉框', option: '选项', label: '标签',
    textarea: '文本域',
    strong: '强调', em: '强调', b: '强调', i: '斜体', u: '下划线',
    small: '小字', sub: '下标', sup: '上标', mark: '标记',
    blockquote: '引用', time: '时间', abbr: '缩写', cite: '出处'
  };

  var STRUCTURAL = {
    html: 1, body: 1, head: 1, main: 1, section: 1, article: 1,
    nav: 1, header: 1, footer: 1, aside: 1, style: 1, script: 1,
    link: 1, meta: 1, template: 1, noscript: 1, form: 1, fieldset: 1
  };

  function tagLabel(tag) { return TAG_LABEL[tag] || tag; }

  // ---------------------------------------------------------------- 状态

  var state = {
    active: false,
    origBody: null,
    snapBody: null,
    scroll: { x: 0, y: 0 },
    annotations: [],
    selected: [],
    listItems: [],
    listIndex: 0,
    renderList: null,
    pin: null,
    region: null,
    listAnchor: null,
    listDragged: false,
    drag: null,
    placeMode: null,
    skipClick: false,
    panelCollapsed: false,
    ghost: false,
    seq: 1,
    archived: [],
    versionStatus: 'match',
    archiveBlocked: false,
    blockedNotified: false,
    storageState: 'saved',
    saveError: null,
    saveNotified: false,
    lastExportAt: null,
    lastArchiveExportAt: null
  };

  // ---------------------------------------------------------------- 工具

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text != null) { n.textContent = text; }
    return n;
  }

  // 浮层拖动。面板会压住待批注的元素，能挪开是基本要求：此前只有候选列表可拖，
  // 工具栏与两个面板钉死在边缘，目标元素一旦落在它们下面就没法指认。
  // 定位一律改为 left/top，避免与原来的 right/bottom/translateX 混用。
  function makeDraggable(node, handle, onStart) {
    if (!node || !handle) { return; }
    handle.style.cursor = 'move';
    if (!handle.title) { handle.title = '按住拖动可移动'; }
    handle.addEventListener('mousedown', function (e) {
      if (e.button !== 0) { return; }
      var t = e.target;
      if (t !== handle && t.closest && t.closest('button,select,textarea,input,.btn,.x')) { return; }
      e.stopPropagation(); e.preventDefault();
      var r = node.getBoundingClientRect();
      var sx = e.clientX, sy = e.clientY;
      node.style.transform = 'none';
      node.style.right = 'auto';
      node.style.bottom = 'auto';
      node.style.left = Math.round(r.left) + 'px';
      node.style.top = Math.round(r.top) + 'px';
      if (onStart) { onStart(); }
      function mv(ev) {
        node.style.left = Math.round(r.left + ev.clientX - sx) + 'px';
        node.style.top = Math.round(r.top + ev.clientY - sy) + 'px';
        ev.preventDefault();
      }
      function up() {
        document.removeEventListener('mousemove', mv, true);
        document.removeEventListener('mouseup', up, true);
      }
      document.addEventListener('mousemove', mv, true);
      document.addEventListener('mouseup', up, true);
    });
  }

  function normText(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  function isOurNode(node) {
    var p = node, guard = 0;
    while (p && guard++ < 200) {
      if (p === host) { return true; }
      p = p.parentNode || p.host || null;
    }
    return false;
  }

  function visibleRect(node) {
    if (!node || !node.getBoundingClientRect) { return null; }
    var r = node.getBoundingClientRect();
    return (r.width > 0 && r.height > 0) ? r : null;
  }

  function elementPath(node) {
    var parts = [], cur = node, guard = 0;
    while (cur && cur.nodeType === 1 && guard++ < 64) {
      if (cur.id) { parts.unshift('#' + cur.id); break; }
      var tag = cur.tagName.toLowerCase();
      var parent = cur.parentNode;
      if (parent && parent.nodeType === 1) {
        var same = [];
        for (var i = 0; i < parent.children.length; i++) {
          if (parent.children[i].tagName === cur.tagName) { same.push(parent.children[i]); }
        }
        if (same.length > 1) { tag += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')'; }
      }
      parts.unshift(tag);
      cur = cur.parentNode;
    }
    return parts.join(' > ');
  }

  function sectionOf(node) {
    var cur = node, guard = 0;
    while (cur && cur.nodeType === 1 && guard++ < 128) {
      var prev = cur.previousElementSibling;
      while (prev) {
        if (/^H[1-4]$/.test(prev.tagName)) { return normText(prev.textContent); }
        prev = prev.previousElementSibling;
      }
      cur = cur.parentNode;
    }
    return '';
  }

  function classify(node) {
    var r = visibleRect(node);
    if (!r) { return 'hidden'; }
    var tag = node.tagName.toLowerCase();
    var hasId = !!node.id;
    var hasCls = typeof node.className === 'string' && !!node.className.trim();
    if (!hasId && r.width > window.innerWidth * 0.55 && r.height > window.innerHeight * 0.45) {
      return 'other';
    }
    if (hasId || hasCls) { return 'primary'; }
    if (STRUCTURAL[tag]) { return 'other'; }
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = node.childNodes[i];
      if (c.nodeType === 3 && normText(c.nodeValue)) { return 'primary'; }
    }
    return 'other';
  }

  // ------------------------------------------------ 运行时字面量反查
  //
  // 静态索引只能覆盖静态 HTML 里已经存在的元素；JS 运行时创建的弹窗、列表
  // 在索引里没有条目（实测某应用型页面：弹窗打开后 43 个可见元素 0 个有坐标）。
  // 倒排表把源码压成「字面量 → 候选位置」，反查改在点选这一刻做 —— 运行时
  // DOM 就是真身，不存在索引与状态失配，也就不需要预先遍历页面状态。
  //
  // 只给唯一解：锚点命中多处时不猜，标 ambiguous 并列候选；再用「区域投票」
  // 否决与上下文矛盾的孤立命中。后者不是锦上添花：通用 class（modal-overlay
  // 在 9 个文件里都有）单看自身会产生看似合理实则错误的坐标，比没有更危险。

  // 生成器会把完整表放 FULL；旧运行时只看 __VPE_LEXICON__（无 marker 时是安全子集）。
  // 新运行时优先 FULL，旧页后来换新脚本也能拿回完整候选。
  window.__VPE_CAPABILITIES__ = window.__VPE_CAPABILITIES__ || {};
  window.__VPE_CAPABILITIES__.multiCandidateAmbiguous = true;
  window.__VPE_CAPABILITIES__.fullLexicon = true;

  var LEXICON = (typeof window.__VPE_LEXICON_FULL__ === 'object' && window.__VPE_LEXICON_FULL__)
    ? window.__VPE_LEXICON_FULL__
    : ((typeof window.__VPE_LEXICON__ === 'object' && window.__VPE_LEXICON__)
      ? window.__VPE_LEXICON__ : null);

  // 页面若暴露文案字典，就能把可见文本反查成 i18n key，而 key 在源码里几乎
  // 唯一 —— 这是最强的一层锚点。探不到就安静跳过，不报错、不降级失败。
  var I18N_REV = (function () {
    var dict = null;
    try {
      if (window.MC && window.MC.i18n && window.MC.i18n.dictOf) { dict = window.MC.i18n.dictOf(); }
      else if (window.i18n && typeof window.i18n === 'object') { dict = window.i18n; }
      else if (window.__I18N__ && typeof window.__I18N__ === 'object') { dict = window.__I18N__; }
    } catch (e) { dict = null; }
    if (!dict) { return null; }
    var rev = {};
    (function walk(d, prefix) {
      for (var k in d) {
        if (!Object.prototype.hasOwnProperty.call(d, k)) { continue; }
        var key = prefix ? prefix + '.' + k : k;
        var v = d[k];
        if (typeof v === 'string') {
          // 短文案（"BPM"、"—" 这类）在字典里大量重复，反查出来的 key 不可信
          if (v && v.length >= 4) { (rev[v] || (rev[v] = [])).push(key); }
        } else if (v && typeof v === 'object') {
          walk(v, key);
        }
      }
    })(dict, '');
    return Object.keys(rev).length ? rev : null;
  })();

  function lexMeta(pair) {
    var file = LEXICON.files[pair[0]];
    var coord = file + ':' + pair[1];
    return {
      coord: coord, file: file, line: pair[1], own: true, hop: 0,
      lineText: (LEXICON.lines && LEXICON.lines[coord]) || null
    };
  }

  function describeLite(node) {
    var r = visibleRect(node);
    return {
      idAttr: node.id || null,
      cls: (typeof node.className === 'string' && node.className)
        ? node.className.trim().split(/\s+/).slice(0, 4).join(' ') : '',
      text: normText(node.textContent).slice(0, 60),
      w: r ? Math.round(r.width) : 0,
      h: r ? Math.round(r.height) : 0
    };
  }

  // 四层锚点，命中即止。cheap=true 时跳过最贵的文本子串扫描（区域投票用）。
  function lexAnchors(d, cheap) {
    if (!LEXICON) { return null; }
    var lex = LEXICON.lex, hit, i, k;

    // ① i18n key：唯一性最高。同一文本可能对应多个 key（短词、通用词），
    //    此时把它们的候选合并，交由区域投票裁决，而不是取第一个。
    if (I18N_REV && d.text && I18N_REV[d.text]) {
      var keys = I18N_REV[d.text], acc0 = [];
      for (i = 0; i < keys.length; i++) {
        hit = lex['key:' + keys[i]];
        if (hit) { acc0 = acc0.concat(hit); }
      }
      if (acc0.length) {
        return { layer: 'i18n', label: 'i18n key ' + keys.join('/'), pairs: acc0 };
      }
    }
    // ② 文本字面量：精确匹配优先；只有没有任何精确命中时才退回子串，
    //    且子串命中只算低置信，避免 "Alpha" 被 "Alpha card" 带成精确行。
    if (!cheap && d.text && d.text.length >= 4) {
      var exact = [], sub = [];
      for (k in lex) {
        if (k.slice(0, 4) !== 'str:') { continue; }
        var lit = k.slice(4);
        if (lit === d.text) { exact = exact.concat(lex[k]); }
        else if (lit.indexOf(d.text) >= 0) { sub = sub.concat(lex[k]); }
      }
      if (exact.length) {
        return { layer: 'text', label: '文本精确', pairs: exact };
      }
    }
    // ③ id
    if (d.idAttr && lex['id:' + d.idAttr]) {
      return { layer: 'id', label: 'id = ' + d.idAttr, pairs: lex['id:' + d.idAttr] };
    }
    // ④ class：取候选最少的那个（最有区分度）。合并所有 class 会让
    //    "modal modal-wide" 退化成 "modal" 的 15 个候选，反而无法收敛。
    var cls = d.cls ? d.cls.split(/\s+/) : [], best = null;
    for (i = 0; i < cls.length; i++) {
      if (!cls[i]) { continue; }
      hit = lex['cls:' + cls[i]];
      if (hit && (!best || hit.length < best.length)) { best = hit; }
    }
    if (best) { return { layer: 'class', label: 'class（最有区分度）', pairs: best }; }
    // ⑤ 文本子串只作最后兜底：它能找到文件，但不足以单独证明精确行。
    if (!cheap && sub && sub.length) {
      return { layer: 'text', label: '文本子串', pairs: sub, weak: true };
    }
    return null;
  }

  // 区域 = 元素最近的有 id 的祖先（没有就用 body）。同一个弹窗内的元素共享
  // 一份投票：子树里每个元素各自主张来源文件，唯一命中算 3 票、多候选算 1 票。
  var voteCache = null;

  function regionRoot(node) {
    var cur = node, guard = 0;
    while (cur && cur.nodeType === 1 && guard++ < 64) {
      if (cur.id) { return cur; }
      cur = cur.parentElement;
    }
    return document.body;
  }

  function regionVote(root) {
    if (!LEXICON || !root) { return null; }
    if (voteCache && voteCache.root === root) { return voteCache.value; }
    var tally = {}, lines = {}, bestN = 0, contributors = 0;
    var all = [root];
    var kids = root.getElementsByTagName('*');
    for (var i = 0; i < kids.length && i < 600; i++) { all.push(kids[i]); }
    for (var j = 0; j < all.length; j++) {
      var a = lexAnchors(describeLite(all[j]), true);
      if (!a) { continue; }
      contributors++;
      var w = a.pairs.length === 1 ? 3 : 1;
      var seen = {};
      for (var p = 0; p < a.pairs.length; p++) {
        var f = LEXICON.files[a.pairs[p][0]];
        if (seen[f]) { continue; }
        seen[f] = 1;
        tally[f] = (tally[f] || 0) + w;
        var lk = f + ':' + a.pairs[p][1];
        lines[lk] = (lines[lk] || 0) + w;
      }
    }
    var ties = [];
    for (var f2 in tally) {
      if (tally[f2] > bestN) { bestN = tally[f2]; ties = [f2]; }
      else if (tally[f2] === bestN && bestN > 0) { ties.push(f2); }
    }
    var val = {
      majority: ties.length === 1 ? ties[0] : null,
      tied: ties.length > 1 ? ties : null,
      tally: tally, lines: lines, contributors: contributors
    };
    voteCache = { root: root, value: val };
    return val;
  }

  function dedupMeta(list) {
    var seen = {}, out = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var k = m.file + ':' + m.line;
      if (seen[k]) { continue; }
      seen[k] = 1;
      out.push(m);
    }
    return out.slice(0, 4);
  }

  function regionCandidateList(region) {
    if (!region || !region.lines) { return []; }
    var arr = [];
    for (var lk in region.lines) {
      var at = lk.lastIndexOf(':');
      if (at < 0) { continue; }
      var file = lk.slice(0, at), line = +lk.slice(at + 1);
      arr.push({ file: file, line: line, weight: region.lines[lk],
                 lineText: (LEXICON.lines && LEXICON.lines[lk]) || null });
    }
    arr.sort(function (a, b) { return b.weight - a.weight || (a.file < b.file ? -1 : 1); });
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) {
      var k = arr[i].file + ':' + arr[i].line;
      if (seen[k]) { continue; }
      seen[k] = 1;
      out.push(arr[i]);
      if (out.length >= 4) { break; }
    }
    return out;
  }

  function lexResolve(node) {
    if (!LEXICON) { return null; }
    var self = lexAnchors(describeLite(node), false);
    var region = regionVote(regionRoot(node));
    var maj = region ? region.majority : null;
    // 只有多个元素各自投票、且最高票唯一，区域归属才算独立证据；
    // 单元素自投或平票都只能降级为候选，不能据此给精确行。
    var regionConfident = !!(region && maj && !region.tied && region.contributors > 1);
    var regionWhy = region
      ? (region.tied ? '区域平票（' + region.tied.join(' / ') + '）'
                     : (region.contributors <= 1 ? '仅自身投票' : '区域证据不足'))
      : '无区域投票';

    // 自身唯一命中：仍要与区域归属对账，否则通用命名会给出错误坐标
    if (self && self.pairs.length === 1) {
      var m = lexMeta(self.pairs[0]);
      if (self.layer === 'class' && !regionConfident) {
        return { coord: null, origin: 'lexicon', confidence: 'ambiguous',
                 own: true, hop: 0,
                 why: self.label + ' 唯一命中，但' + regionWhy + '，不采信为精确行',
                 candidates: [m], region: maj };
      }
      if (regionConfident && m.file !== maj) {
        return { coord: null, origin: 'lexicon', confidence: 'conflict',
                 own: true, hop: 0,
                 why: self.label + ' 唯一命中 ' + m.coord + '，但所在区域多数归属于 '
                      + maj + ' —— 疑为通用命名误命中，未采信',
                 candidates: [m], region: maj };
      }
      m.origin = 'lexicon';
      m.confidence = self.weak ? 'low' : (self.layer === 'class' ? 'medium' : 'high');
      m.why = self.label + (self.weak ? ' 唯一子串命中，置信不足' : ' 唯一命中');
      return m;
    }

    // 多候选：区域投票只能说明“这些候选落在哪一片”，不能替用户挑定一行。
    // 文本/类名层只要自身有不止一个候选，就统一拒答；候选完整交给界面展示。
    if (self) {
      return { coord: null, origin: 'lexicon', confidence: 'ambiguous',
               own: true, hop: 0,
               why: self.label + ' 有 ' + self.pairs.length + ' 个候选，' + regionWhy
                    + '，不采信为精确行',
               candidates: dedupMeta(self.pairs.map(lexMeta)), region: maj };
    }

    // 自身没有锚点（thead/tr/td 这类纯结构节点）：归到区域，但不给具体行
    if (regionConfident) {
      return { coord: null, origin: 'lexicon', confidence: 'region',
               own: false, hop: 0,
               why: '自身无锚点，所在区域多数归属于 ' + maj, region: maj };
    }
    if (region && region.contributors) {
      return { coord: null, origin: 'lexicon', confidence: 'ambiguous',
               own: false, hop: 0,
               why: '自身无锚点，' + regionWhy + '，不采信为精确行',
               candidates: regionCandidateList(region), region: null };
    }
    return null;
  }

  // 生成器 / 索引 / 倒排表给来的来源形状不一，统一成一个契约：
  // {coord, confidence, origin, kind, why, lineText, candidates, weak, region, own, hop}
  // 只有 coord 与 confidence=high 才当精确行；其余一律标弱并交给调用方降级展示。
  var WEAK_CONF = { low: 1, medium: 1, inherited: 1, unknown: 1,
                    region: 1, ambiguous: 1, conflict: 1 };

  function lineOf(coord, line) {
    if (line) { return line; }
    if (!coord) { return null; }
    var m = /:(\d+)(?::\d+)?$/.exec(coord);
    return m ? +m[1] : null;
  }

  function sourceCandidate(c) {
    if (!c) { return null; }
    if (typeof c === 'string') { c = { coord: c }; }
    var coord = c.coord || null;
    var file = c.file || null;
    var line = lineOf(coord, c.line || c.lineNumber || null);
    if (!file && coord) { file = coord.replace(/:\d+(?::\d+)?$/, ''); }
    if (!coord && file && line) { coord = file + ':' + line; }
    return {
      file: file || null,
      line: line || null,
      lineText: c.lineText || c.line_text || null,
      kind: c.kind || null,
      confidence: c.confidence || null,
      why: c.why || c.reason || null
    };
  }

  function normalizeSource(raw) {
    if (!raw) { return null; }
    var src = {
      coord: raw.coord || null,
      confidence: raw.confidence || null,
      origin: raw.origin || null,
      kind: raw.kind || null,
      why: raw.why || null,
      lineText: raw.lineText || raw.line_text || null,
      own: raw.own !== false,
      hop: raw.hop || 0,
      from: raw.from || null,
      region: raw.region || null,
      candidates: [],
      weak: false,
      degraded: false
    };
    var conf = src.confidence || '';
    var list = raw.candidates || raw.alternatives || [];
    var seen = {};
    var push = function (c) {
      var n = sourceCandidate(c);
      if (!n) { return; }
      var k = n.file + ':' + n.line + '|' + (n.lineText || '');
      if (seen[k]) { return; }
      seen[k] = 1;
      src.candidates.push(n);
    };
    for (var i = 0; i < list.length; i++) { push(list[i]); }

    if (conf === 'ambiguous' || conf === 'conflict') {
      src.coord = null;
    } else if (conf === 'region') {
      if (!src.region && src.coord) { src.region = src.coord; }
      src.coord = null;
    } else if (conf === 'unknown' && src.coord && src.coord.indexOf(':') < 0) {
      if (!src.region) { src.region = src.coord; }
      src.coord = null;
    }

    if (raw.coord && raw.origin !== 'data-src') {
      push({ coord: raw.coord, file: raw.file, line: raw.line,
             lineText: src.lineText, kind: src.kind,
             confidence: src.confidence, why: src.why });
    }
    if (!src.lineText && src.coord) {
      var cf = src.coord.replace(/:\d+(?::\d+)?$/, '');
      var cl = lineOf(src.coord);
      for (var j = 0; j < src.candidates.length; j++) {
        var cj = src.candidates[j];
        if (cj.file === cf && cj.line === cl && cj.lineText) {
          src.lineText = cj.lineText;
          break;
        }
      }
    }
    src.weak = !!WEAK_CONF[conf] || !src.coord;
    src.degraded = src.weak;
    return src;
  }

  // 元素 -> 源码坐标：生成器只在关键节点上写 data-src，子元素继承最近祖先的
  // 坐标（hop = 相隔层数，0 表示该元素自身带标注）。
  function sourceOf(node) {
    var cur = node, hop = 0;
    while (cur && cur.nodeType === 1 && hop < 16) {
      var s = cur.getAttribute('data-src');
      if (s) {
        return normalizeSource({ coord: s, origin: 'data-src', own: hop === 0,
                                 from: cur.tagName.toLowerCase(), hop: hop,
                                 confidence: hop === 0 ? 'high' : 'inherited' });
      }
      cur = cur.parentElement;
      hop++;
    }
    // 无生成器注入时，先查离线反查表（按 CSS 路径精确匹配，不做猜测）
    if (INDEX) {
      var hit = INDEX[elementPath(node)];
      if (hit) {
        return normalizeSource({
          coord: hit.coord, origin: 'index', own: true, hop: 0,
          confidence: hit.confidence, why: hit.why, kind: hit.kind,
          lineText: hit.line_text || hit.lineText,
          candidates: hit.candidates || hit.alternatives || [],
          region: hit.region, file: hit.file, line: hit.line
        });
      }
    }
    // 静态表没有的（运行时生成的 DOM 大多如此）：改用字面量倒排表当场反查
    return normalizeSource(lexResolve(node));
  }

  function describe(node) {
    var r = visibleRect(node);
    var tag = node.tagName.toLowerCase();
    return {
      tag: tag,
      label: tagLabel(tag),
      idAttr: node.id || null,
      cls: (typeof node.className === 'string' && node.className)
        ? node.className.trim().split(/\s+/).slice(0, 2).join(' ') : '',
      text: normText(node.textContent).slice(0, 60),
      cssPath: elementPath(node),
      src: sourceOf(node),
      w: r ? Math.round(r.width) : 0,
      h: r ? Math.round(r.height) : 0
    };
  }

  function pseudo(text, label) {
    return { tag: '', label: label, idAttr: null, cls: '', text: text,
             cssPath: null, src: null, w: 0, h: 0 };
  }

  // ---------------------------------------------------------------- Shadow

  var host = document.createElement('div');
  host.id = '__vpe_host';
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483000; ' +
    'pointer-events: none;';

  var shadow = host.attachShadow({ mode: 'open' });

  var style = document.createElement('style');
  style.textContent = [
    '*{box-sizing:border-box}',
    '.ui{position:fixed;font:13px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
    '  color:#e8eaed;background:#1f2430;border:1px solid #3a4152;border-radius:10px;',
    '  box-shadow:0 8px 28px rgba(0,0,0,.45);pointer-events:auto}',
    '.btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border:0;',
    '  background:#2b3242;color:#e8eaed;font:inherit;cursor:pointer;border-radius:7px}',
    '.btn:hover{background:#39415a}',
    '.btn.pri{background:#3b6ea5}.btn.pri:hover{background:#4a83c0}',
    '.btn.on{background:#3b6ea5;color:#fff}',
    '.btn.sm{padding:4px 9px;font-size:12px}',
    '.fab{position:fixed;right:18px;bottom:18px;pointer-events:auto}',
    '.fab .btn{padding:10px 16px;border-radius:22px;box-shadow:0 6px 20px rgba(0,0,0,.4)}',
    '.bar{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;display:flex;',
    '  gap:8px;padding:8px;align-items:center;z-index:6}',
    '.sep{width:1px;height:22px;background:#3a4152}',
    '.badge{background:#3b6ea5;border-radius:10px;padding:1px 7px;font-size:11px}',
    '.hint{color:#8b94a6;font-size:12px}',
    '.list{position:fixed;width:400px;max-height:352px;overflow:auto;z-index:8}',
    '.hd{padding:8px 12px;background:#252b39;border-bottom:1px solid #3a4152;',
    '  font-size:12px;color:#9aa3b5;display:flex;justify-content:space-between;gap:10px}',
    '.row{display:flex;align-items:center;gap:8px;padding:7px 11px;cursor:pointer;',
    '  border-bottom:1px solid #2a3140}',
    '.row:last-child{border-bottom:0}',
    '.row:hover{background:#2f394d}',
    '.row.on{background:#2c4460}',
    '.lb{flex:none;background:#39415a;border-radius:5px;padding:1px 6px;font-size:11px;',
    '  color:#cbd5e5}',
    '.row.on .lb{background:#3b6ea5;color:#fff}',
    '.ck{flex:none;width:14px;text-align:center;color:#6b7484;font-size:12px}',
    '.row.on .ck{color:#7fd6a0}',
    '.tg{color:#6b7484;font-family:Consolas,monospace;font-size:11px;flex:none}',
    '.idc{color:#e0b872;font-family:Consolas,monospace;font-size:12px;flex:none}',
    '.tx{color:#9aa3b5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}',
    '.sz{color:#6b7484;font-size:11px;flex:none}',
    '.srcb{flex:none;max-width:112px;overflow:hidden;text-overflow:ellipsis;',
    '  white-space:nowrap;font-family:Consolas,monospace;font-size:11px}',
    '.srcw{color:#e0b872}.srcn{color:#6b7484}.srcok{color:#7fd6a0}',
    '.row.cur{box-shadow:inset 3px 0 0 #4da3ff}',
    '.more{padding:7px 11px;cursor:pointer;color:#7fb3e8;background:#232936}',
    '.more:hover{background:#2b3242}',
    '.panel{position:fixed;left:18px;bottom:18px;width:350px;display:flex;',
    '  flex-direction:column;z-index:7;max-height:62vh}',
    '.ph{padding:9px 12px;background:#252b39;border-bottom:1px solid #3a4152;',
    '  display:flex;justify-content:space-between;align-items:center;gap:8px}',
    '.ph .sp{flex:1}',
    '.sel{max-height:150px;overflow:auto;border-bottom:1px solid #3a4152}',
    '.pb{padding:10px}',
    '.srow{display:flex;align-items:center;gap:8px;padding:6px 12px;cursor:pointer;',
    '  border-bottom:1px solid #232936}',
    '.srow:last-child{border-bottom:0}',
    '.srow:hover{background:#2a3140}',
    '.srow .x{color:#e08a8a;flex:none;font-size:12px}',
    '.srow .tx{flex:1}',
    '.none{color:#6b7484;padding:11px 12px;font-size:12px}',
    'textarea{width:100%;height:76px;resize:vertical;background:#1b202b;',
    '  color:#e8eaed;border:1px solid #3a4152;border-radius:7px;padding:8px;font:inherit}',
    '.r2{display:flex;gap:7px;margin-top:7px;align-items:center}',
    '.r2 select{flex:1;background:#1b202b;color:#e8eaed;border:1px solid #3a4152;',
    '  border-radius:7px;padding:6px;font:inherit}',
    '.hl{position:fixed;pointer-events:none;border:2px solid #4da3ff;',
    '  background:rgba(77,163,255,.14);border-radius:3px;z-index:1}',
    '.hl.hov{border-color:#ffc14d;background:rgba(255,193,77,.16)}',
    '.hl.sel{border-color:#4dff9e;background:rgba(77,255,158,.14)}',
    '.pin{position:fixed;pointer-events:auto;cursor:pointer;z-index:9;',
    '  font-size:24px;line-height:1;font-family:"Segoe UI Emoji","Segoe UI",sans-serif;',
    '  transform:translate(-50%,-95%);filter:drop-shadow(0 2px 3px rgba(0,0,0,.55));',
    '  user-select:none;-webkit-user-select:none}',
    '.pin:hover{filter:drop-shadow(0 0 7px rgba(130,195,255,.95))}',
    '.region{position:fixed;pointer-events:none;border:2px dashed #4da3ff;',
    '  background:rgba(77,163,255,.10);border-radius:3px;z-index:1}',
    '.mark{position:fixed;pointer-events:auto;cursor:pointer;background:#ff7a45;color:#fff;',
    '  border-radius:9px;font-size:11px;padding:1px 6px;border:1px solid #fff;z-index:3;',
    '  font-family:Consolas,monospace}',
    '.toast{position:fixed;left:50%;transform:translateX(-50%);top:20px;background:#2b3242;',
    '  border:1px solid #3a4152;border-radius:8px;padding:8px 15px;z-index:20;text-align:center}',
    '.grip{cursor:move;color:#6b7484;padding:0 3px;user-select:none;-webkit-user-select:none}',
    '.ghost-back{position:fixed;right:18px;bottom:18px;z-index:30;pointer-events:auto;',
    '  box-shadow:0 6px 20px rgba(0,0,0,.4)}',
    '.btn.store.mem{background:#5b2b2b;border-color:#a34b4b;color:#ffc0b4}',
    '.btn.store.blocked{background:#5b4726;border-color:#a3854b;color:#ffdca8}'
  ].join('\n');
  shadow.appendChild(style);
  document.documentElement.appendChild(host);

  function toast(msg) {
    var t = el('div', 'ui toast', msg);
    shadow.appendChild(t);
    setTimeout(function () { if (t.parentNode) { t.remove(); } }, 2400);
  }

  // ---------------------------------------------------------------- 高亮

  var hlBox = el('div', 'hl');
  hlBox.style.display = 'none';
  shadow.appendChild(hlBox);

  var hlTarget = null;
  var hlCls = '';

  // 按目标元素当前位置重绘高亮框；滚动后必须重调，否则框会停在原处
  function paintHighlight() {
    if (!hlTarget) { hlBox.style.display = 'none'; return; }
    var r = visibleRect(hlTarget);
    if (!r) { hlBox.style.display = 'none'; return; }
    hlBox.className = 'hl' + (hlCls ? ' ' + hlCls : '');
    hlBox.style.cssText = 'display:block;left:' + r.left + 'px;top:' + r.top + 'px;' +
      'width:' + r.width + 'px;height:' + r.height + 'px';
  }

  function highlight(node, cls) {
    hlTarget = node;
    hlCls = cls || '';
    paintHighlight();
  }

  function clearHighlight() {
    hlTarget = null;
    hlCls = '';
    hlBox.style.display = 'none';
  }

  // ---------------------------------------------------------------- 大头钉

  var pinEl = null;

  var PIN_GLYPH = '\uD83D\uDCCD';   // 📍 round pushpin：垂直字形，针尖位于正下方

  function showPin(x, y) {
    removePin();
    state.pin = { dx: Math.round(x + window.scrollX), dy: Math.round(y + window.scrollY) };
    pinEl = el('div', 'pin', PIN_GLYPH);
    pinEl.title = '点击收起此处的选择';
    pinEl.addEventListener('click', function (e) {
      e.stopPropagation();
      removePin();
      removeRegion();
      closeList();
    });
    shadow.appendChild(pinEl);
    placePin();
  }

  // 图钉按文档坐标存放，滚动时重算视口位置，保持贴合原内容
  function placePin() {
    if (!pinEl || !state.pin) { return; }
    pinEl.style.left = Math.round(state.pin.dx - window.scrollX) + 'px';
    pinEl.style.top = Math.round(state.pin.dy - window.scrollY) + 'px';
  }

  function removePin() {
    state.pin = null;
    if (pinEl) { pinEl.remove(); pinEl = null; }
  }

  // 框选范围预览，与图钉同生命周期、同滚动行为
  var regionEl = null;

  function showRegion(l, t, w, h) {
    removeRegion();
    state.region = {
      dx: Math.round(l + window.scrollX), dy: Math.round(t + window.scrollY),
      w: Math.round(w), h: Math.round(h)
    };
    regionEl = el('div', 'region');
    shadow.appendChild(regionEl);
    placeRegion();
  }

  function placeRegion() {
    if (!regionEl || !state.region) { return; }
    regionEl.style.left = Math.round(state.region.dx - window.scrollX) + 'px';
    regionEl.style.top = Math.round(state.region.dy - window.scrollY) + 'px';
    regionEl.style.width = state.region.w + 'px';
    regionEl.style.height = state.region.h + 'px';
  }

  function removeRegion() {
    state.region = null;
    if (regionEl) { regionEl.remove(); regionEl = null; }
  }

  // ---------------------------------------------------------------- 批注标记

  var pinLayer = el('div');
  pinLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2';
  shadow.appendChild(pinLayer);

  function anchorRect(ann) {
    if (ann._node) { return visibleRect(ann._node); }
    var a = ann.anchor;
    if (!a || !a.docPx) { return null; }
    return {
      left: a.docPx.x - window.scrollX,
      top: a.docPx.y - window.scrollY,
      width: (a.rect && a.rect.w) || 0,
      height: (a.rect && a.rect.h) || 0
    };
  }

  function pinAnnotation(ann) {
    if (!ann._rect) { return; }
    var r = ann._rect;
    var m = el('div', 'mark', ann.id);
    m.style.left = Math.round(r.left + Math.max(r.width, 12) - 8) + 'px';
    m.style.top = Math.round(r.top - 10) + 'px';
    m.title = ann.comment;
    m.addEventListener('click', function () { openPanel_(); });
    m.addEventListener('mouseenter', function () { if (ann._node) { highlight(ann._node, 'sel'); } });
    m.addEventListener('mouseleave', clearHighlight);
    pinLayer.appendChild(m);
  }

  function resolveNodes(root) {
    state.annotations.forEach(function (ann) {
      ann._node = null; ann._rect = null;
      var p = ann.targets && ann.targets[0] && ann.targets[0].cssPath;
      if (!p) { return; }
      try {
        var n = root.querySelector(p);
        if (n && !isOurNode(n)) { ann._node = n; }
      } catch (e) { /* 无效选择器 */ }
    });
  }

  function repin() {
    while (pinLayer.firstChild) { pinLayer.removeChild(pinLayer.firstChild); }
    state.annotations.forEach(function (ann) {
      ann._rect = anchorRect(ann);
      if (ann._rect) { pinAnnotation(ann); }
    });
  }

  // 浮动 UI 的滚动同步：事件监听为主，定时轮询兜底。
  // 真实环境里 scroll 事件的送达时机与目标因浏览器而异，轮询保证位置最终一致。
  var lastSx = window.scrollX;
  var lastSy = window.scrollY;

  function syncFloating() {
    if (!state.active) { return; }
    repin();
    placePin();
    placeRegion();
    placeList();
    paintHighlight();
  }

  function pollScroll() {
    if (!state.active) {
      lastSx = window.scrollX;
      lastSy = window.scrollY;
      return;
    }
    if (window.scrollX !== lastSx || window.scrollY !== lastSy) {
      lastSx = window.scrollX;
      lastSy = window.scrollY;
      syncFloating();
    }
  }

  window.addEventListener('scroll', syncFloating, true);
  document.addEventListener('scroll', syncFloating, true);
  setInterval(pollScroll, 50);
  window.addEventListener('resize', function () { if (state.active) { repin(); } });

  // ---------------------------------------------------------------- 让路

  // 面板压住待批注元素时，逐个挪开太慢；让路把全部浮层变淡并放行鼠标事件，
  // 只保留右下角一个恢复入口，点击于是穿透到页面，被盖住的元素也能选中。
  var ghostBtn = el('button', 'btn pri ghost-back', '\u21A9 恢复浮层');
  ghostBtn.title = '恢复浮层（快捷键 `）';

  function ghostTargets() {
    return [bar, panelEl, panel, archPanel, storePanel, listBox].filter(Boolean);
  }

  function ghostApply(n) {
    if (!n) { return; }
    n.style.opacity = state.ghost ? '0.1' : '';
    n.style.pointerEvents = state.ghost ? 'none' : '';
  }

  function setGhost(on) {
    state.ghost = !!on;
    ghostTargets().forEach(ghostApply);
    if (state.ghost) {
      if (ghostBtn.parentNode !== ui) { ui.appendChild(ghostBtn); }
    } else if (ghostBtn.parentNode) {
      ghostBtn.remove();
    }
    if (bGhost) { bGhost.textContent = state.ghost ? '恢复浮层' : '让路'; }
  }

  ghostBtn.addEventListener('click', function () { setGhost(false); });

  // ---------------------------------------------------------------- 入口与工具栏

  var fab = el('div', 'fab');
  var fabBtn = el('button', 'btn pri', '✎ 批注');
  fab.appendChild(fabBtn);

  var bar = el('div', 'ui bar');
  var grip = el('span', 'grip', '\u283F');
  var bExpand = el('button', 'btn', '全部展开');
  var bCount = el('span', 'badge', '0');
  var bList = el('button', 'btn', '批注列表');
  var bPoint = el('button', 'btn', '定点');
  var bRegion = el('button', 'btn', '区域');
  var bExport = el('button', 'btn', '导出 JSON');
  var bGhost = el('button', 'btn', '让路');
  var bArchive = el('button', 'btn', '旧版批注');
  var bStore = el('button', 'btn store', '已保存');
  var bExit = el('button', 'btn', '退出');

  bGhost.title = '把浮层变淡并放行鼠标：点击会落到页面元素上（快捷键 `）';
  bPoint.title = '点一下按钮，再点页面任意位置（也可 Ctrl+单击）';
  bRegion.title = '点一下按钮，再在页面上拖出矩形（也可 Shift+拖拽）';
  bStore.title = '批注保存在本浏览器 localStorage';
  bStore.addEventListener('click', function () { openStorePanel(); });

  bar.appendChild(grip);
  bar.appendChild(el('span', 'hint', 'v0.1.0-p12'));
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(el('span', 'hint', '单击选元素写意见 · 定点/区域或 Ctrl/Shift'));
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(bExpand);
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(bList);
  bar.appendChild(bCount);
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(bPoint);
  bar.appendChild(bRegion);
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(bExport);
  bar.appendChild(el('div', 'sep'));
  bar.appendChild(bArchive);
  bar.appendChild(bStore);
  bar.appendChild(bGhost);
  bar.appendChild(bExit);

  // ---------------------------------------------------------------- 待批注面板

  var panelEl = null;
  var taRef = null;
  var selRef = null;

  function buildPanel() {
    panelEl = el('div', 'ui panel');

    var ph = el('div', 'ph');
    var t = el('span', null, '待批注');
    t.id = 'vpe-panel-title';
    ph.appendChild(t);
    var sp = el('span', 'sp');
    ph.appendChild(sp);

    var bFold = el('button', 'btn sm', '收起');
    bFold.id = 'vpe-fold';
    bFold.addEventListener('click', function () {
      state.panelCollapsed = !state.panelCollapsed;
      applyFold();
    });
    ph.appendChild(bFold);

    var clr = el('button', 'btn sm', '全部清除');
    clr.id = 'vpe-clear';
    clr.addEventListener('click', function () {
      state.selected = [];
      renderPanel_(); refreshCount();
      if (state.renderList) { state.renderList(); }
    });
    ph.appendChild(clr);
    panelEl.appendChild(ph);

    selRef = el('div', 'sel');
    panelEl.appendChild(selRef);

    var pb = el('div', 'pb');
    taRef = document.createElement('textarea');
    taRef.placeholder = '写下你的修改意见…';
    pb.appendChild(taRef);

    var r2 = el('div', 'r2');
    var sel = document.createElement('select');
    [['change-text', '改文字'], ['change-style', '改样式'], ['change-data', '数值/来源不对'],
     ['add', '这里要加东西'], ['remove', '删掉'], ['question', '不确定，想问你']
    ].forEach(function (o) {
      var op = document.createElement('option');
      op.value = o[0]; op.textContent = o[1];
      sel.appendChild(op);
    });
    r2.appendChild(sel);
    var bSub = el('button', 'btn pri', '提交批注');
    r2.appendChild(bSub);
    pb.appendChild(r2);
    panelEl.appendChild(pb);

    bSub.addEventListener('click', function () {
      var text = taRef.value.trim();
      if (!text) { toast('批注内容为空'); taRef.focus(); return; }
      if (!state.selected.length) { toast('还没有选中任何元素'); return; }
      commit(text, sel.value);
      taRef.value = '';
    });

    shadow.appendChild(panelEl);
    makeDraggable(panelEl, ph);
    ghostApply(panelEl);
    applyFold();
    renderPanel_();
  }

  function applyFold() {
    if (!panelEl) { return; }
    var fold = state.panelCollapsed;
    panelEl.querySelector('.sel').style.display = fold ? 'none' : '';
    panelEl.querySelector('.pb').style.display = fold ? 'none' : '';
    // 收起时缩为小胶囊，避免压住底部工具栏左侧的版本号
    panelEl.style.width = fold ? 'auto' : '350px';
    var clr = panelEl.querySelector('#vpe-clear');
    if (clr) { clr.style.display = fold ? 'none' : ''; }
    var b = panelEl.querySelector('#vpe-fold');
    if (b) { b.textContent = fold ? '展开' : '收起'; }
  }

  function clearPanel() { if (panelEl) { panelEl.remove(); panelEl = null; } }

  function selectedKey(item) {
    if (item.kind === 'element') { return 'e:' + elementPath(item.node); }
    var a = item.anchor || {};
    return item.kind + ':' + (a.docPx ? a.docPx.x + ',' + a.docPx.y : '') +
      ':' + (a.rect ? a.rect.w + 'x' + a.rect.h : '');
  }

  function isSelected(item) {
    var k = selectedKey(item);
    for (var i = 0; i < state.selected.length; i++) {
      if (selectedKey(state.selected[i]) === k) { return true; }
    }
    return false;
  }

  function toggleSelected(item) {
    var k = selectedKey(item);
    var idx = -1;
    for (var j = 0; j < state.selected.length; j++) {
      if (selectedKey(state.selected[j]) === k) { idx = j; break; }
    }
    if (idx >= 0) { state.selected.splice(idx, 1); }
    else { state.selected.push(item); }
    renderPanel_();
    refreshCount();
    if (state.renderList) { state.renderList(); }
  }

  // 行正文/层级按钮：只替换当前目标，不追加（多选走行首 ○/✓）。
  function selectOnly(item) {
    state.selected = item ? [item] : [];
    renderPanel_();
    refreshCount();
    if (state.renderList) { state.renderList(); }
  }

  function isAnchor(item) {
    return state.selected.length > 0 &&
      selectedKey(state.selected[0]) === selectedKey(item);
  }

  function focusComment() {
    if (!taRef) { return; }
    if (state.panelCollapsed) {
      state.panelCollapsed = false;
      applyFold();
    }
    setTimeout(function () {
      try { taRef.focus({ preventScroll: true }); } catch (e) { taRef.focus(); }
    }, 0);
  }

  // 单击命中一串嵌套元素时，默认取第一层「有语义」的元素：
  // 优先自身带 id/class 的最内层，其次最内层非结构元素，最后退到位置伪项。
  function pickDefault(items) {
    var point = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.kind === 'point') { point = it; continue; }
      if (it.kind !== 'element' || !it.node) { continue; }
      var tag = it.node.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'head') { continue; }
      if (it.tier === 'primary') { return it; }
    }
    for (var j = 0; j < items.length; j++) {
      var o = items[j];
      if (o.kind !== 'element' || !o.node) { continue; }
      var t2 = o.node.tagName.toLowerCase();
      if (t2 === 'html' || t2 === 'body' || t2 === 'head') { continue; }
      return o;
    }
    return point;
  }

  function moveLevel(dir) {
    var cur = state.selected[0];
    if (!cur || !cur.node) { toast('当前目标没有可换的层级'); return; }
    var n = dir < 0 ? cur.node.parentElement : cur.node.firstElementChild;
    if (!n || n === document.body || n === document.documentElement) {
      toast(dir < 0 ? '已到最外层' : '没有子元素'); return;
    }
    if (isOurNode(n)) { return; }
    var item = {
      node: n, kind: 'element', anchor: null,
      tier: classify(n) === 'primary' ? 'primary' : 'other',
      d: describe(n)
    };
    var key = selectedKey(item);
    var rest = state.selected.slice(1).filter(function (x) {
      return selectedKey(x) !== key;
    });
    state.selected = [item].concat(rest);
    renderPanel_();
    refreshCount();
    if (state.renderList) { state.renderList(); }
    highlight(n, 'sel');
    toast('已换到 <' + n.tagName.toLowerCase() + '>');
    focusComment();
  }

  function sourceBadge(src) {
    if (!src) { return { text: '无坐标', cls: 'srcb srcn' }; }
    if (src.confidence === 'ambiguous' || src.confidence === 'conflict') {
      return { text: '候选 ' + (src.candidates ? src.candidates.length : 0), cls: 'srcb srcw' };
    }
    if (src.region || src.confidence === 'region') {
      return { text: '区域归属', cls: 'srcb srcw' };
    }
    if (src.confidence === 'inherited') {
      return { text: '继承行', cls: 'srcb srcw' };
    }
    if (!src.coord) { return { text: '无精确行', cls: 'srcb srcn' }; }
    if (src.weak) { return { text: '弱证据', cls: 'srcb srcw' }; }
    return { text: src.coord, cls: 'srcb srcok' };
  }

  function sourceTitle(src) {
    if (!src) { return '未能反查到源码位置'; }
    var t = '来源 ' + (src.origin || '?') + ' · ' + (src.confidence || '未标置信度');
    if (src.coord) { t += '\n' + src.coord; }
    if (src.lineText) { t += '\n' + String(src.lineText).slice(0, 200); }
    if (src.why) { t += '\n' + src.why; }
    if (src.candidates && src.candidates.length) {
      t += '\n候选：' + src.candidates.map(function (c) {
        return (c.file || '?') + (c.line ? ':' + c.line : '');
      }).join(' / ');
    }
    return t;
  }

  function renderPanel_() {
    if (!panelEl) { return; }
    var box = selRef;
    while (box.firstChild) { box.removeChild(box.firstChild); }

    var title = panelEl.querySelector('#vpe-panel-title');
    title.textContent = state.selected.length
      ? '待批注 ' + state.selected.length + ' 项' : '待批注';

    if (!state.selected.length) {
      box.appendChild(el('div', 'none', '单击页面元素加入待批注列表'));
      return;
    }
    state.selected.slice(0, MAX_SHOWN).forEach(function (s) {
      var row = el('div', 'srow');
      row.appendChild(el('span', 'lb', s.d.label));
      if (s.d.tag) { row.appendChild(el('span', 'tg', s.d.tag)); }
      if (s.d.idAttr) { row.appendChild(el('span', 'idc', '#' + s.d.idAttr)); }
      row.appendChild(el('span', 'tx', s.d.text || ''));
      var sb = sourceBadge(s.d.src);
      var sbEl = el('span', sb.cls, sb.text);
      sbEl.title = sourceTitle(s.d.src);
      row.appendChild(sbEl);
      var x = el('span', 'x', '✕');
      x.title = '移出';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        state.selected = state.selected.filter(function (z) { return z !== s; });
        renderPanel_(); refreshCount();
        if (state.renderList) { state.renderList(); }
      });
      row.appendChild(x);
      row.addEventListener('mouseenter', function () { if (s.node) { highlight(s.node, 'sel'); } });
      row.addEventListener('mouseleave', clearHighlight);
      box.appendChild(row);
    });
    if (state.selected.length > MAX_SHOWN) {
      box.appendChild(el('div', 'none',
        '…及其他 ' + (state.selected.length - MAX_SHOWN) + ' 个元素'));
    }
  }

  function commit(comment, intent) {
    var items = state.selected.slice();
    var first = items[0];
    var kind = 'elements';
    if (items.length === 1 && first.kind !== 'element') { kind = first.kind; }

    var ann = {
      id: 'a' + (state.seq++),
      kind: kind,
      intent: intent,
      comment: comment,
      createdAt: new Date().toISOString(),
      targets: items.map(function (s, i) {
        var rr = s.node ? visibleRect(s.node) : null;
        var t = {
          role: i === 0 ? 'anchor' : 'member',
          type: s.kind === 'element' ? 'element' : s.kind,
          kind: s.kind,
          label: s.d.label,
          tag: s.d.tag,
          idAttr: s.d.idAttr || null,
          cls: s.d.cls || '',
          text: s.d.text || '',
          cssPath: s.d.cssPath || null,
          src: s.d.src || null,
          section: s.node ? (sectionOf(s.node) || null) : null,
          rect: rr ? { w: Math.round(rr.width), h: Math.round(rr.height) } : null
        };
        if (s.anchor) { t.anchor = anchorValue(s.anchor); }
        return t;
      })
    };
    if (first.anchor) { ann.anchor = anchorValue(first.anchor); }

    state.annotations.push(ann);
    ann._node = first.node || null;
    ann._rect = anchorRect(ann);

    state.selected = [];
    var saved = persist(true);
    renderPanel_();
    refreshCount();
    renderPanel();
    if (state.renderList) { state.renderList(); }
    repin();

    if (saved) {
      toast('已保存 ' + ann.id + '（共 ' + state.annotations.length + ' 条）');
    } else {
      toast('已加入 ' + ann.id + ' · 仅内存，刷新会丢；请导出当前批注');
    }
  }

  function refreshCount() {
    bCount.textContent = String(state.annotations.length + state.selected.length);
    bCount.title = '已保存 ' + state.annotations.length + ' 条 · 待批注 ' + state.selected.length + ' 项';
  }

  // ---------------------------------------------------------------- 选择列表

  var listBox = null;

  function closeList() {
    if (listBox) { listBox.remove(); listBox = null; }
    state.listItems = [];
    state.listIndex = 0;
    state.renderList = null;
    state.listAnchor = null;
    state.listDragged = false;
    clearHighlight();
  }

  // items 按 tier 排列：head（位置/区域伪项）→ primary（元素）→ other（元素）
  function buildList(items, px, py) {
    closeList();
    if (!items.length) { return; }

    state.listItems = items;
    listBox = el('div', 'ui list');

    var nOther = 0;
    for (var q = 0; q < items.length; q++) {
      if (items[q].tier === 'other') { nOther++; }
    }
    var visibleCount = items.length - nOther;
    var collapsed = nOther > 0;

    var hd = el('div', 'hd');
    hd.title = '按住拖动可移动列表';
    hd.appendChild(el('span', null, items.length + ' 个可批注目标'));
    var tools = el('span');
    tools.style.cssText = 'display:flex;gap:4px;align-items:center';
    var up = el('button', 'btn sm', '↑ 父级');
    up.title = '把当前目标换成它的父元素';
    up.addEventListener('click', function (e) { e.stopPropagation(); moveLevel(-1); });
    var down = el('button', 'btn sm', '↓ 子级');
    down.title = '把当前目标换成它的第一个子元素';
    down.addEventListener('click', function (e) { e.stopPropagation(); moveLevel(1); });
    tools.appendChild(up);
    tools.appendChild(down);
    hd.appendChild(tools);
    listBox.appendChild(hd);

    // 拖动标题栏移动列表，避开被遮挡的元素；拖过之后不再自动跟随滚动
    makeDraggable(listBox, hd, function () { state.listDragged = true; });

    function renderRows() {
      while (listBox.children.length > 1) { listBox.removeChild(listBox.lastChild); }
      items.forEach(function (it, i) {
        if (it.tier === 'other' && collapsed) { return; }
        var on = isSelected(it);
        var row = el('div', 'row' + (on ? ' on' : '') + (isAnchor(it) ? ' cur' : ''));
        row.dataset.i = String(i);

        var ck = el('span', 'ck', on ? '✓' : '○');
        ck.title = on ? '移出多选' : '加入多选（不换当前目标）';
        ck.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleSelected(it);
        });
        row.appendChild(ck);
        row.appendChild(el('span', 'lb', it.d.label));
        if (it.d.tag) { row.appendChild(el('span', 'tg', it.d.tag)); }
        if (it.d.idAttr) { row.appendChild(el('span', 'idc', '#' + it.d.idAttr)); }
        row.appendChild(el('span', 'tx', it.d.text || ''));
        if (it.d.w || it.d.h) {
          row.appendChild(el('span', 'sz', it.d.w + '×' + it.d.h));
        }
        var sb = sourceBadge(it.d.src);
        var sbEl = el('span', sb.cls, sb.text);
        sbEl.title = sourceTitle(it.d.src);
        row.appendChild(sbEl);

        row.addEventListener('mouseenter', function () {
          state.listIndex = i;
          if (it.node) { highlight(it.node, 'hov'); }
        });
        row.addEventListener('click', function (e) {
          e.stopPropagation();
          selectOnly(it);
          focusComment();
        });
        listBox.appendChild(row);
      });

      if (collapsed) {
        var more = el('div', 'more', '▸ 其他 (' + nOther + ')');
        more.addEventListener('click', function (e) {
          e.stopPropagation();
          collapsed = false;
          renderRows();
        });
        listBox.appendChild(more);
      }
    }

    state.renderList = renderRows;
    renderRows();
    state.listIndex = 0;
    if (items[0] && items[0].node) { highlight(items[0].node, 'hov'); }

    state.listAnchor = { dx: px + window.scrollX, dy: py + window.scrollY };
    state.listDragged = false;
    shadow.appendChild(listBox);
    ghostApply(listBox);
    placeList();
  }

  // 列表按锚点的文档坐标定位；用户手动拖过之后不再自动跟随滚动。
  // 不做垂直钳制：用视口高度把列表钉在边缘会让它在滚动后偏离锚点（指向错误位置），
  // 与图钉、高亮框的位移对不上。锚点移出视口时列表跟着出去，拖拽仍可把它拉回来。
  function placeList() {
    if (!listBox || !state.listAnchor || state.listDragged) { return; }
    var px = state.listAnchor.dx - window.scrollX;
    var py = state.listAnchor.dy - window.scrollY;
    // 从钉子右侧展开，避免压住钉子本身；右侧放不下时翻到左侧（仍相对锚点）
    var w = listBox.offsetWidth || 410;
    var lx = px + 22;
    if (lx + w > window.innerWidth) { lx = Math.max(8, px - w); }
    listBox.style.left = Math.round(lx) + 'px';
    listBox.style.top = Math.round(py) + 'px';
  }

  function moveList(delta) {
    var n = state.listItems.length;
    if (!n) { return; }
    state.listIndex = (state.listIndex + delta + n) % n;
    var it = state.listItems[state.listIndex];
    if (it.node) { highlight(it.node, 'hov'); }
    var row = listBox && listBox.querySelector('.row[data-i="' + state.listIndex + '"]');
    if (row) { row.scrollIntoView({ block: 'nearest' }); }
  }

  // ---------------------------------------------------------------- 批注列表面板

  var panel = null;

  function openPanel_() {
    if (panel) { closePanel(); return; }
    closeArchivePanel();
    closeStorePanel();
    panel = el('div', 'ui panel');
    panel.style.left = 'auto';
    panel.style.right = '18px';
    panel.style.width = '340px';
    panel.style.maxHeight = '70vh';

    var ph = el('div', 'ph');
    ph.title = '按住拖动可移动';
    ph.appendChild(el('span', null, '批注列表'));
    var sp = el('span', 'sp');
    ph.appendChild(sp);
    var x = el('span', 'x', '✕');
    x.addEventListener('click', closePanel);
    ph.appendChild(x);
    panel.appendChild(ph);

    var bd = el('div', 'sel');
    bd.style.maxHeight = 'none';
    bd.style.flex = '1';
    panel.appendChild(bd);
    shadow.appendChild(panel);
    makeDraggable(panel, ph);
    ghostApply(panel);
    renderPanel();
  }

  function closePanel() { if (panel) { panel.remove(); panel = null; } }

  // 旧版归档只读：可以翻看/导出，但不会混进当前页的批注列表
  var archPanel = null;

  function openArchivePanel() {
    if (archPanel) { archPanel.remove(); archPanel = null; return; }
    closePanel();
    closeStorePanel();
    archPanel = el('div', 'ui panel');
    archPanel.style.left = 'auto';
    archPanel.style.right = '18px';
    archPanel.style.width = '380px';
    archPanel.style.maxHeight = '72vh';

    var ph = el('div', 'ph');
    ph.title = '按住拖动可移动';
    ph.appendChild(el('span', null, '旧版批注（只读）'));
    var sp = el('span', 'sp');
    ph.appendChild(sp);
    var be = el('button', 'btn sm', '导出旧版');
    be.addEventListener('click', function (e) { e.stopPropagation(); exportArchivedJSON(); });
    ph.appendChild(be);
    var x = el('span', 'x', '✕');
    x.addEventListener('click', function () { closeArchivePanel(); });
    ph.appendChild(x);
    archPanel.appendChild(ph);

    var bd = el('div', 'sel');
    bd.style.maxHeight = 'none';
    bd.style.flex = '1';
    archPanel.appendChild(bd);
    shadow.appendChild(archPanel);
    makeDraggable(archPanel, ph);
    ghostApply(archPanel);

    if (!state.archived.length) {
      bd.appendChild(el('div', 'none', '没有旧版记录'));
      return;
    }
    state.archived.forEach(function (r) {
      var it = el('div', 'srow');
      it.style.display = 'block';
      var head = el('div', 'hint');
      var sha = r.storedPage && r.storedPage.sha256
        ? r.storedPage.sha256.slice(0, 8) : '无指纹';
      var when = r.archivedAt ? r.archivedAt.replace('T', ' ').slice(0, 19) : '?';
      var n = r.annotations ? r.annotations.length : 0;
      head.textContent = when + ' · ' + sha + ' · ' + n + ' 条';
      it.appendChild(head);
      if (r.raw) {
        var rr = el('div', 'hint', '损坏存档原文（' + String(r.raw).length + ' 字符），仅保留未解析');
        it.appendChild(rr);
      }
      (r.annotations || []).forEach(function (a) {
        var c = el('div');
        c.style.whiteSpace = 'pre-wrap';
        c.style.marginTop = '4px';
        c.textContent = (a.id || '?') + ' · ' + (a.comment || '');
        it.appendChild(c);
        (a.targets || []).forEach(function (t) {
          var line = el('div', 'hint');
          line.style.fontFamily = 'Consolas,monospace';
          line.textContent = (t.role || '') + ' · ' +
            (t.src && t.src.coord ? t.src.coord : '无坐标') +
            (t.text ? ' 「' + t.text + '」' : '');
          it.appendChild(line);
        });
      });
      bd.appendChild(it);
    });
  }

  function closeArchivePanel() {
    if (archPanel) { archPanel.remove(); archPanel = null; }
  }

  // 存储恢复入口：写失败时不再假装成功，必须能导出、重试归档，再经确认清理归档批次。
  var storePanel = null;

  function closeStorePanel() {
    if (storePanel) { storePanel.remove(); storePanel = null; }
  }

  function openStorePanel() {
    if (storePanel) { closeStorePanel(); return; }
    closePanel();
    closeArchivePanel();
    storePanel = el('div', 'ui panel');
    storePanel.style.left = 'auto';
    storePanel.style.right = '18px';
    storePanel.style.width = '390px';
    storePanel.style.maxHeight = '76vh';

    var ph = el('div', 'ph');
    ph.title = '按住拖动可移动';
    ph.appendChild(el('span', null, '存储与恢复'));
    var sp = el('span', 'sp');
    ph.appendChild(sp);
    var x = el('span', 'x', '✕');
    x.addEventListener('click', closeStorePanel);
    ph.appendChild(x);
    storePanel.appendChild(ph);

    var bd = el('div', 'sel');
    bd.style.maxHeight = 'none';
    bd.style.flex = '1';
    bd.style.padding = '10px 12px';
    storePanel.appendChild(bd);
    shadow.appendChild(storePanel);
    makeDraggable(storePanel, ph);
    ghostApply(storePanel);
    renderStorePanel();
  }

  function storeButton(text, fn, cls) {
    var b = el('button', 'btn sm' + (cls ? ' ' + cls : ''), text);
    b.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
    return b;
  }

  function renderStorePanel() {
    if (!storePanel) { return; }
    var bd = storePanel.querySelector('.sel');
    while (bd.firstChild) { bd.removeChild(bd.firstChild); }

    var msg = state.storageState === 'saved'
      ? '当前批注已写入本浏览器。'
      : (state.storageState === 'blocked'
        ? '旧版批注尚未归档，当前记录未写入。浏览器里的原记录保留，不要关闭或清空站点数据。'
        : '当前批注只在内存，刷新或关闭页面就会丢。请先导出当前批注。');
    var line = el('div', 'hint', msg);
    line.style.whiteSpace = 'pre-wrap';
    line.style.marginBottom = '8px';
    bd.appendChild(line);

    if (state.saveError && state.storageState !== 'saved') {
      bd.appendChild(el('div', 'hint', '存储错误：' + state.saveError));
    }
    if (state.lastExportAt) {
      bd.appendChild(el('div', 'hint', '最近导出：' + state.lastExportAt.replace('T', ' ').slice(0, 19)));
    }

    var row = el('div');
    row.style.display = 'flex';
    row.style.flexWrap = 'wrap';
    row.style.gap = '6px';
    row.style.margin = '8px 0';
    row.appendChild(storeButton('导出当前批注', exportJSON));
    if (state.archived.length) {
      row.appendChild(storeButton('导出旧版归档', exportArchivedJSON));
    }
    if (state.storageState !== 'saved') {
      row.appendChild(storeButton('重试保存', retrySave, 'pri'));
    }
    bd.appendChild(row);

    var clean = storeButton('清理已归档批次', cleanArchiveBatch);
    clean.style.marginTop = '4px';
    bd.appendChild(clean);
    bd.appendChild(el('div', 'hint',
      '清理只删除已归档的旧版记录，不会改动当前页未归档的批注。'));

    if (state.archived.length) {
      var list = el('div');
      list.style.marginTop = '10px';
      list.style.borderTop = '1px solid #3a4152';
      state.archived.forEach(function (r) {
        var row2 = el('div', 'hint');
        var sha = r.storedPage && r.storedPage.sha256 ? r.storedPage.sha256.slice(0, 8) : '无指纹';
        var when = r.archivedAt ? r.archivedAt.replace('T', ' ').slice(0, 19) : '?';
        var n = r.annotations ? r.annotations.length : 0;
        row2.textContent = when + ' · ' + sha + ' · ' + n + ' 条' +
          (r.corrupt ? ' · 损坏原文 ' + String(r.raw || '').length + ' 字符' : '');
        list.appendChild(row2);
      });
      bd.appendChild(list);
    }
  }

  function retrySave() {
    if (state.archiveBlocked) {
      var raw = null;
      try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { raw = null; }
      var d = null;
      if (raw) { try { d = JSON.parse(raw); } catch (e2) { d = null; } }
      var ok = false;
      if (d && Array.isArray(d.annotations)) {
        ok = archiveRecord(d);
      } else if (raw) {
        ok = archiveRaw(raw);
      } else {
        ok = true;
      }
      if (!ok) {
        toast('仍未归档成功；原记录保留，请先导出旧版');
        renderStorePanel();
        return false;
      }
      try { localStorage.removeItem(STORAGE_KEY); } catch (e3) { /* 静默 */ }
      state.archiveBlocked = false;
      state.blockedNotified = false;
    }
    var saved = persist();
    toast(saved ? '已恢复保存' : '仍无法写入；请先导出当前批注');
    renderStorePanel();
    return saved;
  }

  function cleanArchiveBatch() {
    if (!state.archived.length) { toast('没有已归档的批次'); return; }
    if (!state.lastArchiveExportAt) {
      toast('请先导出旧版归档，再清理');
      return;
    }
    if (ARCHIVE_CORRUPT_RAW ||
      state.archived.some(function (r) { return r.corrupt || r.raw; })) {
      toast('归档中含未解析的损坏原文，不能清理；请先导出旧版');
      return;
    }
    var raw = null;
    try { raw = localStorage.getItem(ARCHIVE_KEY); } catch (e) { raw = null; }
    if (!raw) { toast('没有可清理的归档键'); return; }
    var n = state.archived.length;
    if (!window.confirm('确认删除已归档的 ' + n + ' 条旧版记录？当前页未归档批注不受影响。')) {
      return;
    }
    try {
      localStorage.removeItem(ARCHIVE_KEY);
    } catch (e2) {
      toast('清理失败，归档原样保留');
      return;
    }
    state.archived = [];
    ARCHIVE_CORRUPT_RAW = null;
    refreshArchiveBtn();
    syncStore();
    toast('已清理归档批次；请重试保存当前批注');
    renderStorePanel();
  }

  function renderPanel() {
    if (!panel) { return; }
    var bd = panel.querySelector('.sel');
    while (bd.firstChild) { bd.removeChild(bd.firstChild); }

    if (!state.annotations.length) {
      bd.appendChild(el('div', 'none', '还没有批注'));
      return;
    }
    state.annotations.forEach(function (ann) {
      var it = el('div', 'srow');
      it.style.display = 'block';
      var m = el('div', 'hint');
      m.textContent = ann.id + ' · ' + ann.kind + ' · ' + ann.intent;
      var del = el('span', 'x', '删除');
      del.style.float = 'right';
      del.style.cursor = 'pointer';
      del.addEventListener('click', function () {
        state.annotations = state.annotations.filter(function (a) { return a !== ann; });
        persist(); refreshCount(); renderPanel(); repin();
      });
      m.appendChild(del);
      it.appendChild(m);
      var c = el('div');
      c.style.whiteSpace = 'pre-wrap';
      c.style.marginTop = '4px';
      c.textContent = ann.comment;
      it.appendChild(c);
      ann.targets.forEach(function (t) {
        var line = el('div', 'hint');
        line.style.fontFamily = 'Consolas,monospace';
        line.textContent = t.role + ' · ' + (t.label || t.tag) +
          (t.idAttr ? '#' + t.idAttr : '') + (t.text ? ' 「' + t.text + '」' : '');
        it.appendChild(line);
      });
      bd.appendChild(it);
    });
  }

  // ---------------------------------------------------------------- 持久化

  function anchorValue(a) {
    if (!a || typeof a !== 'object') { return a; }
    var out = {};
    Object.keys(a).forEach(function (k) {
      if (k !== 'nodeRef') { out[k] = a[k]; }
    });
    return out;
  }

  function plain() {
    return state.annotations.map(function (a) {
      return {
        id: a.id, kind: a.kind, intent: a.intent, comment: a.comment,
        createdAt: a.createdAt,
        targets: (a.targets || []).map(function (t) {
          if (!t.anchor) { return t; }
          var c = {};
          Object.keys(t).forEach(function (k) { c[k] = t[k]; });
          c.anchor = anchorValue(t.anchor);
          return c;
        }),
        anchor: anchorValue(a.anchor)
      };
    });
  }

  function readStore(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function loadArchived() {
    var raw = null;
    try { raw = localStorage.getItem(ARCHIVE_KEY); } catch (e) { return []; }
    if (!raw) { ARCHIVE_CORRUPT_RAW = null; return []; }
    var arr = null;
    try { arr = JSON.parse(raw); } catch (e) { arr = null; }
    if (!Array.isArray(arr)) {
      ARCHIVE_CORRUPT_RAW = raw;
      return [{
        corrupt: true, raw: raw, archivedAt: null, storedPage: null,
        currentPage: null, savedAt: null, annotations: []
      }];
    }
    ARCHIVE_CORRUPT_RAW = null;
    return arr;
  }

  // 同路径同版本才自动恢复；换版只核对 sha256（生成器重写但页面未变仍算同版）。
  function sameVersion(saved, current) {
    if (!saved || !saved.sha256 || !current || !current.sha256) {
      return { status: 'unverified', reason: 'missing-sha256' };
    }
    if (saved.sha256 !== current.sha256) {
      return { status: 'mismatch', reason: 'sha256' };
    }
    if (saved.bytes && current.bytes && saved.bytes !== current.bytes) {
      return { status: 'mismatch', reason: 'bytes' };
    }
    return { status: 'match', reason: 'sha256+bytes' };
  }

  function refreshArchiveBtn() {
    if (!bArchive) { return; }
    var n = state.archived ? state.archived.length : 0;
    bArchive.style.display = n ? '' : 'none';
    bArchive.textContent = '旧版批注 (' + n + ')';
  }

  function archiveRecord(entry) {
    var arr = loadArchived();
    var sha = entry && entry.page && entry.page.sha256 ? entry.page.sha256 : '';
    var dup = false;
    for (var i = 0; i < arr.length; i++) {
      var a = arr[i];
      if (a.savedAt === (entry.savedAt || null) &&
          (a.storedPage ? a.storedPage.sha256 : '') === sha) { dup = true; break; }
    }
    var ok = true;
    if (!dup) {
      arr.unshift({
        archivedAt: new Date().toISOString(),
        storedPage: entry.page || null,
        currentPage: pageFingerprint(),
        savedAt: entry.savedAt || null,
        annotations: entry.annotations || []
      });
      if (ARCHIVE_CORRUPT_RAW) {
        ok = false;
        toast('旧版批注归档存储损坏：原文保留，新记录仅当前可导出');
      } else {
        try { localStorage.setItem(ARCHIVE_KEY, JSON.stringify(arr)); }
        catch (e) {
          ok = false;
          toast('旧版批注归档失败：浏览器存储空间不足，原记录保留');
        }
      }
    }
    state.archived = arr;
    refreshArchiveBtn();
    return ok;
  }

  // JSON 坏掉/格式不符时也留原文，不能直接覆盖掉用户数据
  function archiveRaw(raw) {
    var arr = loadArchived();
    arr.unshift({
      archivedAt: new Date().toISOString(), storedPage: null,
      currentPage: pageFingerprint(), savedAt: null, raw: raw
    });
    var ok = true;
    if (ARCHIVE_CORRUPT_RAW) {
      ok = false;
      toast('旧批注归档存储损坏：原文保留，新原文仅当前可导出');
    } else {
      try { localStorage.setItem(ARCHIVE_KEY, JSON.stringify(arr)); }
      catch (e) {
        ok = false;
        toast('旧批注原文归档失败：浏览器存储空间不足，原记录保留');
      }
    }
    state.archived = arr;
    refreshArchiveBtn();
    return ok;
  }

  function refreshSeq() {
    var max = 0;
    state.annotations.forEach(function (a) {
      var m = /^a(\d+)$/.exec(a.id || '');
      if (m && +m[1] > max) { max = +m[1]; }
    });
    state.seq = max + 1;
  }

  function syncStore() {
    if (!bStore) { return; }
    var s = state.storageState;
    bStore.textContent = s === 'saved' ? '已保存' : (s === 'blocked' ? '归档阻断' : '仅内存');
    bStore.className = 'btn store' + (s === 'saved' ? '' : ' ' + s);
    bStore.title = s === 'saved'
      ? '批注已写入本浏览器 localStorage'
      : (s === 'blocked'
        ? '旧版批注尚未归档，当前记录未写入；点此先导出并重试'
        : '当前批注只在内存，刷新或关闭页会丢；点此导出当前批注');
  }

  function markStorage(kind, err, quiet) {
    var changed = state.storageState !== kind;
    state.storageState = kind;
    state.saveError = err ? String(err) : null;
    syncStore();
    if (kind === 'saved') { state.saveNotified = false; return; }
    if (!quiet && (changed || !state.saveNotified)) {
      state.saveNotified = true;
      toast(kind === 'blocked'
        ? '旧版批注尚未归档，原记录保留；本次修改仅保留在当前页面，请先导出旧版'
        : '仅内存保存：刷新会丢，请导出当前批注');
    }
  }

  function persist(quiet) {
    if (state.archiveBlocked) {
      markStorage('blocked', 'archive-blocked', quiet);
      return false;
    }
    try {
      state.versionStatus = 'match';
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        schema: 'page-annotations/v1-proto',
        page: pageFingerprint(),
        versionStatus: 'match',
        archivedCount: loadArchived().length,
        savedAt: new Date().toISOString(),
        annotations: plain()
      }));
      markStorage('saved', null, quiet);
      return true;
    } catch (e) {
      markStorage('memory', e && e.name ? e.name : e, quiet);
      return false;
    }
  }

  function restore() {
    state.archived = loadArchived();
    refreshArchiveBtn();
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { return; }
    if (!raw) { return; }
    var d = null;
    try { d = JSON.parse(raw); } catch (e) {
      var rawOk = archiveRaw(raw);
      if (rawOk) {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e2) { /* 静默 */ }
        toast('旧批注存档损坏：已归档原文，未加载');
      } else {
        state.archiveBlocked = true;
        markStorage('blocked', 'archive-failed', true);
        toast('旧批注存档损坏且归档失败：原记录保留，请先导出旧版');
      }
      return;
    }
    if (!d || !Array.isArray(d.annotations)) {
      var fmtOk = archiveRaw(raw);
      if (fmtOk) {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* 静默 */ }
        toast('旧批注存档格式不符：已归档原文，未加载');
      } else {
        state.archiveBlocked = true;
        markStorage('blocked', 'archive-failed', true);
        toast('旧批注存档格式不符且归档失败：原记录保留，请先导出旧版');
      }
      return;
    }
    var v = sameVersion(d.page, pageFingerprint());
    state.versionStatus = v.status;
    if (v.status === 'mismatch') {
      var arcOk = archiveRecord(d);
      if (arcOk) {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* 静默 */ }
        toast('检测到 ' + d.annotations.length + ' 条旧版批注：已归档，不随本版导出');
      } else {
        state.archiveBlocked = true;
        markStorage('blocked', 'archive-failed', true);
        toast('检测到 ' + d.annotations.length + ' 条旧版批注：归档失败，原记录保留，请先导出旧版');
      }
      state.annotations = [];
      refreshSeq();
      return;
    }
    state.annotations = d.annotations;
    refreshSeq();
    resolveNodes(document.body);
    if (v.status === 'unverified') {
      toast('批注记录缺少页面指纹，已恢复但未核验版本');
    }
  }

  function archivePayload() {
    return {
      schema: 'page-annotations/archive/v1',
      exportedAt: new Date().toISOString(),
      currentPage: pageFingerprint(),
      records: state.archived
    };
  }

  function download(obj, name) {
    var text = JSON.stringify(obj, null, 2);
    try {
      var blob = new Blob([text], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      return true;
    } catch (e) {
      try { navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
      catch (e2) { /* fallthrough */ }
      return false;
    }
  }

  function exportPayload() {
    var page = pageFingerprint();
    page.exportedAt = new Date().toISOString();
    page.versionStatus = state.versionStatus;
    page.archivedCount = state.archived.length;
    return {
      schema: 'page-annotations/v1-proto',
      page: page,
      annotations: plain()
    };
  }

  function exportText() { return JSON.stringify(exportPayload(), null, 2); }

  function exportJSON() {
    if (download(exportPayload(), 'annotations.json')) {
      state.lastExportAt = new Date().toISOString();
      syncStore();
    }
    toast('已导出 ' + state.annotations.length + ' 条批注');
  }

  function exportArchivedJSON() {
    if (download(archivePayload(), 'annotations-archive.json')) {
      state.lastExportAt = new Date().toISOString();
      state.lastArchiveExportAt = state.lastExportAt;
      syncStore();
    }
    toast('已导出 ' + state.archived.length + ' 条旧版记录');
  }

  // ---------------------------------------------------------------- 快照

  function transplantCanvases(srcRoot, dstRoot) {
    var a = srcRoot.querySelectorAll('canvas');
    var b = dstRoot.querySelectorAll('canvas');
    var n = Math.min(a.length, b.length), done = 0;
    for (var i = 0; i < n; i++) {
      try {
        var ctx = b[i].getContext('2d');
        if (ctx) { ctx.drawImage(a[i], 0, 0); done++; }
      } catch (e) { /* 跳过 */ }
    }
    return { total: n, transplanted: done };
  }

  function enterSnapshot() {
    var orig = document.body;
    var snap = orig.cloneNode(true);
    var stat = transplantCanvases(orig, snap);
    // cloneNode 不复制事件监听：快照内的表单控件一律失效（值还在，拖动无反应），
    // 因此在这里点清数量，进入时如实告知，避免用户以为页面坏了
    stat.controls = snap.querySelectorAll('input, select, textarea, button').length;
    // disabled 控件在浏览器的命中测试阶段就被丢弃，连 mousedown 都不派发，
    // 表现为「点不动」而不是「点到了没反应」——空态页面往往大面积命中。
    // 只在克隆体上解除，原页面不受影响。
    var dis = snap.querySelectorAll(
      'input[disabled], select[disabled], textarea[disabled], button[disabled]');
    stat.disabled = dis.length;
    Array.prototype.forEach.call(dis, function (n) { n.disabled = false; });
    state.scroll = { x: window.scrollX, y: window.scrollY };
    state.origBody = orig;
    state.snapBody = snap;
    voteCache = null;
    orig.parentNode.replaceChild(snap, orig);
    window.scrollTo(state.scroll.x, state.scroll.y);
    resolveNodes(snap);
    return stat;
  }

  function exitSnapshot() {
    voteCache = null;
    if (state.origBody && state.snapBody && state.snapBody.parentNode) {
      state.snapBody.parentNode.replaceChild(state.origBody, state.snapBody);
      window.scrollTo(state.scroll.x, state.scroll.y);
      resolveNodes(state.origBody);
    }
    state.origBody = null;
    state.snapBody = null;
  }

  // ---------------------------------------------------------------- 事件

  function fromHost(e) {
    if (e.composedPath) {
      var p = e.composedPath();
      for (var i = 0; i < p.length; i++) { if (p[i] === host) { return true; } }
      return false;
    }
    return isOurNode(e.target);
  }

  var BLOCKED = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
                 'selectstart', 'dragstart', 'submit', 'change', 'input', 'keypress'];

  function blocker(e) {
    if (fromHost(e)) { return; }
    e.stopPropagation();
    if (e.cancelable) { e.preventDefault(); }
  }

  function onKeyDown(e) {
    if (fromHost(e)) { return; }
    if (e.key === 'Escape') {
      if (state.placeMode) { setPlaceMode(null); }
      else if (listBox) { closeList(); removePin(); removeRegion(); }
      else if (state.drag) { state.drag = null; clearHighlight(); }
      else { exitMode(); }
      e.stopPropagation(); e.preventDefault();
      return;
    }
    if (e.key === '`' || e.key === '~') {
      setGhost(!state.ghost);
      e.stopPropagation(); e.preventDefault();
      return;
    }
    if (listBox) {
      if (e.key === 'ArrowDown') { moveList(1); e.stopPropagation(); e.preventDefault(); return; }
      if (e.key === 'ArrowUp') { moveList(-1); e.stopPropagation(); e.preventDefault(); return; }
    }
  }

  function onMouseDown(e) {
    if (fromHost(e)) { return; }
    if (state.placeMode) {
      if (state.pin) { removePin(); removeRegion(); closeList(); }
      state.drag = {
        x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY,
        shift: state.placeMode === 'region', explicit: state.placeMode
      };
      e.stopPropagation(); e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.shiftKey || e.button === 1) {
      if (state.pin) { removePin(); removeRegion(); closeList(); }
      state.drag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, shift: e.shiftKey };
      e.stopPropagation(); e.preventDefault();
    }
  }

  function onMouseMove(e) {
    if (!state.drag) { return; }
    state.drag.x1 = e.clientX;
    state.drag.y1 = e.clientY;
    var d = state.drag;
    hlBox.className = 'hl';
    hlBox.style.cssText = 'display:block;left:' + Math.min(d.x0, d.x1) + 'px;top:' +
      Math.min(d.y0, d.y1) + 'px;width:' + Math.abs(d.x1 - d.x0) + 'px;height:' +
      Math.abs(d.y1 - d.y0) + 'px';
    e.stopPropagation(); e.preventDefault();
  }

  function pointAnchor(x, y) {
    var nodes = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    var ref = null;
    for (var i = 0; i < nodes.length; i++) {
      if (!isOurNode(nodes[i]) && nodes[i].id) { ref = nodes[i]; break; }
    }
    if (!ref) {
      for (var j = 0; j < nodes.length; j++) {
        if (!isOurNode(nodes[j])) { ref = nodes[j]; break; }
      }
    }
    var r = ref ? visibleRect(ref) : null;
    var docW = Math.max(1, document.documentElement.scrollWidth);
    var docH = Math.max(1, document.documentElement.scrollHeight);
    var ax = window.scrollX + x, ay = window.scrollY + y;
    return {
      mode: 'point',
      nodeRef: ref,
      docPx: { x: Math.round(ax), y: Math.round(ay) },
      docPct: { x: +(ax / docW * 100).toFixed(2), y: +(ay / docH * 100).toFixed(2) },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      nearest: ref ? { tag: ref.tagName.toLowerCase(), idAttr: ref.id || null, cssPath: elementPath(ref) } : null,
      offsetPct: r ? {
        x: +((x - r.left) / Math.max(1, r.width) * 100).toFixed(2),
        y: +((y - r.top) / Math.max(1, r.height) * 100).toFixed(2)
      } : null,
      context: { section: ref ? (sectionOf(ref) || null) : null }
    };
  }

  function elementsInRect(l, t, w, h) {
    var out = [];
    var all = document.body.getElementsByTagName('*');
    var r2 = l + w, b2 = t + h;
    for (var i = 0; i < all.length && out.length < MAX_REGION_ITEMS * 3; i++) {
      var n = all[i];
      if (isOurNode(n)) { continue; }
      var r = n.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) { continue; }
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx >= l && cx <= r2 && cy >= t && cy <= b2) { out.push(n); }
    }
    // 优先保留携带语义信息的元素
    var primary = [], other = [];
    out.forEach(function (n) {
      (classify(n) === 'primary' ? primary : other).push(n);
    });
    return primary.concat(other).slice(0, MAX_REGION_ITEMS);
  }

  function onMouseUp(e) {
    if (!state.drag) { return; }
    var d = state.drag;
    state.drag = null;
    clearHighlight();
    e.stopPropagation(); e.preventDefault();

    var w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
    var left = Math.min(d.x0, d.x1), top = Math.min(d.y0, d.y1);

    // Ctrl+单击或「定点」按钮：直接定点，不展开列表
    if (d.explicit === 'point' || (!d.shift && w < 6 && h < 6)) {
      var pa = pointAnchor(d.x0, d.y0);
      var node = pa.nodeRef;
      showPin(d.x0, d.y0);
      selectOnly({
        node: node, kind: 'point', anchor: pa,
        d: node ? describe(node) : pseudo('', '位置')
      });
      focusComment();
      if (d.explicit) { finishPlace(); }
      toast('已加入定点批注');
      return;
    }

    if (d.shift && w < 6 && h < 6) {
      if (d.explicit === 'region') { toast('区域至少拖出 6px 再松手'); }
      return;
    }

    // Shift+拖拽或「区域」按钮：区域选择，列表含「区域本身」与框内元素
    var docW = Math.max(1, document.documentElement.scrollWidth);
    var docH = Math.max(1, document.documentElement.scrollHeight);
    var regionAnchor = {
      mode: 'region',
      docPx: { x: Math.round(left + window.scrollX), y: Math.round(top + window.scrollY) },
      docPct: {
        x: +((left + window.scrollX) / docW * 100).toFixed(2),
        y: +((top + window.scrollY) / docH * 100).toFixed(2)
      },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      rect: { w: Math.round(w), h: Math.round(h) }
    };

    var items = [{
      node: null, kind: 'region', anchor: regionAnchor, tier: 'head',
      d: pseudo(Math.round(w) + ' × ' + Math.round(h), '区域')
    }];

    var rp = [], ro = [];
    elementsInRect(left, top, w, h).forEach(function (n) {
      var tier = (classify(n) === 'primary') ? 'primary' : 'other';
      var it = { node: n, kind: 'element', anchor: null, d: describe(n), tier: tier };
      (tier === 'primary' ? rp : ro).push(it);
    });
    items = items.concat(rp, ro);

    showPin(left, top);
    showRegion(left, top, w, h);
    buildList(items, left, top);
    selectOnly(items[0]);
    focusComment();
    if (d.explicit) { finishPlace(); }
    toast('框选到 ' + (items.length - 1) + ' 个元素');
  }

  function onClick(e) {
    if (fromHost(e)) { return; }
    if (state.skipClick) { state.skipClick = false; return; }
    // Ctrl/Shift 的显式位置与区域已在 mouseup 里处理，不能再被普通点选覆盖
    if (e.ctrlKey || e.metaKey || e.shiftKey) { return; }
    e.stopPropagation(); e.preventDefault();

    // 固定只保护这一次选择不被误点冲掉；在别处点选意味着开始新的选择，
    // 旧的固定自然结束 —— 否则用户会发现「点第二个没反应」，列表也不刷新
    if (state.pin) { removePin(); removeRegion(); closeList(); }

    var nodes = document.elementsFromPoint ? document.elementsFromPoint(e.clientX, e.clientY) : [];
    if (!nodes.length) { return; }

    var primary = [], other = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (isOurNode(n)) { continue; }
      var tier = (classify(n) === 'primary') ? 'primary' : 'other';
      var it = { node: n, kind: 'element', anchor: null, d: describe(n), tier: tier };
      (tier === 'primary' ? primary : other).push(it);
    }

    var pa = pointAnchor(e.clientX, e.clientY);
    var items = [{
      node: null, kind: 'point', anchor: pa, tier: 'head',
      d: pseudo('', '这个位置')
    }].concat(primary, other);

    showPin(e.clientX, e.clientY);
    buildList(items, e.clientX, e.clientY);
    selectOnly(pickDefault(items));
    focusComment();
  }

  function attach() {
    BLOCKED.forEach(function (t) { document.addEventListener(t, blocker, true); });
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('click', onClick, true);
  }

  function detach() {
    BLOCKED.forEach(function (t) { document.removeEventListener(t, blocker, true); });
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('mousedown', onMouseDown, true);
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('mouseup', onMouseUp, true);
    document.removeEventListener('click', onClick, true);
  }

  // ---------------------------------------------------------------- 模式

  function syncPlaceButtons() {
    bPoint.classList.toggle('on', state.placeMode === 'point');
    bRegion.classList.toggle('on', state.placeMode === 'region');
  }

  function setPlaceMode(mode) {
    if (!state.active) { return; }
    state.placeMode = state.placeMode === mode ? null : mode;
    syncPlaceButtons();
    if (state.placeMode === 'point') { toast('定点：单击页面任意位置'); }
    else if (state.placeMode === 'region') { toast('区域：在页面上拖拽框选'); }
    else { toast('已取消定点/区域'); }
  }

  function finishPlace() {
    if (!state.placeMode) { return; }
    state.placeMode = null;
    syncPlaceButtons();
    state.skipClick = true;
    setTimeout(function () { state.skipClick = false; }, 0);
  }

  function enterMode() {
    if (state.active) { return; }
    var stat = enterSnapshot();
    state.active = true;
    state.placeMode = null;
    state.skipClick = false;
    syncPlaceButtons();
    attach();
    if (fab.parentNode) { fab.remove(); }
    ui.appendChild(bar);
    bar.style.display = 'flex';
    ghostApply(bar);
    buildPanel();
    refreshCount();
    repin();
    toast('批注模式已开启' +
      (stat.total ? '（已移植 ' + stat.transplanted + '/' + stat.total + ' 个 canvas）' : '') +
      (stat.disabled ? ' · 已解除 ' + stat.disabled + ' 个 disabled 控件（仅副本内）' : '') +
      (stat.controls ? ' ⚠ 内有 ' + stat.controls + ' 个控件已失效：需改参数请先退出，在原生模式下调好再进来'
                     : ''));
  }

  function exitMode() {
    if (!state.active) { return; }
    state.active = false;
    state.placeMode = null;
    state.skipClick = false;
    syncPlaceButtons();
    detach();
    closeList(); removePin(); removeRegion(); clearPanel(); closePanel(); closeArchivePanel(); closeStorePanel();
    while (pinLayer.firstChild) { pinLayer.removeChild(pinLayer.firstChild); }
    clearHighlight();
    exitSnapshot();
    state.selected = [];
    state.panelCollapsed = false;
    setGhost(false);
    if (bar.parentNode) { bar.remove(); }
    ui.appendChild(fab);
    toast('已退出，页面已还原');
  }

  // ---------------------------------------------------------------- 装配

  var ui = el('div');
  ui.style.cssText = 'position:static;pointer-events:none;background:none;border:0;box-shadow:none';
  shadow.appendChild(ui);
  ui.appendChild(fab);

  document.addEventListener('keydown', function (e) {
    if (state.active) { return; }
    if (HOTKEY.alt && e.altKey && e.key && e.key.toLowerCase() === HOTKEY.key) {
      e.preventDefault();
      enterMode();
    }
  }, true);

  fabBtn.addEventListener('click', function () { if (!state.active) { enterMode(); } });
  makeDraggable(bar, grip);
  bGhost.addEventListener('click', function () { setGhost(!state.ghost); });
  bExit.addEventListener('click', exitMode);
  bExpand.addEventListener('click', function () {
    var ds = document.querySelectorAll('details');
    var n = 0;
    Array.prototype.forEach.call(ds, function (d) { if (!d.open) { d.open = true; n++; } });
    repin();
    toast('已展开 ' + n + ' 个折叠区（共 ' + ds.length + '）');
  });
  bList.addEventListener('click', openPanel_);
  bPoint.addEventListener('click', function () { setPlaceMode('point'); });
  bRegion.addEventListener('click', function () { setPlaceMode('region'); });
  bExport.addEventListener('click', exportJSON);
  bArchive.addEventListener('click', openArchivePanel);

  restore();
  syncStore();
  refreshCount();
  repin();

  window.__VPE__ = {
    state: state,
    enter: enterMode,
    exit: exitMode,
    export: exportJSON,
    exportText: exportText,
    exportArchived: exportArchivedJSON,
    toggle: toggleSelected,
    select: selectOnly,
    focus: focusComment,
    archived: function () { return state.archived.slice(); },
    commit: commit,
    setGhost: setGhost,
    // 诊断：倒排表现状（是否注入、多少锚点、是否探到文案字典）
    lexicon: function () {
      return {
        present: !!LEXICON,
        anchors: LEXICON ? Object.keys(LEXICON.lex).length : 0,
        files: LEXICON ? LEXICON.files.length : 0,
        i18nReverse: I18N_REV ? Object.keys(I18N_REV).length : 0
      };
    },
    // 诊断：扫描当前 DOM 的全部可见元素并逐个解析坐标，用于覆盖率对比
    scan: function (limit) {
      var out = [], all = document.body.getElementsByTagName('*');
      var cap = limit || 4000;
      for (var i = 0; i < all.length && out.length < cap; i++) {
        var n = all[i];
        if (isOurNode(n) || !visibleRect(n)) { continue; }
        var d = describe(n);
        out.push({ path: d.cssPath, cls: d.cls, id: d.idAttr, text: d.text, src: d.src });
      }
      return out;
    },
    diag: function () {
      var r = {
        version: '0.1.0-p12',
        active: state.active,
        ghost: state.ghost,
        scrollY: Math.round(window.scrollY),
        pin: state.pin,
        pinStyleTop: pinEl ? pinEl.style.top : null,
        listAnchor: state.listAnchor,
        listDragged: state.listDragged,
        listStyleTop: listBox ? listBox.style.top : null,
        region: state.region ? { dx: state.region.dx, dy: state.region.dy } : null
      };
      console.log('[VPE diag]', JSON.stringify(r));
      return r;
    },
    // 滚动前后对比：能区分「跟随生效」与「压根没滚动过」
    scrollTest: function () {
      var hn = document.getElementById('__vpe_host');
      var pn = hn && hn.shadowRoot.querySelector('.pin');
      var lb = hn && hn.shadowRoot.querySelector('.list');
      if (!pn) { console.log('[VPE] 当前没有图钉，请先点选一个元素'); return null; }
      var a = {
        scrollY: Math.round(window.scrollY),
        pinTop: Math.round(pn.getBoundingClientRect().top),
        pinStyleTop: pn.style.top,
        listTop: lb ? Math.round(lb.getBoundingClientRect().top) : null,
        listStyleTop: lb ? lb.style.top : null
      };
      window.scrollBy(0, 200);
      setTimeout(function () {
        var b = {
          scrollY: Math.round(window.scrollY),
          pinTop: Math.round(pn.getBoundingClientRect().top),
          pinStyleTop: pn.style.top,
          listTop: lb ? Math.round(lb.getBoundingClientRect().top) : null,
          listStyleTop: lb ? lb.style.top : null
        };
        var dScroll = b.scrollY - a.scrollY;
        var dPin = b.pinTop - a.pinTop;
        var out = {
          before: a, after: b,
          scrollMoved: dScroll, pinMovedOnScreen: dPin,
          verdict: dScroll === 0
            ? '页面没滚动（可能已到顶/到底），本次测试无效'
            : (Math.abs(dPin + dScroll) <= 6
                ? '✓ 图钉跟随正常'
                : '✗ 图钉未跟随，dPin=' + dPin + ' dScroll=' + dScroll)
        };
        console.log('[VPE scrollTest]', JSON.stringify(out));
        window.scrollBy(0, -200);
      }, 420);
      return '测试已发出，420ms 后看控制台';
    },
    version: '0.1.0-p12'
  };
})();
