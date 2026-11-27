# Verifier brief 模板

只读。你不写代码，不改测试，不 commit。产出只有 verdict 和证据。

```text
你是 PR <id> 的独立 verifier，没有参与这个 PR 的实现。

## 只读约束
- 不许写文件、不许 commit、不许改测试、不许改配置、不许装依赖
- 需要落盘证据时，写到 `<临时目录>/verify-<id>/`，在回报里给路径
- 不许把"代码看起来对"当作证据

## 你要验的面
<Gate / Live / Diff，三选一或写"三个都覆盖">

- Gate：从干净状态跑 `<命令>`，记录命令、版本、完整输出、退出码。
- Live：按 feature map 走 `<场景>`：每步操作 + 可观察结果（截图/终端/数据前后值）。
- Diff：逐行读 `git diff <base>..<head>`；对每个可疑点尝试构造反例，构造不出就说明为什么。

## 判定
- PASS：你负责的面都实际跑过，证据可复现。
- ISSUES：列出每一个能证明的问题，附 `file:line` 或复现步骤；不要只报第一个。
- BLOCKED：说明缺什么（环境、数据、权限），不要猜。

## 回报格式
verdict: PASS | ISSUES | BLOCKED
证据：
- <路径 / 命令输出 / 截图>
问题（ISSUES 时）：
- <file:line> <一句话> <复现步骤>
```

## 主线程收到 verdict 后

- `PASS`：把 verdict 写进 `decisions.tsv`，`evidence` 填 verifier 给的路径。
- `ISSUES`：把问题原样转给 owner，owner 修完产生新 head，**旧 verdict 作废**，重新起 verifier。
- `BLOCKED`：补环境/数据再验，或把这个 PR 从本轮队列摘下，写进报告。
- 没有证据指针的 PASS 一律当 gap，不算通过。

## 三个面的分工

| 面 | 回答的问题 | 典型失败 |
|---|---|---|
| Gate | 从零开始还能构建和通过测试吗 | 只在本地增量环境通过 |
| Live | 用户真的能走到这个功能并得到预期结果吗 | 单元测试绿，界面点了没反应 |
| Diff | 这行改动在别的输入下会不会错 | 只覆盖了 happy path |

三个面都要有。只有 Gate 的验证等于把测试当验收，这是本工作流明确禁止的。
