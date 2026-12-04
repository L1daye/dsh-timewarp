import { readFile } from 'node:fs/promises'
const src = await readFile('E:/test/dsh-timewarp/src/client/app.jsx', 'utf8')
const css = await readFile('E:/test/dsh-timewarp/src/client/styles.css', 'utf8')
const need = ['m3e-circular-progress-indicator', 'm3e-linear-progress-indicator', 'm3e-loading-indicator']
const miss = need.filter((c) => !new RegExp("'" + c + "'").test(src))
console.log('brief components=' + need.length + ' missing=' + (miss.length ? miss.join(',') : 'none'))
console.log('palettes=' + (src.match(/scheme: '/g) || []).length)
console.log('scheme values=' + [...new Set((src.match(/scheme: '(\w+)'/g) || []).map((s) => s.split("'")[1]))].join(','))
console.log('shape square=' + src.includes("name: 'square'"))
console.log('hex in css=' + (css.match(/#[0-9a-fA-F]{3,8}/g) || []).length)
console.log('filter/hsl=' + (css.match(/hsl\(|filter:|hue-rotate/g) || []).length)
console.log('spring=' + (css.match(/--md-sys-motion-spring-slow-(spatial|effects)/g) || []).length)
console.log('url sidebar=' + src.includes('sidebar'))
