// Build dist/helm.js and dist/helm.js.gz as small as we can make them:
//   1. esbuild bundles src/index.ts into an IIFE (no globals when loaded as a
//      classic <script>), mangling internal property names that end in `_`.
//   2. terser runs a second, more thorough compression pass.
//   3. zopfli writes the gzip (smaller than `gzip -9`, and byte-for-byte
//      reproducible: no timestamp in the header).
// Usage: node scripts/build.mjs [rootDir] [--no-types]
// rootDir defaults to the repo; the pre-commit hook points it at a copy of the
// staged files to check that the committed dist matches them.
import { build } from 'esbuild'
import { minify } from 'terser'
import { gzip } from '@gfx/zopfli'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const root = resolve(args.find((a) => !a.startsWith('--')) ?? join(import.meta.dirname, '..'))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const banner = `// HelmJS v${version} - https://github.com/Letdown2491/helmjs\n`

const bundled = await build({
  entryPoints: [join(root, 'src/index.ts')],
  bundle: true, minify: true, format: 'iife', write: false,
  mangleProps: /_$/,
  // tsconfig's `strict` would add a "use strict" prologue the code doesn't need.
  tsconfigRaw: '{}',
})
const { code } = await minify(bundled.outputFiles[0].text, {
  compress: { passes: 3, unsafe: true, unsafe_arrows: true, pure_getters: true, ecma: 2022 },
  format: { ecma: 2022 },
})
const js = banner + code
const gz = await new Promise((ok, fail) =>
  gzip(Buffer.from(js), { numiterations: 100 }, (err, out) => (err ? fail(err) : ok(out))))

mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(join(root, 'dist/helm.js'), js)
writeFileSync(join(root, 'dist/helm.js.gz'), gz)
if (!args.includes('--no-types'))
  execFileSync(join(import.meta.dirname, '../node_modules/.bin/tsc'), ['--emitDeclarationOnly'], { cwd: root, stdio: 'inherit' })
console.log(`dist/helm.js ${js.length} B, gzipped ${gz.length} B`)
