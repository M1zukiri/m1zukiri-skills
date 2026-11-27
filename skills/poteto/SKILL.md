---
name: poteto
description: >-
  把一个大任务拆成多个独立交付单元（PR）：一个 owner agent 写一个单元，由没写过该单元的只读 verifier 跑证据并给出 PASS / ISSUES / BLOCKED，只有连续 PASS 的单元才按依赖顺序串行合并，全程写 decision log 让漂移显形。用于用户要求“多 agent 并行”“复现 Lauren Tan / pstack 工作流”“按 PR 队列交付”“owner + verifier 分工”，或一个改动需要 3 个以上独立单元、需要无人值守推进时。一句话能说清的小改动不要用。
---

# 多 Agent 交付流水线

复现自 Lauren Tan（@poteto，SpaceXAI）公开的 pstack 工作流，按本机 DSH 工具改写。原文见 `https://github.com/cursor/plugins/tree/main/pstack`。名字取自她的 handle，pstack 里的入口叫 `/poteto-mode`。

## 一句话

把“信任”从 agent 的自述，转移到**没写过这段代码的 agent 跑出来的证据**。

## 何时用

- 任务能切成可独立验证的交付单元；≥3 个时并行，只有 1–2 个时单 PR 跑（不并行，但 owner/verifier 分离不变）
- 单元之间写集基本不重叠，可以并行
- 有可驱动的真实产物：能跑的命令、能点的界面、能读的数据
- 需要无人值守推进几小时

## 何时不用

- 一句话能说清的小改动
- 没有可验证产物，只能靠“看起来对”
- 不可拆分，或拆完单元互相依赖到无法独立验收
- 用户要的是探索，不是交付

判断不准时问一句：「这个要不要按 PR 队列跑？会多花一点前期时间。」

## 七条纪律

1. **写的人不验。** 一个 PR 的 verdict 只能由没写过该 PR 的 agent 给出。作者自检、CI 绿、测试通过，都不算 verdict。
2. **一个 PR 一个 owner。** 所有 owner 从 trunk 拉，不 stack；PR 之间只在依赖图声明的地方等待。
3. **verdict 三态。** PASS / ISSUES / BLOCKED。缺证据记 gap，gap 不算 PASS。
4. **合并串行。** 从依赖图底部往上，遇到第一个非 PASS 就停；只合并连续 PASS 的一段，一次一个。
5. **计划是交付物。** root 先交计划文件，人批准后才开工；执行中改计划要留一行记录。
6. **漂移 = 记录缺口。** 每轮检查：有没有该出现的结果没出现、有没有 agent 没登记。少一条就按漂移处理，不按“它说它在跑”处理。
7. **不为宣布胜利放宽谓词。** 谓词没满足就是没完成；卡住了换方法，不换标准。

## 五个阶段

### Phase 0 · 立契约（人 + root，10 分钟）

和用户确认四件事，写进计划文件顶部：

- **目标**：一句话。
- **done 谓词**：3–5 条，每条都能跑出真假。例：`pytest 全绿`、`旧 API 调用点为 0`、`首屏 < 1.5s`、`三种场景截图无差异`。
- **权限**：能碰哪些目录/分支；明确不能 deploy、删数据、force-push 共享分支、对外发消息。
- **逃生舱**：什么情况下停下写报告（同一操作连续两次失败、连续两轮无新证据、改动量超过计划一倍）。

反例：`做 4 小时`、`尽量做好`、`迁移完成`。这些都不是谓词。

root 先把四条复述一遍给用户确认，确认后写一行 `phase=contract` 的 decision log。若用户愿意把契约和计划一起谈，Phase 1 结束后一次批准即可，不要为流程多要一次会。

### Phase 1 · 侦察与计划（root 单独做，不 spawn）

1. 读代码/数据，量清楚规模：多少文件、多少调用点、哪些是阻塞。
2. 切 PR：一个 PR = 一个可独立验证的改动 + 自己的证据。PR 编号按预期合并顺序编（`audit_log.py` 按编号判断连续 PASS 段）。切不动说明任务还没理解透，回 Phase 0。
3. 写依赖图：哪些 PR 独立从 trunk 拉、哪些等谁、每个 PR 允许碰哪些文件（写集必须不重叠）。
4. 每个 PR 写三个框：
   - **unit**：单元测试/构建/静态检查，命令是什么。
   - **live**：驱动真实产物，具体场景 + 通过条件。
   - **perf**：指标、探针、先测基线、失败阈值；不适用写 `n/a: 理由`。
5. 写成 `docs/plan-<slug>.md`（骨架见 `references/plan-template.md`），交给用户批准。

**人没批准，不 spawn 任何 owner。**

### Phase 2 · 并行实现（每 PR 一个 owner）

- 每个 PR 一个 `subagent`，独立 context；同一消息里并行发起。
- 每个 owner 一个独立工作区：`git worktree add ../<slug>-pr<id> -b pr/<id>`；没有 git 就复制一份目录。
- brief 必须自包含：目标、范围（文件清单）、数据形状、验收三框、回报格式。模板见 `references/owner-brief.md`。
- owner 不许改范围外的文件，不许合并，不许给自己出 verdict，不许 spawn 新的 owner（要拆就回报 root）。
- 回报四行：改了什么、证据在哪、三框状态、未决问题。

### Phase 3 · 独立验证（每 PR 2–3 个 verifier）

- verifier 必须是没参与该 PR 实现的 `subagent`，只读。
- 三个面各一个（可合并到 1–2 个 agent，但三个面都要覆盖）：
  - **Gate**：从干净状态跑构建/测试/lint，记录命令与输出。
  - **Live**：按 feature map 驱动真实产物，走用户路径，截图/录屏/终端记录。
  - **Diff**：逐行读改动，找反例；能构造失败就构造。
- brief 模板见 `references/verifier-brief.md`。明确写：不许写文件、不许 commit、不许改测试。
- 只读指不改源码、不改测试、不改配置；跑测试/构建产生的缓存与日志不算违规。
- 回报固定三态，每条附证据路径或 `file:line`。
- 缺证据 = gap，不算 PASS。

### Phase 4 · 串行合并（root）

1. 按依赖图从底往上，找连续 PASS 的最长一段。
2. 遇到第一个非 PASS 停：上面的 PR 全部等待，不得插队合并。
3. 合并前确认 verdict 对应当前 head：用 `git patch-id --stable` 对比出 verdict 时的 diff 与当前 diff，不一致就重验（小修一个 verifier，新行为/大 diff 全 swarm）。
4. 一次合并一个：`git merge --no-ff pr/<id>`；合并后重跑下一个 PR 的验证。
5. 没有 git 时，合并 = 把 owner 工作区的改动按文件复制回主目录；冲突以主目录当前内容为准并人工确认，`evidence` 写文件路径 + 快照哈希。
6. 每合并一个，写一行 decision log。

### Phase 5 · 审计与固化

- 用 `scripts/audit_log.py` 读 `decisions.tsv`：每个 PR 是否有有效 verdict、连续 PASS 段到哪、哪些行证据弱。
- 把这一轮反复纠正的错误写成 lint / 测试 / check，而不是写进下一次的提示词。
- 给用户一页：落地了什么、丢弃了什么、谓词最终状态、还剩什么没验。

## 三种并行形状

按任务性质选，不按 agent 数量选：

| 形状 | 什么时候用 | 怎么做 |
|---|---|---|
| 分区 | 任务能切成互不重叠的片 | 每片一个 owner，最后汇总 |
| 竞速 | 设计未定，一次做错会锁死形状 | 同一 brief 给 2–3 个候选，各自 worktree，比较后选一个 |
| 对抗 | 改动风险高，需要找反例 | 同一 diff 给多个 verifier，只保留能复现的问题 |

## 本机工具映射

| pstack 概念 | 本机做法 |
|---|---|
| spawn owner | `subagent`，prompt 自包含，独立 context |
| 只读 verifier | `subagent`，prompt 第一段写“只读，不许写文件” |
| 独立 worktree | `git worktree add ../<slug>-pr<id> -b pr/<id>` |
| 计划 | `docs/plan-<slug>.md` + `todo_write` |
| decision log | 项目根 `decisions.tsv` |
| 漂移审计 | 每轮读 log；对比“计划里的 PR”与“日志里的行”，缺一即漂移 |
| 合并 | root 执行，owner/verifier 不碰共享分支 |

## 没有 git / 没有测试的项目

证据换成：文件快照 diff（改前/改后各存一份）、脚本输出、截图前后对比、数据表前后值。单元换成「一个能独立检查的产物」：一个模块、一份文档、一组实验。没有测试时，unit 框写可执行的检查命令（`py_compile`、`import`、`node --check`、schema 校验）；连检查都没有就写 `n/a: 理由`，由 live 兜底。没有 git 时合并按 Phase 4 第 5 条。纪律不变：写/验分离、三态 verdict、串行验收。

## 自查（交付前）

- 每个 PASS 是不是由一个没写过该 PR 的 agent 给出的？
- 有没有 verifier 只看了代码没跑真实路径？
- 并行 PR 的写集有没有重叠？
- 合并顺序是不是违反了依赖图？
- `decisions.tsv` 里有没有“没有证据指针”的 PASS 行？
- 谓词有没有在过程中被悄悄改松？

## 参考

- `references/plan-template.md`：计划文件骨架
- `references/owner-brief.md`：owner brief 模板
- `references/verifier-brief.md`：verifier brief 模板与回报格式
- `references/decision-log.md`：TSV 列定义与审计规则
- `scripts/audit_log.py`：日志审计脚本
