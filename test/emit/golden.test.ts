import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { NitroLine } from '../../src/generator/emit/nitro'
import { emitSet, goldenBase, rootsUnder, SETS, type SetName } from './helpers'

/** Set UPDATE_GOLDEN=1 to rewrite the golden files from the emitters (then review the diff). */
const update = process.env.UPDATE_GOLDEN === '1'

function filesUnder(dir: string): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

// Nitro 0.37 has the samples only: what the other sets add is checked against its generator (nitrogen037.test.ts).
const goldens: { set: SetName; line: NitroLine }[] = [...(Object.keys(SETS) as SetName[]).map((set) => ({ set, line: '1.0' as const })), { set: 'samples', line: '0.37' }]

for (const { set, line } of goldens) {
  describe(`golden: ${set}, Nitro ${line}`, () => {
    const base = goldenBase(set, line)
    const files = emitSet(set, rootsUnder(base), SETS[set], line)

    if (update) {
      rmSync(base, { recursive: true, force: true })
      for (const f of files) {
        mkdirSync(dirname(f.path), { recursive: true })
        writeFileSync(f.path, f.contents)
      }
    }

    test('the emitted file set is the golden file set', () => {
      const emitted = files.map((f) => relative(base, f.path)).sort()
      const golden = filesUnder(base).map((p) => relative(base, p)).sort()
      expect(emitted).toEqual(golden)
    })

    for (const f of files) {
      test(`${relative(base, f.path)} matches its golden file`, () => {
        expect(f.contents).toBe(readFileSync(f.path, 'utf8'))
      })
    }
  })
}

test('the output does not depend on the order of the input files', () => {
  const forward = emitSet('samples')
  const backward = emitSet('samples', undefined, [...SETS.samples].reverse())
  expect(backward.map((f) => [f.path, f.contents])).toEqual(forward.map((f) => [f.path, f.contents]))
})

test('no emitted file holds an absolute path or a time', () => {
  for (const set of Object.keys(SETS) as SetName[]) {
    for (const f of emitSet(set)) {
      expect(f.contents).not.toContain(goldenBase(set))
      expect(f.contents).not.toMatch(/\/Users\/|\/home\/|[A-Z]:\\|\d{4}-\d{2}-\d{2}T/)
    }
  }
})
