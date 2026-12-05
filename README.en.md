# DSH Timewarp · dsh-timewarp

[简体中文](README.md) · **English**

Full-snapshot, one-click rollback plugin for **DeepSeek Harness**. The product is called **DSH 回档** in the UI.

It saves a complete state every hour. A crashed process, a broken file, an update that scrambled your config — pick a point in time and go back.

> **v0.1.5 Beta**: usable, but the API and UI may still change. Please open an issue if something breaks.

npm: [`dsh-timewarp@beta`](https://www.npmjs.com/package/dsh-timewarp) · Install: `dsh plugin --profile desktop add dsh-timewarp@beta`

![Overview](docs/overview.en.png)

## Why not an ordinary backup

An ordinary backup copies everything again each time, so hourly snapshots fill the disk within days. This plugin works differently:

- **Content addressing**: every file is stored once as a sha256 object, so **identical content is never duplicated**. An hourly "full" snapshot does not cost the sum of all previous snapshots.
- **Fast path**: if a file's size and mtime match the previous snapshot, its hash is reused without reading the file. From the second snapshot on it usually takes seconds.
- **One snapshot, many roots**: the DSH home (sessions, plugins, settings) and every workspace you select go into the same snapshot.

## Features

| | |
|---|---|
| **Full snapshots** | Manual / hourly / on exit |
| **One-click rollback** | Dry-run first (read-only), telling you how many files will be written, how many are already identical, and how many will be deleted |
| **Pre-restore snapshot** | Automatically taken before every restore, so you can undo the undo |
| **Content deduplication** | Each piece of content is stored once and shared across snapshots |
| **Retention** | Latest two + the last snapshot of the previous day + up to three pinned ones |
| **Manual snapshots kept forever** | Anything you create by hand is never garbage-collected |
| **Crash detection** | On the next start it tells you the previous session did not exit cleanly and offers a restore |
| **Exit fallback** | If the last snapshot is more than 15 minutes old when you close the window, a detached process takes one more |
| **6 colour themes + font size + language** | Follows the theme; your choice is remembered |
| **Standalone rescue app** | Restore even when DSH itself will not start (see below) |

## Installation

**Requirements**: DSH ≥ 0.2.2-rc.1, Node ≥ 22.

From npm (recommended):

```bash
dsh plugin --profile desktop add dsh-timewarp@beta
```

`dsh plugin` forwards its arguments to pnpm inside the profile directory, so you can also install it with npm or pnpm directly:

```bash
npm install dsh-timewarp@beta
```

> This is **v0.1.5 Beta**, a prerelease, so the `@beta` tag is required (or pin `dsh-timewarp@0.1.5-beta`). Without a tag pnpm asks for `latest`, and `latest` still points at 0.1.3-beta.

From a source checkout (development):

```bash
git clone https://github.com/L1daye/dsh-timewarp.git
dsh plugin --profile desktop add link:<path-to-repo>
```

Restart DSH after installing.

## First run

1. Open the **回溯** (Rollback) tab at the top of the conversation view (`Chat / Trace / … / 回溯`).
2. The overview asks whether to start the first full snapshot. Confirm to begin.
3. The first run scans the DSH home and every selected workspace in full; depending on file count this can take minutes. After that only changes are read.
4. Click **立即快照** (Snapshot now) whenever you want an extra point.

## Interface

![Snapshots page: all snapshots, type filters, pin and delete](docs/snapshots.en.png)

*Snapshots page: file count, size and duration for each snapshot, with automatic / exit / manual filters. A pinned snapshot is never cleaned up automatically.*

![Restore page: pick a snapshot → dry run → execute](docs/restore.en.png)

*Restore page: three steps. Pick a point in time, run the read-only precheck, then confirm to write files back.*

| Page | What it does |
|---|---|
| **Overview** | Latest snapshot, disk usage, next automatic run, and the Snapshot now / Go to restore / Settings actions |
| **Snapshots** | All snapshots, filter by type, pin, delete, inspect per-directory detail |
| **Restore** | Pick a snapshot → dry run → execute, with progress |
| **Calendar** | Browse history by day; days with manual snapshots are marked |
| **Settings** | Interval, retention, quota, colour theme, font size, language, workspaces, storage location |

**Colour themes and language** switch from the bottom-left rail; **font size** is on the Settings page. All are remembered across restarts.

## Standalone rescue app (when DSH will not start)

If DSH cannot start, use this: a native Windows window with its own runtime, so the target machine **does not need Node, .NET or a browser**.

**Nothing to install**: unzip the folder and double-click `Timewarp-Rescue.exe`. It writes no registry keys, creates no desktop shortcut and leaves nothing behind. Deleting the folder is the uninstall.

**Where to find it:**

| How you got the plugin | Where the rescue app is |
|---|---|
| Download from GitHub Releases | After unzipping, `Timewarp-Rescue.exe` is in the root of the folder; keep the `server/` folder next to it |
| Source checkout / built it yourself | `dist/Timewarp-Rescue/Timewarp-Rescue.exe` (produced by `node scripts/build-rescue-appall.mjs`) |
| Installed from npm | **Not included.** `dsh plugin add` installs the plugin only; download the rescue app from Releases separately |

1. Download the `Timewarp-Rescue` folder from [Releases](https://github.com/L1daye/dsh-timewarp/releases).
2. Double-click `Timewarp-Rescue.exe`.
3. It reads `%USERPROFILE%\.dsh\timewarp` (or pass `--store <path>`).
4. Pick a snapshot → Restore. The rescue path does not take a pre-restore snapshot.

It is the same UI code as the panel inside DSH, with the same themes, font size and language switch.

## How restore works

1. **Pick a snapshot**: choose a point in time on the 回溯 page.
2. **Dry run**: read-only, nothing is written. It reports how many files will be written, how many are already identical, and whether extra files will be deleted.
3. **Execute**: by default it takes a pre-restore snapshot first, then writes the files back.
4. **Restart DSH** for the restore to take effect.

> By default, files created after the snapshot are **not** deleted. If you want a true "time travel" that also removes new files, enable **Delete extra files on restore** in Settings. That switch is risky and off by default.

Files that were locked are collected in `pending-restore.json`; restore again after restarting DSH.

## Storage

By default the store lives in `<DSH_HOME>/timewarp` (usually `%USERPROFILE%\.dsh\timewarp`). You can move it to a larger drive from the Settings page.

```
<DSH_HOME>/timewarp/
  packs/<snapshot-id>.pack            new objects packed per snapshot
  packs/<snapshot-id>.json            pack index (hash -> offset/length)
  objects/<first 2 chars>/<sha256>    legacy object files (still readable)
  snapshots/<id>/snapshot.json        snapshot metadata
  snapshots/<id>/<root>.jsonl.gz      one manifest per root
  settings.json  state.json  logs/timewarp.log
```

New snapshots write changed content into a pack file to cut per-file creation cost; the legacy object directory remains restorable.

**How much space**: the object store grows with the amount of changed content, not with the number of snapshots. The overview shows current usage and quota.

## Retention

- The latest **2** snapshots
- The last snapshot of the previous day (fallback)
- Up to **3** manually pinned snapshots
- **All manual snapshots are kept forever** — only you can delete them

Everything else is removed by the next garbage collection.

## After installing from npm

`dsh plugin --profile desktop add` simply writes a dependency into `<profile>/package.json`. To verify:

```bash
npm view dsh-timewarp version --registry https://registry.npmjs.org
dsh plugin --profile desktop why dsh-timewarp
```

The plugin directory is `<DSH_HOME>/profiles/desktop/node_modules/dsh-timewarp`; removing the dependency cleans it up.

## FAQ

**The first snapshot is slow.**
It scans the whole DSH home and every selected workspace. With many files this takes minutes; afterwards only changes are read.

**Does it slow the machine down?**
Snapshots read sequentially at low priority, and only read file content when size or mtime changed. Idle CPU cost is essentially zero.

**Why does nothing look different after a restore?**
You need to **restart DSH**. The panel does not hot-reload the host.

**My antivirus flags the rescue app.**
It is a self-contained .NET folder build and is unsigned, so some scanners warn. Add it to the allow list.

**How do I uninstall completely?**

```bash
dsh plugin --profile desktop remove dsh-timewarp
```

Then delete `<DSH_HOME>/timewarp` manually (this permanently deletes every snapshot).

## Development

```bash
npm install
node build.mjs                       # build the panel into client.js
node build-preview.mjs               # build the browser preview bundle
node scripts/build-rescue-appall.mjs # build the rescue app into dist/Timewarp-Rescue
```

Regression tests (they only use temporary directories and never touch a real store):

```bash
node test/engine.test.mjs
node test/host.test.mjs
node test/worker.test.mjs
node test/guard.test.mjs
node test/rescue.test.mjs
```

## License

[MIT](LICENSE)
