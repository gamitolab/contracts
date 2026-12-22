/** Every example makes the same checks, so an environment works when it passes what the others pass. */
import { describe, expect, test } from 'bun:test'
import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const EXAMPLES = join(import.meta.dir, '..', 'examples')
// A brownfield example has its native app in `host/`.
const SHARED = ['src/shop.contract.ts', 'src/orders.contract.ts', 'src/names.contract.ts', 'src/unions.contract.ts', 'src/checks.ts', 'src/module-provider.ts', '{ios,host/ios}/**/Checks.swift', '{android,host/android}/**/Checks.kt']
const IGNORED = /node_modules|\/build\/|\.nitro\/|\.brownfield\/|Pods\//

const examples = readdirSync(EXAMPLES).filter((name) => existsSync(join(EXAMPLES, name, 'package.json')))

/** The one file that matches `pattern` in an example. */
function read(example: string, pattern: string): string {
  const matches = globSync(pattern, { cwd: join(EXAMPLES, example), exclude: (path) => IGNORED.test(`${path}/`) }).filter((path) => !IGNORED.test(path))
  expect({ example, pattern, matches: matches.length }).toEqual({ example, pattern, matches: 1 })
  return readFileSync(join(EXAMPLES, example, matches[0]!), 'utf8')
}

describe('the examples', () => {
  for (const pattern of SHARED) {
    test(`have the same ${pattern}`, () => {
      const [first, ...rest] = examples
      for (const example of rest) expect(read(example, pattern)).toBe(read(first!, pattern))
    })
  }
})
