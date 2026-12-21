/**
 * Where the tests find the upstream packages they run: `nitro-core` (a dependency of this package), and Nitro UI's
 * CLI and nitrogen (devDependencies of this package, pinned to the versions the repository uses). Each is resolved
 * from this package's own install and from nowhere else. A package that does not resolve is an error, with or
 * without `CI`: importing this file throws and names it, so every test file that needs it fails instead of skipping.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export const PKG = join(import.meta.dir, '..', '..')

export const UPSTREAM_PACKAGES = ['nitro-core', 'nitro-ui-cli', 'nitrogen'] as const
export type UpstreamPackage = (typeof UPSTREAM_PACKAGES)[number]

/** The directory of each upstream package as the package at `from` resolves it. Throws and names every one that does not resolve. */
export function resolveUpstream(from: string): Record<UpstreamPackage, string> {
  const require = createRequire(join(from, 'package.json'))
  const found = {} as Record<UpstreamPackage, string>
  const missing: string[] = []
  for (const name of UPSTREAM_PACKAGES) {
    try {
      found[name] = dirname(require.resolve(`${name}/package.json`))
    } catch {
      missing.push(name)
    }
  }
  if (missing.length > 0) throw new Error(`${missing.join(', ')} not installed for ${from} (run bun install at the repository root)`)
  return found
}

const upstream = resolveUpstream(PKG)

/** `nitro-core`, as this package resolves it. */
export const NITRO_CORE = upstream['nitro-core']
/** Nitro UI's CLI (`nitro-ui-cli`). */
export const FRAMEWORK_CLI = upstream['nitro-ui-cli']
/** The nitrogen command; `test/module/module.test.ts` checks that it is the version Nitro UI's CLI depends on, which is what `nitro-ui prepare` runs. */
export const NITROGEN = join(upstream.nitrogen, 'bin', 'nitrogen.js')
