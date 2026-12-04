// 生成多尺寸 icon.ico，每条用 32bpp BMP(DIB) 位图（自下而上 BGRA + AND 掩码），
// 这是所有 Windows 版本都认的格式；PNG 条目在小尺寸下 shell 常渲染空白。
import { chromium } from 'file:///E:/test/dsh-timewarp/node_modules/playwright/index.mjs'
import { readFile, writeFile } from 'node:fs/promises'

const svg = await readFile('E:/test/dsh-timewarp/icon.svg', 'utf8')
// 小尺寸（16/24）用简化版：只留环+箭头，去掉沙漏内部横杠和 X——否则 16px 糊成一团。
const svgSimple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
  <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#2a2530"/>
  <g transform="translate(12 12) scale(0.72) translate(-12 -12)">
    <path d="M2.587 12.008A9.451 9.474 0 1 0 9.729 3.476" fill="none" stroke="#e9dff6" stroke-width="2.6" stroke-linecap="butt"/>
    <path d="M7.4 3.3 9.45 2.1 11.7 0.75 11.83 5.6Z" fill="#e9dff6"/>
  </g>
</svg>`
const pickSvg = (s) => (s <= 24 ? svgSimple : svg)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const b = await chromium.launch()

const dibs = []
for (const s of sizes) {
  const p = await b.newPage({ viewport: { width: s, height: s }, deviceScaleFactor: 1 })
  await p.setContent('<html><body style="margin:0;background:transparent"><div id="w" style="width:'+s+'px;height:'+s+'px">' + pickSvg(s) + '</div></body></html>')
  await p.evaluate((sz)=>{ const e=document.querySelector('svg'); e.setAttribute('width',String(sz)); e.setAttribute('height',String(sz)) }, s)
  await p.waitForTimeout(80)
  // 取整张画布的 RGBA（getImageData 给的是自上而下）
  const rgba = await p.evaluate(async (sz) => {
    const div = document.getElementById('w')
    const svgEl = div.querySelector('svg')
    const data = new XMLSerializer().serializeToString(svgEl)
    const img = new Image()
    const url = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(data)))
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url })
    const c = document.createElement('canvas'); c.width = sz; c.height = sz
    const ctx = c.getContext('2d'); ctx.clearRect(0,0,sz,sz); ctx.drawImage(img,0,0,sz,sz)
    return Array.from(ctx.getImageData(0,0,sz,sz).data)
  }, s)
  await p.close()
  dibs.push({ s, rgba })
}
await b.close()

function makeDib(s, rgba) {
  const rowSize = Math.ceil((s * 4) / 4) * 4          // 4 字节对齐（32bpp 天然对齐）
  const andRow = Math.ceil(s / 32) * 4 * 4            // AND 掩码每行按 32bit 对齐
  const header = Buffer.alloc(40)
  const imageSize = rowSize * s
  const andSize = andRow * s
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(s, 4)
  header.writeInt32LE(s * 2, 8)                       // 高度 = 2x（XOR + AND）
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)                         // BI_RGB
  header.writeUInt32LE(imageSize + andSize, 20)
  // XOR 像素：自下而上，BGRA
  const xor = Buffer.alloc(imageSize)
  for (let y = 0; y < s; y++) {
    const srcY = s - 1 - y                            // 自下而上
    for (let x = 0; x < s; x++) {
      const si = (srcY * s + x) * 4
      const di = y * rowSize + x * 4
      xor[di] = rgba[si + 2]      // B
      xor[di + 1] = rgba[si + 1]  // G
      xor[di + 2] = rgba[si]      // R
      xor[di + 3] = rgba[si + 3]  // A
    }
  }
  // AND 掩码：alpha=0 处为 1（透明），全 0 表示全部不透明也可，但正确做法按 alpha
  const and = Buffer.alloc(andSize, 0)
  for (let y = 0; y < s; y++) {
    const srcY = s - 1 - y
    for (let x = 0; x < s; x++) {
      const si = (srcY * s + x) * 4
      if (rgba[si + 3] === 0) {
        const byte = y * andRow + Math.floor(x / 8)
        and[byte] |= (0x80 >> (x % 8))
      }
    }
  }
  return Buffer.concat([header, xor, and])
}

const items = dibs.map(d => ({ s: d.s, buf: makeDib(d.s, d.rgba) }))
const head = Buffer.alloc(6 + 16 * items.length)
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(items.length, 4)
let offset = 6 + 16 * items.length
items.forEach((it, i) => {
  const e = 6 + 16 * i
  head.writeUInt8(it.s >= 256 ? 0 : it.s, e)
  head.writeUInt8(it.s >= 256 ? 0 : it.s, e + 1)
  head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3)
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
  head.writeUInt32LE(it.buf.length, e + 8)
  head.writeUInt32LE(offset, e + 12)
  offset += it.buf.length
})
await writeFile('E:/test/dsh-timewarp/icon.ico', Buffer.concat([head, ...items.map(i => i.buf)]))
console.log('icon.ico (BMP/DIB) sizes=' + sizes.join(',') + ' bytes=' + (6 + 16*items.length + items.reduce((a,i)=>a+i.buf.length,0)))
