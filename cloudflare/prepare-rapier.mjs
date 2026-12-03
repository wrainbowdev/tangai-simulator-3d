import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = join(here, '..', 'node_modules', '@dimforge', 'rapier3d-compat', 'dist')
const out = join(here, '.generated')
const embed = /\b[\w$]+\.toByteArray\("AGFzbQE[A-Za-z0-9+/=]+"\)\.buffer/g
const original = readFileSync(join(pkg, 'rapier.mjs'), 'utf8')
if ([...original.matchAll(embed)].length !== 1) {
  throw new Error('Unsupported Rapier bundle: expected exactly one embedded Wasm initializer.')
}
mkdirSync(out, { recursive: true })
copyFileSync(join(pkg, 'rapier_wasm3d_bg.wasm'), join(out, 'rapier_wasm3d_bg.wasm'))
const compiled = original.replace(embed, 'cloudflareWasm')
  .replace(/\n?\/\/# sourceMappingURL=[^\n]+/g, '')
writeFileSync(join(out, 'rapier.mjs'), 'import cloudflareWasm from "./rapier_wasm3d_bg.wasm";\n' + compiled)
