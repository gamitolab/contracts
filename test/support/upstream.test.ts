import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PKG, UPSTREAM_PACKAGES, resolveUpstream } from './upstream'

test('the upstream packages resolve from the package itself, as declared dependencies', () => {
  const manifest = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
  const declared = { ...manifest.dependencies, ...manifest.devDependencies }
  const found = resolveUpstream(PKG)
  for (const name of UPSTREAM_PACKAGES) {
    expect(declared[name]).toBeDefined()
    expect(JSON.parse(readFileSync(join(found[name], 'package.json'), 'utf8')).version).toBe(declared[name])
  }
})

test('a package that does not resolve is an error that names it, not a skip', () => {
  const empty = mkdtempSync(join(tmpdir(), 'contracts-upstream-'))
  try {
    expect(() => resolveUpstream(empty)).toThrow(/^nitro-core, nitro-ui-cli, nitrogen not installed for .* \(run bun install at the repository root\)$/)
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
})
