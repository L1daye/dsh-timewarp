import { readFile, writeFile, copyFile } from 'node:fs/promises'
const p = 'C:/Users/ldy16/.dsh/profiles/desktop/package.json'
const raw = await readFile(p, 'utf8')
const j = JSON.parse(raw)
const ts = new Date().toISOString().replace(/[:.]/g, '-')
await copyFile(p, p + '.bak-timewarp-' + ts)
j.dependencies = j.dependencies || {}
j.dependencies['dsh-timewarp'] = 'link:E:/test/dsh-timewarp'
const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || []
if (!bundles.includes('dsh-timewarp')) bundles.push('dsh-timewarp')
j.dsh = j.dsh || {}; j.dsh.profile = j.dsh.profile || {}; j.dsh.profile.bundles = bundles
await writeFile(p, JSON.stringify(j, null, 2) + '\n')
console.log('package.json updated; bundles=' + bundles.join(','))
console.log('backup=' + p + '.bak-timewarp-' + ts)
