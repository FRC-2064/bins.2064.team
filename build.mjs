import { build } from 'esbuild'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { prepaint } from './src/ui/prepaint.ts'
const file = (path) => readFileSync(path, 'utf8')
const font = (face, axes) =>
  readFileSync(
    'node_modules/@fontsource-variable/' + face + '/files/' + face + '-latin-' + axes + '-normal.woff2',
  ).toString('base64')
const css =
  file('src/ui/fonts.css')
    .replace('GOOGLEFONT', font('google-sans-flex', 'full'))
    .replace('MONOFONT', font('jetbrains-mono', 'wght')) +
  file('src/ui/ui-standalone.css') +
  file('src/style.css')
const js = await build({
  entryPoints: ['src/app.js'],
  minify: true,
  bundle: true,
  write: false,
  format: 'iife',
  loader: { '.wasm': 'binary' },
  define: { 'import.meta.url': 'location.href', 'process.versions': 'undefined' },
  external: ['module'],
  target: 'es2021',
})
const licenses = [
  'manifold-3d',
  'fflate',
  'lucide',
  '@fontsource-variable/google-sans-flex',
  '@fontsource-variable/jetbrains-mono',
]
  .map((pkg) => pkg + '\n' + file('node_modules/' + pkg + '/LICENSE'))
  .join('\n\n')
writeFileSync(
  'bin-studio.html',
  file('src/index.html')
    .replace('/*THEME*/', () => prepaint('2064-theme'))
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => js.outputFiles[0].text) +
    '\n<!--\n' +
    licenses.replaceAll('--', '- -') +
    '\n-->',
)
mkdirSync('dist', { recursive: true })
copyFileSync('bin-studio.html', 'dist/index.html')
