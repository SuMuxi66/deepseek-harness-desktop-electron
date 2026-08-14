// Generate build/icon.ico from the repo's favicon.svg (the DeepSeek whale)
// using the locally installed sharp. Produces a multi-size PNG-in-ICO
// (16..256 px) with a dark rounded-feel background matching the app chrome.
// Usage: node scripts/make-icon.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const sharp = require('sharp')

const SVG_PATH = join(root, 'build', 'favicon.svg')
const OUT_PATH = join(root, 'build', 'icon.ico')
const SIZES = [16, 24, 32, 48, 64, 128, 256]
const BG = { r: 16, g: 16, b: 20, alpha: 1 } // matches the window backgroundColor

// librsvg does not evaluate prefers-color-scheme; pin the whale to white.
const svg = readFileSync(SVG_PATH, 'utf8').replace(
  /<style>[\s\S]*?<\/style>/,
  '<style>path { fill: #ffffff; }</style>',
)

const pngs = []
for (const size of SIZES) {
  const logo = await sharp(Buffer.from(svg), { density: 96 })
    .resize(Math.round(size * 0.72), Math.round(size * 0.72), { fit: 'contain' })
    .toBuffer()
  const canvas = await sharp({
    create: { width: size, height: size, channels: 4, background: BG },
  })
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toBuffer()
  pngs.push({ size, data: canvas })
}

// ICO container: ICONDIR header + one ICONDIRENTRY per image, then the PNG payloads.
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(pngs.length, 4)
const entries = []
const payloads = []
let offset = 6 + 16 * pngs.length
for (const { size, data } of pngs) {
  const entry = Buffer.alloc(16)
  entry.writeUInt8(size === 256 ? 0 : size, 0) // width (0 = 256)
  entry.writeUInt8(size === 256 ? 0 : size, 1) // height
  entry.writeUInt8(0, 2) // colors
  entry.writeUInt8(0, 3) // reserved
  entry.writeUInt16LE(1, 4) // planes
  entry.writeUInt16LE(32, 6) // bit count
  entry.writeUInt32LE(data.length, 8)
  entry.writeUInt32LE(offset, 12)
  entries.push(entry)
  payloads.push(data)
  offset += data.length
}
mkdirSync(dirname(OUT_PATH), { recursive: true })
writeFileSync(OUT_PATH, Buffer.concat([header, ...entries, ...payloads]))
console.log(`[make-icon] wrote ${OUT_PATH} (${pngs.length} sizes)`)
