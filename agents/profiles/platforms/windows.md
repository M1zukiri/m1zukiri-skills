---
name: platforms/windows
inline-when:
  any:
    - has-file: "**/*.ps1"
    - has-file: "**/*.bat"
    - has-file: "**/*.cmd"
    - project-flag: windows
exclude-when:
  any:
    - project-flag: linux-only
last-verified: 2026-11-29
---

# platforms/windows

内容已并入全局基线 `agents/AGENTS.md` 第 13 节「Windows 平台约束」。全局规范在每个会话都加载，
不再逐项目内联。

保留本文件只为让 `platforms: windows` 声明继续解析；本文件没有可内联的锚点，`add` 不会写入任何内容。
