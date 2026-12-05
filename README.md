# DSH 回档 · dsh-timewarp

**简体中文** · [English](README.en.md)

给 **DeepSeek Harness** 用的「全量快照 + 一键回档」插件。

每小时自动存一份完整状态。进程崩了、文件改坏了、更新把配置弄乱了——选一个时间点，回到过去。

> **v0.1.5 Beta**：功能可用，接口与界面仍可能调整。遇到问题请开 issue。

npm：[`dsh-timewarp@beta`](https://www.npmjs.com/package/dsh-timewarp) · 安装：`dsh plugin --profile desktop add dsh-timewarp@beta`

![概览](docs/overview.zh.png)

## 为什么不是普通备份

普通备份是「每次复制一份」，一小时一份很快就会把磁盘吃满。这里换了个做法：

- **内容寻址**：每个文件按 sha256 存成一个对象，**同样的内容只存一份**。所以「每小时一份全量」不等于「体积乘以份数」。
- **快路径**：文件大小和修改时间都没变，就直接复用上一份的哈希，不重新读盘。第二份起通常只要几秒。
- **一次快照，多处覆盖**：DSH 主目录（会话、插件、配置）加上你勾选的工作区，一起进同一份快照。

## 功能

| | |
|---|---|
| **全量快照** | 手动 / 每小时 / 退出时自动 |
| **一键回档** | 先预检（只读），告诉你将写入多少、多少已一致、会删多少 |
| **恢复前快照** | 每次恢复前自动先拍一份，回错了还能再回来 |
| **内容去重** | 一份内容只存一次，快照之间共享对象 |
| **保留策略** | 最新两份 + 前一天最后一份 + 手动钉住 ≤3 份 |
| **手动快照永久保留** | 你亲手点的那一份永远不会被自动清理 |
| **异常退出识别** | 下次启动提示「上次没有正常退出」并可直接恢复 |
| **退出兜底** | 关窗口时若距上次快照超过 15 分钟，独立进程补一份 |
| **6 套配色 + 字号调节 + 中英文切换** | 跟着主题走，选择会记住 |
| **独立救援程序** | DSH 打不开时也能回档（见下） |

## 安装

**环境要求**：DSH ≥ 0.2.2-rc.1，Node ≥ 22。

从 npm 安装（推荐）：

```bash
dsh plugin --profile desktop add dsh-timewarp@beta
```

`dsh plugin` 会把参数原样转给 profile 目录里的 pnpm，所以也可以用 `npm` / `pnpm` 自己装：

```bash
npm install dsh-timewarp@beta
```

> 当前是 **v0.1.5 Beta**，属于预发布版本，必须带 `@beta` 标签（或写死 `dsh-timewarp@0.1.5-beta`）。不带标签时 pnpm 会去要 `latest`，而 `latest` 还停在 0.1.3-beta。

从源码链接（开发用）：

```bash
git clone https://github.com/L1daye/dsh-timewarp.git
dsh plugin --profile desktop add link:<仓库路径>
```

安装后重启 DSH。

## 第一次使用

1. 打开会话视图顶部的 **「回溯」** 标签（`对话 / 轨迹 / … / 回溯`）。
2. 概览页会提示「开始第一次全量快照？」——确认后开始。
3. 第一次会把 DSH 主目录和勾选的工作区完整读一遍，视文件量可能要几分钟；之后每小时只读变化的部分。
4. 想立刻拍一份随时点「立即快照」。

## 界面

![快照页：全部快照、分类筛选、钉住与删除](docs/snapshots.zh.png)

*快照页：每份快照的文件数、体积、耗时都直接列出来，可按自动 / 退出 / 手动筛选，钉住的那份不会被自动清理。*

![回溯页：选快照 → 预检 → 执行](docs/restore.zh.png)

*回溯页：三步走完。先选时间点，预检只读，确认后才写回文件。*

| 页面 | 内容 |
|---|---|
| **概览** | 最近一份、占用、下次自动时间，以及「立即快照 / 去回溯 / 设置」 |
| **快照** | 全部快照，可按类型筛选、钉住、删除、看目录明细 |
| **回溯** | 选快照 → 预检 → 执行，带进度 |
| **日历** | 按天翻历史，有手动快照的日子会标出来 |
| **设置** | 自动间隔、保留、配额、配色、字体、语言、工作区、存储位置 |

**配色和语言**在左下侧栏切换，**字号**在设置页调整。三者都会记住，重启后仍然生效。

## 独立救援程序（DSH 打不开时）

如果 DSH 起不来，用这个：原生 Windows 窗口，自带运行时，**目标机不需要 Node / .NET / 浏览器**。

**它不需要安装**：整个目录解压即用，双击 `Timewarp-Rescue.exe` 就跑；不写注册表、不创建桌面快捷方式、不在系统里留任何东西。删掉目录就是卸载。

**程序在哪：**

| 场景 | 位置 |
|---|---|
| 从 GitHub Releases 下载 | 解压后 `Timewarp-Rescue.exe` 就在文件夹根目录，旁边的 `server/` 不要拆开 |
| 源码仓库 / 自己构建 | `dist/Timewarp-Rescue/Timewarp-Rescue.exe`（由 `node scripts/build-rescue-appall.mjs` 生成） |
| npm 安装的插件 | **不含救援程序**。`dsh plugin add` 只装插件本体，救援程序要单独从 Releases 下载 |

1. 从 [Releases](https://github.com/L1daye/dsh-timewarp/releases) 下载 `Timewarp-Rescue` 目录。
2. 双击 `Timewarp-Rescue.exe`。
3. 它读取 `%USERPROFILE%\.dsh\timewarp`（也可用 `--store <路径>` 指定）。
4. 选快照 → 恢复。救援场景不拍「恢复前」快照。

界面和 DSH 里那一页是同一份代码，配色、字号、语言切换都一样。

## 回档是怎么工作的

1. **选快照**：在「回溯」页挑一个时间点。
2. **预检**：只读，不写磁盘。告诉你将写入多少文件、多少已经一致、是否要删除多余文件。
3. **执行**：默认会先自动拍一份「恢复前」快照，再写回文件。
4. **重启 DSH** 生效。

> 默认**不会**删除快照之后新建的文件。如果你要的是真正意义上的「时间回溯」（连新文件也消失），在设置里打开「恢复时删除多余文件」——这个开关有风险，默认关闭。

被占用的文件会收集到 `pending-restore.json`，重启 DSH 后再恢复一次即可。

## 存储

默认在 `<DSH_HOME>/timewarp`（通常是 `%USERPROFILE%\.dsh\timewarp`），可以在设置页迁移到空间更大的盘。

```
<DSH_HOME>/timewarp/
  packs/<快照id>.pack             新对象打包文件（一份快照一个）
  packs/<快照id>.json             pack 索引（hash → offset/length）
  objects/<前2位>/<sha256>        旧版对象文件（保留兼容读取）
  snapshots/<id>/snapshot.json    快照元数据
  snapshots/<id>/<root>.jsonl.gz  每个根一份清单
  settings.json  state.json  logs/timewarp.log
```

新版快照把新增内容写进 pack 文件，减少小文件创建开销；旧的对象目录仍可正常恢复。

**占多少空间**：对象库只随「内容变化量」增长，不随快照份数线性增长。概览页会显示当前占用和配额。

## 保留策略

- 最新 **2** 份
- 前一天最后一份（兜底）
- 手动钉住的最多 **3** 份
- **所有手动快照永久保留**，只有你自己删才会消失

其余旧快照在下一轮 GC 时清掉。

## 从 npm 安装之后

`dsh plugin --profile desktop add` 本质是往 `<profile>/package.json` 里写一条依赖。装完可以这样确认：

```bash
npm view dsh-timewarp version --registry https://registry.npmjs.org
dsh plugin --profile desktop why dsh-timewarp
```

插件目录在 `<DSH_HOME>/profiles/desktop/node_modules/dsh-timewarp`，卸载时连同依赖一起清掉。

## 常见问题

**第一次快照很慢？**
会完整扫描 DSH 主目录和所有勾选的工作区，文件多的话要几分钟。之后再拍只读变化，快很多。

**会拖慢电脑吗？**
快照是顺序低优先级读取，且只在「大小或修改时间变了」时才读文件内容。平时不占 CPU。

**恢复完为什么看起来没变化？**
需要 **重启 DSH**。面板本身不会热重载宿主。

**杀毒软件报警？**
救援程序是自包含的 .NET 目录发布，未签名，部分杀软会提示。加白名单即可。

**怎么彻底卸载？**

```bash
dsh plugin --profile desktop remove dsh-timewarp
```

然后手动删除 `<DSH_HOME>/timewarp`（这会永久删除所有快照）。

## 开发

```bash
npm install
node build.mjs                       # 构建面板 client.js
node build-preview.mjs               # 构建预览产物
node scripts/build-rescue-appall.mjs # 构建救援程序 dist/Timewarp-Rescue
```

回归测试（只使用临时目录，不会碰真实存档）：

```bash
node test/engine.test.mjs
node test/host.test.mjs
node test/worker.test.mjs
node test/guard.test.mjs
node test/rescue.test.mjs
```

## 许可

[MIT](LICENSE)
