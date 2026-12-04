import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright'

const root = 'E:/test/_tw_rescue'
await rm(root, { recursive: true, force: true })
const home = join(root, 'home')
await mkdir(join(home, 'sessions'), { recursive: true })
await writeFile(join(home, 'settings.yaml'), 'v: 1\n')
await writeFile(join(home, 'sessions/a.jsonl.zstd'), 'ORIGINAL')
await mkdir(join(home, 'timewarp'), { recursive: true })
await writeFile(join(home, 'timewarp/settings.json'), JSON.stringify({ firstRunConfirmed: true }))
await writeFile(join(home, 'timewarp/state.json'), JSON.stringify({ cleanExit: true, bootId: 'x' }))

const node = 'D:/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/node/bin/node.exe'
execFileSync(node, ['E:/test/dsh-timewarp/lib/host/worker.js', '--home', home, '--kind', 'manual'], { encoding: 'utf8' })
await writeFile(join(home, 'sessions/a.jsonl.zstd'), 'CHANGED')

const srv = spawn(node, ['E:/test/dsh-timewarp/rescue/server.mjs', '--store', join(home, 'timewarp'), '--port', '0', '--no-open'], { encoding: 'utf8', env: { ...process.env, TW_DBG: '1' } })
let out = ''
srv.stdout.on('data', (d) => { out += d.toString() })
srv.stderr.on('data', (d) => { out += d.toString() })
await new Promise((r) => setTimeout(r, 2500))
const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[a-f0-9]+/)
console.log('URL ' + (m ? 'ok' : 'MISSING'))
if (!m) console.log(out.slice(0, 500))
else {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  page.on('dialog', (d) => d.accept())
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e.message || e).slice(0, 200)))
  await page.goto(m[0], { waitUntil: 'load' })
  // 面板数据要等首次 usage 统计完（这台机器 5 GB / 7.7 万对象，约 3 秒）
  await page.waitForSelector('.tw-hero', { timeout: 20000 })
  console.log('PANEL loaded')
  await page.screenshot({ path: 'E:/test/dsh-timewarp/preview/shot-11-rescue.png' })

  // 走「回溯」页：选快照 → 预检 → 开始恢复
  await page.evaluate(() => {
    const nav = [...document.querySelectorAll('m3e-nav-item')]
    const item = nav.find((n) => (n.textContent || '').includes('回溯'))
    if (item) item.click()
  })
  await page.waitForSelector('.tw-pick-item', { timeout: 10000 })
  await page.evaluate(() => { const it = document.querySelector('.tw-pick-item'); if (it) it.click() })
  const clicked = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('m3e-button')]
    const b = btns.find((x) => (x.textContent || '').includes('预检'))
    if (b) { b.click(); return true }
    return false
  })
  console.log('PRECHECK clicked=' + clicked)
  await page.waitForTimeout(1500)
  const go = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('m3e-button')]
    const b = btns.find((x) => (x.textContent || '').includes('开始恢复'))
    if (b) { b.click(); return true }
    return false
  })
  console.log('RESTORE clicked=' + go)
  // 面板现在会在真正恢复前弹「确定回溯？」确认框，点掉它才继续。
  await page.waitForTimeout(800)
  const conf = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('m3e-button')]
    const b = btns.find((x) => (x.textContent || '').includes('确定回溯'))
    if (b) { b.click(); return true }
    return false
  })
  console.log('CONFIRM clicked=' + conf)
  await page.waitForTimeout(6000)

  console.log('ERRORS ' + (errs.join(' | ') || 'none'))
  const after = await readFile(join(home, 'sessions/a.jsonl.zstd'), 'utf8')
  console.log('FILE ' + JSON.stringify(after))
  console.log('RESULT ' + (after === 'ORIGINAL' ? 'PASS' : 'FAIL'))
  await browser.close()
}
srv.kill()
setTimeout(() => process.exit(0), 400)