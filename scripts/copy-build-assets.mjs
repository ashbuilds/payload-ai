import { cpSync, lstatSync } from 'node:fs'
import { extname } from 'node:path'

const extensions = new Set([
  '.html', '.css', '.scss', '.ttf', '.woff', '.woff2', '.eot', '.svg', '.jpg', '.png', '.json',
])

cpSync('src', 'dist', {
  filter: (source) => lstatSync(source).isDirectory() || extensions.has(extname(source)),
  recursive: true,
})
