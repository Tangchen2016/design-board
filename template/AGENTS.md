# 设计稿目录 · 给 Agent 的说明

这是 Design Board 的设计稿数据目录（存储在 `design-board.db` SQLite 库中）。**不要直接读写数据库或目录里的文件**：用 `dboard` 命令操作 Design Board app（跑 `dboard` 看用法）。app 会先校验再事务写入，记入历史，用户能看到是谁改了什么并一键撤销；直接改文件会绕过这些。

装了 design-board skill 的 Agent 照 skill 做即可。
