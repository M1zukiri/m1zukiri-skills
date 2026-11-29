# 母版与工具

## 一、PPTX 母版

文件：`templates/华中科技大学-演示文稿母版.pptx`，16:9（13.33 × 7.5 in），11 个版式（1 个空白 + 10 个规范版式）。

版式层只放骨架（色块、辅助图形、页眉页脚、标题占位符），示例文字在幻灯片层。因此新建页直接得到规范版式，复制示例页可以直接改字。

| 版式 | 骨架要点 |
|---|---|
| 01 封面 | 上 4.62 in 红块；白色水纹与暗红水纹；右上反白组合 3.3 in；白色细分隔线；底部南一楼宽幅线稿（10% 透明） |
| 02 目录 | 「目录」红字 44 pt + 红线；2.28–6.28 in 红色横带；带内白色校史馆线稿（26% 透明） |
| 03 章节过渡 | 左 7.35 in 红块；右上红色水纹；白色短线；标题 32 pt |
| 04 正文单栏 | 页眉章节名 + 标题 30 pt + 红色短线 + 页脚线 + 页码 |
| 05 图文页 | 左正文框 + 右虚线图片占位框（5.52 × 3.6 in，比例约 3:2） |
| 06 两栏对比 | 两条 1 pt 灰色分隔线 + 两个正文占位符 |
| 07 关键数据 | 三个卡片位（浅灰底 + 顶部色条），数字 54 pt Spectral |
| 08 表格页 | 标题下留出表格区，示例表在幻灯片层 |
| 09 引用金句 | 整版华科蓝；白色水纹与山形；右上反白组合；白色 54 pt 居中；浅蓝短线 |
| 10 致谢封底 | 白色水纹与山形；右上彩色组合；红色 56 pt；红线 + 校名 |

字体：标题 `Source Han Serif CN`，正文 `HarmonyOS Sans SC`，英文数字 `Spectral`。字号已写进占位符，改字号时整段替换，不要只改一部分 run。

> 占位符克隆后不带字符格式，母版里已为每个占位符显式写入字号/颜色/字体与去项目符号设置；新建页若出现黑字 40 pt 带项目符号，说明该页没有套用本母版的版式。

## 二、DOCX 母版

文件：`templates/华中科技大学-文档母版.docx`，A4 纵向，上下 2.54 / 2.2 cm，左右 2.8 cm，三个节：

1. 封面 —— 无页眉页脚；红块为 1×1 表格单元格底纹（`#D20B17`），高 10.4 cm。
2. 目录 —— 罗马数字页码；TOC 域，更新后生成条目。
3. 正文 —— 阿拉伯数字页码从 1 起；页眉为无边框两列表格 + 红线。

样式表：

| 样式 | 字体 | 字号 | 颜色 | 说明 |
|---|---|---|---|---|
| 正文（Normal） | 鸿蒙黑体 | 10.5 pt | `#212121` | 首行缩进 2 字符，1.5 倍行距，段后 6 pt |
| 标题 1 | 思源宋体 | 22 pt | `#D20B17` | 段前 26 pt，段后 12 pt |
| 标题 2 | 思源宋体 | 16 pt | `#004B84` | 段前 18 pt，段后 8 pt |
| 标题 3 | 思源宋体 | 13 pt | `#212121` | 段前 12 pt，段后 6 pt |
| 图注 | 鸿蒙黑体 | 9 pt | `#575757` | 居中，图片与表格题注共用 |
| 引文 | 鸿蒙黑体 | 10.5 pt | `#575757` | 左缩进 0.8 cm，左侧红竖线 |
| 项目符号 / 编号 | 鸿蒙黑体 | 10.5 pt | `#212121` | — |

目录条目样式（TOC 1/2/3）已写入文档，点线前导、右对齐到版心右边界。

## 三、工具脚本

全部在 `tools/`，均带创建时间注释，可重复运行（幂等）。

| 脚本 | 作用 |
|---|---|
| `extract_assets.py` | 从 5 个素材 zip 提取 107 个 PNG 到 `assets/`，写 `assets/manifest.json` |
| `install_fonts.py` | 把鸿蒙黑体、思源宋体、Spectral 装到用户字体目录并写注册表 |
| `build_pptx.py` | 生成 PPTX 母版 |
| `build_docx.py` | 生成 DOCX 母版 |
| `export_pptx_png.py` | 用 PowerPoint COM 把 PPTX 逐页导出 PNG |
| `export_docx_png.py` | 用 Word COM 更新域、导出 PDF 再渲染 PNG |
| `audit_pptx.py` | 打印各版式形状的位置尺寸，标出越界 |
| `gen_skill_assets.py` | 由 manifest 生成 `references/assets.md` |

重新生成全部产出：

```powershell
$py = "***REMOVED***\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py tools\extract_assets.py
& $py tools\install_fonts.py
& $py tools\build_pptx.py
& $py tools\build_docx.py
& $py tools\gen_skill_assets.py
```

## 四、字体依赖

| 字族 | 文件 | 用途 |
|---|---|---|
| 思源宋体 CN | ExtraLight / Light / Regular / Medium / SemiBold / Bold / Heavy（OTF） | 标题、二级机构中文名 |
| Spectral | 14 款 TTF | 英文校名、数字、页码 |
| 鸿蒙黑体 | Thin / Light / Regular / Medium / Bold / Black（TTF） | 正文、标签 |

字体包在仓库根目录；`install_fonts.py` 会把它们装进 `%LOCALAPPDATA%\Microsoft\Windows\Fonts`。

已知限制：部分 Windows 环境对用户级安装的 OTF 不枚举（本机实测思源宋体装入了注册表但 PowerPoint / Word 仍回退到系统黑体）。中文为等宽字形，字号相同则占位相同，不会因此跑版；其余字族（鸿蒙黑体、Spectral）安装正常。需要严格还原标题字形时，把 OTF 复制到 `C:\Windows\Fonts` 并导入 HKLM 注册项。
