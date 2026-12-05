// Publish the npm package with the English README as the package readme.
// The repository keeps Chinese README.md as the GitHub default; the npm tarball
// gets README.en.md rewritten to absolute image URLs so it renders on npmjs.com.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'build', 'npm-publish')
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

for (const item of ['lib', 'client.js', 'cordis.patch.yml', 'icon.svg', 'icon.ico', 'LICENSE', 'package.json']) {
  await cp(join(root, item), join(out, item), { recursive: true })
}

let readme = await readFile(join(root, 'README.en.md'), 'utf8')
readme = readme.replace(
  '[简体中文](README.md) · **English**',
  '[简体中文](https://github.com/L1daye/dsh-timewarp/blob/main/README.md) · **English**',
)
readme = readme.replaceAll('](docs/overview.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/overview.png)')
readme = readme.replaceAll('](docs/snapshots.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/snapshots.png)')
readme = readme.replaceAll('](docs/restore.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/restore.png)')
readme = readme.replaceAll('](docs/overview.en.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/overview.en.png)')
readme = readme.replaceAll('](docs/snapshots.en.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/snapshots.en.png)')
readme = readme.replaceAll('](docs/restore.en.png)', '](https://raw.githubusercontent.com/L1daye/dsh-timewarp/main/docs/restore.en.png)')
await writeFile(join(out, 'README.md'), readme, 'utf8')

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const child = spawn(npm, ['publish', ...process.argv.slice(2)], { cwd: out, stdio: 'inherit', shell: true })
child.on('exit', (code) => process.exit(code ?? 1))
