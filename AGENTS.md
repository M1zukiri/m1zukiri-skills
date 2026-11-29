# AGENTS.md · m1zukiri-skills

<!-- profile
modes: -
stacks: -
platforms: windows
domains: -
contexts: -
-->

个人 skill 与 Agent 环境配置的公开仓库：自建 skills、外部 skills 登记清单、Agent 配置模板。
仓库无全局构建与测试，改动主体是 Markdown / YAML / JSON 模板。

**行为规范正文在 `agents/AGENTS.md`**：那是分发到本机各 Agent 环境（`~/.dsh`、`~/.omp/agent`）
的全局规范源，由 `agents/sync.ps1` 负责同步。**本文件（仓库根 `AGENTS.md`）只记仓库维护规则**，
在仓库内工作时以本文件为准；`agents/AGENTS.md` 不是本目录的维护规则，不要往里写仓库约定。

## 开工前必读

本仓库有 `.ps1` 脚本（`agents/check-public.ps1`、`agents/sync.ps1`），Windows 平台约束（BOM、控制台编码、
启动脚本 ASCII）见全局规范 `agents/AGENTS.md` §13。

`modes` / `stacks` / `domains` / `contexts` 均为 `-`：没有代码、没有构建，三种活动模式都不成立。

## 仓库定位与目录

| 路径 | 作用 | 规则 |
| --- | --- | --- |
| `skills/` | 自建（原创）skills，目录名即 skill 名 | 唯一允许镜像进仓库的 skill 来源 |
| `EXTERNAL_SKILLS.md` | 外部 skills 清单 | 只登记不镜像 |
| `agents/AGENTS.md` | 全局行为规范正文（分发源） | 改行为规范改这里，再跑 `agents/sync.ps1` |
| `agents/profiles/` | 跨项目知识库，不参与自动加载 | 只写踩过坑且有证据的内容；`local/projects.txt` 记本机项目清单，已 gitignore |
| `agents/check-public.ps1` | 公开前敏感信息扫描 | 提交前执行，命中即失败 |
| `agents/sync.ps1` | 分发全局规范到各 Agent 环境 | 分发后校验逐字节一致 |
| `agents/config/config.yml` | OMP 代理配置模板 | 不含凭据 |
| `agents/config/settings.template.json` | 配置模板 | 仅占位符，不含真实路径 |
| `README.md` | 使用说明与自建 skills 表 | 增删 skill 时同步 |

当前自建 skills：`rhizome`（搜索纪律）、`colorful-palette`（含 `references/` 数据）、
`gbt7714-citation`（含 `scripts/`）、`visual-page-editor`（含 `assets/`、`references/`、`scripts/`）、
`courseware-annotator`（含 `assets/`、`references/`、`scripts/`）、`meeting-transcript-correction`
（含 `references/`、`scripts/`、`evals/`）、`hust-vi-design`（含 `assets/`、`templates/`、`scripts/`，
107 个素材、约 31 MB，仓库体积的主要来源）、`alas-ctrl`（含 `references/`、`scripts/`、`evals/`，
运行时状态写 `state/`，已 gitignore）、`conversation-import-to-dsh`（含 `references/`、`scripts/`）、
`agents-profile`（含 `references/`、`scripts/`）、`poteto`（含 `references/`、`scripts/`）。

## 自建 skill 规范

- 一目录一 skill，目录名即 skill 名，kebab-case 小写英文。
- 必须含 `SKILL.md`，frontmatter 至少两个字段：
  - `name`：与目录名一致。
  - `description`：含触发词，并说明**何时不应触发**（如 rhizome 要求只在用户点名时加载）。
  - 可选 `compatibility`（示例：「需要 web 搜索能力」）。
- 数据、参考文件与辅助脚本放在 skill 目录内的子目录（`references/`、`evals/`、`scripts/`、
  `assets/`），不进仓库根目录。
- 新增或修改 skill 后同步更新 `README.md` 的「自建 skills」表。

## 外部 skill 清单规范

- **只登记，不镜像**：外部 skill 本体及其文件不进本仓库，只记名称、用途、安装地址、许可证。
- 按来源分组，每组一张表；增减条目时同步更新。

## 配置同步

- **行为规范**：以本仓库 `agents/AGENTS.md` 为唯一权威。更新后提交推送，再跑 `agents/sync.ps1`
  分发到本机副本（`~/.dsh`、`~/.omp/agent`），逐字节一致。`m1zukiri-profiles-md` 的
  `global/AGENTS.md` 不是权威、内容已分叉，不要从它同步。
- **自建 skills 与工具配置模板**：同步集在本仓库 `skills/` 与 `agents/config/`。
- **项目内联区**：`agents/sync.ps1` 分发全局规范后，按 `agents/profiles/local/projects.txt`
  逐个 `sync` 刷新项目内联区，再跑 `check --all`；任一步失败则退出码非零。
- `agents/config/` 只允许模板与脱敏配置；`settings.template.json` 必须保留 `shellPath`
  占位符，真实 `settings.json` 永不入库。
- 新增敏感文件类型时，**先补 `.gitignore` 再 `git add`**（`git add` 前检查 `.gitignore` 是
  global 的要求，先补后加是本仓库的执行顺序）。

## 项目特有的坑

- **同步集曾有三处互相矛盾的说法**（2026-10-20）：旧仓库 `agent-bootstrap` 声明同步集含
  `install.sh` / `install.ps1` / `extensions`，本仓库声明 `agents/`，profiles 仓库声明
  `global/`。裁定后：行为规范看 profiles 仓库，skills 与工具配置看本仓库。旧仓库的处置记在
  `NOTES.md` 待决，不要在本文件里写死。
- **`settings.template.json` 是模板不是配置**：往里写真实路径或 key，会被同步到所有 Agent
  环境，且下一次复制会把真实值带回来。
- **`agents/config/` 与 `agent-bootstrap/config/` 有同名同哈希副本**：迁移已开始、旧副本未删；
  改配置模板只改本仓库这一份，旧副本会误导人。

## 其他文档

| 文档 | 读取时机 |
| --- | --- |
| `NOTES.md` | 待决事项与同步集历史结论 |
| `agents/AGENTS.md` | 全局行为规范正文；仓库内工作时以根 `AGENTS.md` 为准 |

