# then-later-learning 变更记录 / Changelog

## [Unreleased]

## [0.1.0] - 2026-12-28

第一版，实验。
First release, experimental.

- `createLearner`：看对方自己接着做了、选了、引用了哪一条，学两条差不多的旧事先给哪条。默认只旁观。
  Watches which memory people pick back up, choose or quote on their own, and learns which of two similar ones goes first. Watches only by default.
- `then-later-learning/node`：`sqliteStore` 把学到的存成一个 SQLite 文件，要 Node.js 22.13 或更新；`folderStamp` 看记忆目录变没变。
  `sqliteStore` keeps what it learned in one SQLite file and needs Node.js 22.13 or later; `folderStamp` tells whether the memory folder has changed.
