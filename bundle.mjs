// Build a portable source download from an explicit list of application files.
// Never traverse users' projects, work directories, environment files, or model cache.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { zipSync } from 'fflate'
const files = {}
function add(path) {
  const bytes = readFileSync(path)
  files['FrameGlow/' + path] = [bytes, { level: /\.(mp4|jpg|mp3|png|ttf)$/.test(path) ? 0 : 6 }]
}
for (const file of [
  'README.md',
  'docs/concept.jpg',
  'docs/editor.png',
  'docs/Seaside.mp4',
  'server.mjs',
  'bundle.mjs',
  'index.html',
  'tsconfig.json',
  'package.json',
  'package-lock.json',
  'asr/README.md',
  'asr/install.py',
  'asr/transcribe.py',
  'asr/test_transcribe.py',
])
  add(file)
for (const dir of ['src', 'tests', 'public', 'public/demo', 'asr/licenses', 'asr/opencc']) {
  for (const item of readdirSync(dir, { withFileTypes: true }))
    if (item.isFile() && !item.name.startsWith('.') && !item.name.endsWith('.zip')) add(dir + '/' + item.name)
}
writeFileSync('dist/frameglow.zip', zipSync(files))
