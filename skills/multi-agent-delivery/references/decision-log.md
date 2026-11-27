# Decision log

项目根一个 TSV 文件 `decisions.tsv`，每行一个决策点。追加，不删；错了加一行覆盖，不改历史。

## 列

| 列 | 内容 |
|---|---|
| `ts` | ISO8601 时间，带时区 |
| `phase` | `start` / `contract` / `plan` / `pr-<id>` / `merge` / `audit` |
| `decision` | 选了什么、做了什么，一行 |
| `why` | 为什么，平实语言，不写术语标签 |
| `evidence` | 指针：commit、PR 号、`file:line`、截图/输出路径。不写段落 |
| `result` | `PASS` / `ISSUES` / `BLOCKED` / `tests green` / `reverted` / `open` |

## 示例

```tsv
ts	phase	decision	why	evidence	result
2026-11-27T10:00:00+08:00	plan	切成 3 个 PR，pr-101 独立	写集不重叠	docs/plan-x.md	open
2026-11-27T11:20:00+08:00	pr-101	实现 parser 迁移	按计划	commit a1b2c3d	PASS
2026-11-27T11:25:00+08:00	pr-101	verifier 跑了 Gate + Live	作者自检不算	verify-101/gate.log	PASS
2026-11-27T11:40:00+08:00	pr-102	verifier 发现边界条件漏判	真实路径复现	verify-102/repro.md	ISSUES
2026-11-27T12:10:00+08:00	pr-102	修完重验	新 head 旧 verdict 作废	commit d4e5f6a	PASS
2026-11-27T12:20:00+08:00	merge	合并 pr-101、pr-102	连续 PASS	git log --oneline	PASS
```

## 写行的时机

- 契约确认时（`phase=contract`，目标与谓词定稿）
- 计划批准、切分确定时
- 每个 owner 回报时（记录它的自报状态，标注这不是 verdict）
- 每个 verifier 出 verdict 时
- 每次合并、回滚、改计划时
- 每轮审计发现问题时

不记琐碎动作。记“岔路选了哪条、单元完成没有、为什么回滚”。

## 审计规则

1. 每个 PR 至少一行 verdict；没有 = gap。
2. 合并前，该 PR 最后一行必须是 `PASS`，且 `evidence` 非空。
3. `PASS` 但没有证据指针的行按无效处理。
4. 连续 PASS 段之外的 PR 不得合并。
5. 出现 `ISSUES` 后必须有一行修复记录，再出现新的 `PASS`。

## 什么时候提交

默认不提交（工作产物）。只有在需要别人复核这次运行、或跨会话交接时，才把 `decisions.tsv` 纳入版本控制。

## 审计脚本

```bash
python skills/multi-agent-delivery/scripts/audit_log.py decisions.tsv
```

输出每个 PR 的最后状态、连续 PASS 段、证据缺失行；有问题时退出码为 1。
