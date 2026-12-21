/** Runs nitrogen on a generated module: the second half of `contracts generate`. */
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { locate } from './toolchain'

/** The Nitro versions the emitted specs and adapters are written for. */
const SUPPORTED = /^1\.0\.0-/

export type NitrogenResult = { ok: true; version: string } | { ok: false; message: string }

export function nitrogen(root: string): NitrogenResult {
  const tool = locate('nitrogen', root)
  if (tool === undefined) return { ok: false, message: 'nitrogen is not installed; add it to the app with the version of its Nitro package (npm install --save-dev nitrogen@<version>)' }
  if (!SUPPORTED.test(tool.version)) return { ok: false, message: `nitrogen ${tool.version} is not supported yet; this version writes modules for Nitro 1.0` }
  const output = join(root, 'nitrogen', 'generated')
  // Its file names carry the contracts' names, so the files of a contract that is gone would stay.
  if (existsSync(output)) rmSync(output, { recursive: true })
  const { bin = 'bin/nitrogen.js' } = tool.manifest
  const command = join(tool.directory, typeof bin === 'string' ? bin : Object.values(bin)[0]!)
  const result = spawnSync(process.execPath, [command, '.', '--out', 'nitrogen/generated'], { cwd: root, encoding: 'utf8' })
  if (result.status === 0) return { ok: true, version: tool.version }
  return { ok: false, message: `nitrogen failed:\n${result.stdout ?? ''}${result.stderr ?? ''}` }
}
