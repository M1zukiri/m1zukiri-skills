# 二级机构标识组合

二级机构（学院、研究中心、附属单位）没有现成素材文件，按《视觉标识使用规范》A-4-2 现场排。

## 一、排版规则（规范条文）

| 项 | 规定 |
|---|---|
| 中文名称 | 思源宋体，字重 **Heavy**；字间距按整体美观调整 |
| 英文名称 | 字母全大写，Spectral **Bold**，字间距 **-60**（即 -0.06 em），水平压缩 **90%** |
| 颜色 | 优先取规范中的红、蓝、灰，或黑、白 |
| 与校徽的组合 | 校徽与校名标准字作为整体使用，不得拆散、变形 |
| 涉外活动 | 必须保留校徽 + 校名，不得只放二级机构标志 |
| 长名称 | 中文 6 字以上调整字间距使两端对齐；英文比中文长时等比例缩小到等长 |

## 二、生成器

```powershell
$py = "***REMOVED***\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py scripts/make_org_lockup.py `
    --zh "人工智能与自动化学院" `
    --en "School of Artificial Intelligence and Automation" `
    --mode two-line --color color --width 4000 --out out/ai.png
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `--zh` | 必填 | 机构中文全称，不带「华中科技大学」前缀 |
| `--en` | 可空 | 机构英文全称；留空则不排英文行 |
| `--mode` | `horizontal` / `two-line` | 名称 6 字以内用 horizontal；9 字以上用 two-line |
| `--color` | `color` `red` `blue` `black` `gray` `white` | `color` 为校徽彩色 + 文字校色；其余为整体单色 |
| `--width` | 像素 | 默认 4000；按用途取 2000（网页）／4000（印刷） |
| `--out` | 路径 | 透明底 PNG |

依赖：`assets/emblem/emblem-color.png`、`assets/wordmark/cn-horizontal-color.png`、`assets/wordmark/en-horizontal-color.png`，以及本机字体目录里的 `SourceHanSerifCN-Heavy.otf`、`Spectral-Bold.ttf`。缺字体时会抛 `OSError`，先跑 `install_fonts.py`。

## 三、比例常量

全部以校徽高度为 1.0：

| 常量 | 值 | 含义 |
|---|---|---|
| `ZH_H` | 0.60 | 机构名中文字面高（毛体校名 bbox 为 0.74，但字面留白多，0.60 才视觉等高） |
| `EN_H` | 0.082 | 机构名英文高度，对齐校名英文的 0.096 偏小一档 |
| `EN_GAP` | 0.030 | 中英文行距 |
| `GAP_EMBLEM` | 0.22 | 校徽与文字块间距 |
| `GAP_RULE` | 0.30 | 竖线两侧间距（左右等距） |
| `RULE_W` / `RULE_H` | 0.014 / 0.52 | 竖线宽与高 |
| `TRACKING_EN` | -0.06 | 英文字间距（规范 -60/1000） |
| `SQUEEZE_EN` | 0.90 | 英文水平压缩 |

四周留白 = 0.06 × 校徽高，导出图四周透明，可直接贴到任何底色上。

## 四、示例

- `examples/org-lockup-horizontal.png`：同济医学院，横向三栏（校徽｜校名｜机构名）
- `examples/org-lockup-two-line.png`：人工智能与自动化学院，校名在上一行、机构名在下一行
- `examples/org-lockup-red.png`：华科红单色版

## 五、生成器不覆盖的情况

- **竖式组合**（A-4-2-4）：竖排是逐字正立、英文随行旋转 90°，生成器只做横排；竖式请在 Illustrator 里用素材手工排。
- **与其他机构并列**（A-4-2-6，校徽｜校名｜竖线｜A 机构｜B 机构）：生成器只处理单个机构，多机构并列需二次拼合。
- **已制定自身标准的二级机构**（如同济医学院）：按规范「不得只使用二级机构标志」的要求，仍以校徽 + 校名为主体，机构名作为第三条。
