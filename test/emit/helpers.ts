import { expect } from 'bun:test'
import { join } from 'node:path'
import { readContracts } from '../../src/generator/reader'
import { emitModule, type EmittedFile, type OutputRoots } from '../../src/generator/emit'
import type { NitroLine } from '../../src/generator/emit/nitro'

export const PKG = join(import.meta.dir, '..', '..')

/**
 * The golden sets: the four samples, the wide contract with a second file, the types only Nitro 1.0 builds, the long
 * signatures nitrogen fails on when they cross directly, the long results, non-ASCII enum values, `UInt64` in every position, and unions of types.
 */
export const SETS = {
  samples: ['shop', 'orders', 'loyalty', 'back-handler'].map((n) => join(PKG, 'test', 'generator', 'samples', `${n}.contract.ts`)),
  wide: ['wide', 'extra'].map((n) => join(PKG, 'test', 'fixtures', 'wide', `${n}.contract.ts`)),
  recent: [join(PKG, 'test', 'fixtures', 'recent', 'recent.contract.ts')],
  long: [join(PKG, 'test', 'fixtures', 'long', 'long.contract.ts')],
  returns: [join(PKG, 'test', 'fixtures', 'returns', 'returns.contract.ts')],
  accents: [join(PKG, 'test', 'fixtures', 'accents', 'accents.contract.ts')],
  names: [join(PKG, 'test', 'fixtures', 'names', 'names.contract.ts')],
  unsigned: [join(PKG, 'test', 'fixtures', 'unsigned', 'unsigned.contract.ts')],
  unions: [join(PKG, 'test', 'fixtures', 'unions', 'unions.contract.ts')],
} as const

export type SetName = keyof typeof SETS

/** The sets with types that Nitro 0.37 cannot build, so the command refuses them there (`limits037.ts`). */
export const ONLY_NITRO_1: ReadonlySet<SetName> = new Set(['recent', 'returns'])

export function rootsUnder(base: string): OutputRoots {
  return { js: join(base, 'js'), specs: join(base, 'specs'), swift: join(base, 'swift'), kotlin: join(base, 'kotlin') }
}

export const goldenBase = (set: SetName, line: NitroLine = '1.0') => join(PKG, 'test', 'fixtures', line === '1.0' ? 'golden' : `golden-${line}`, set)

export function emitSet(set: SetName, roots: OutputRoots = rootsUnder(goldenBase(set)), sources: readonly string[] = SETS[set], line: NitroLine = '1.0'): EmittedFile[] {
  const { model, diagnostics } = readContracts([...sources])
  expect(diagnostics).toEqual([])
  return emitModule(model, roots, undefined, undefined, line)
}

export function readSet(set: SetName) {
  const { model } = readContracts([...SETS[set]])
  return model
}
