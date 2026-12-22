/** Runs nitrogen on a generated module: the second half of `contracts generate`. */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NITRO_PACKAGE } from '../generator/emit/names'
import { mirror } from './files'
import { installedFolder, locate } from './toolchain'

export type NitrogenResult = { ok: true; version: string } | { ok: false; message: string }

const OUTPUT = 'nitrogen/generated'

/**
 * nitrogen writes all its files again every time. So it runs on a copy of the specs, and the module gets what changed:
 * a bundler that watches it never misses a file, a native build compiles again only what the contracts changed, and the
 * bindings of before stay when it fails.
 */
export function nitrogen(root: string): NitrogenResult {
  const tool = locate('nitrogen', root)
  if (tool === undefined) return { ok: false, message: 'nitrogen is not installed; add it to the app with the version of its Nitro package (npm install --save-dev nitrogen@<version>)' }
  const { bin = 'bin/nitrogen.js' } = tool.manifest
  const command = join(tool.directory, typeof bin === 'string' ? bin : Object.values(bin)[0]!)
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'contracts-')))
  try {
    for (const name of ['package.json', 'nitro.json', 'specs']) cpSync(join(root, name), join(copy, name), { recursive: true })
    mkdirSync(join(copy, 'node_modules'))
    for (const name of Object.values(NITRO_PACKAGE)) {
      const folder = installedFolder(name, root)
      if (folder !== undefined) symlinkSync(folder, join(copy, 'node_modules', name), 'junction')
    }
    const result = spawnSync(process.execPath, [command, '.', '--out', OUTPUT], { cwd: copy, encoding: 'utf8' })
    if (result.status !== 0) return { ok: false, message: `nitrogen failed:\n${result.stdout ?? ''}${result.stderr ?? ''}`.replaceAll(copy, root) }
    mirror(join(copy, OUTPUT), join(root, OUTPUT))
    return { ok: true, version: tool.version }
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}
