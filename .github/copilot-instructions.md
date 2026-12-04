# MusicFree 开发规则

规则统一写在仓库根目录的 [AGENTS.md](../AGENTS.md)，动手前先读它，这里不重复。

Copilot 专属补充：

- 代码审查用 `code-review` 自定义 agent（`.github/agents/code-review.agent.md`）。
- 多步任务用 `manage_todo_list` 跟踪进度；ObjC/ObjC++ 没有可用的 LSP，`get_errors` 报无错误不代表正确。
