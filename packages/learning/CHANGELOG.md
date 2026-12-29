# then-later-learning 变更记录 / Changelog

## [0.1.1] - 2026-12-30

- 修了几处会算错或丢结果的：先后选过不同的几条时，被后来顶掉的那次不再复活；`read()` 交回同号的两条经历时，不再谁排最后听谁的，标着 `duplicateOf` 的略过，分不清的只停用这个编号，别的照常；分数差得太悬殊时不再硬比。
  Fixed cases that counted wrongly or lost a result: a choice replaced by a later one no longer comes back; two entries with the same id from `read()` are no longer settled by whichever comes last: copies marked `duplicateOf` are skipped, and an id that is still ambiguous is set aside on its own; scores too far apart are no longer compared.
- 报结果漏了 `target`，这一问还留着，可以补报。没配 `messageId` 的实例不再把别人等着的引用收走。补报得太晚、这一问已经清掉的，返回 `too-late`，不再给一张没用的收据。
  Leaving out `target` keeps the question open so you can report again. An instance without `messageId` no longer uses up a quote another one is waiting for. Reporting so late that the question has been cleared returns `too-late` instead of a receipt that leads nowhere.
- `ask()` 遇到读不了代号的错误对象，也不再抛出来。账号、会话号可以传数字。
  `ask()` no longer throws when the error it met has an unreadable code. Account and conversation ids may be numbers.
- 说明里的例子每段都能单独跑，写清了哪些情况它管不到。
  Every example in the README now runs on its own, and the limits are spelled out.
- 模拟最后一组以前写成「搜索越来越准」，说错了：搜索没换，换的是那个人有多听它排的先后。数字没变，说明改准了。
  The last simulation group was described as “better and better search”. That was wrong: the search stays the same, and the person follows its order more and more. The numbers are unchanged.

## [0.1.0] - 2026-12-28

第一版，实验。
First release, experimental.

- `createLearner`：看对方自己接着做了、选了、引用了哪一条，学两条差不多的旧事先给哪条。默认只旁观。
  Watches which memory people pick back up, choose or quote on their own, and learns which of two similar ones goes first. Watches only by default.
- `then-later-learning/node`：`sqliteStore` 把学到的存成一个 SQLite 文件，要 Node.js 22.13 或更新；`folderStamp` 看记忆目录变没变。
  `sqliteStore` keeps what it learned in one SQLite file and needs Node.js 22.13 or later; `folderStamp` tells whether the memory folder has changed.
