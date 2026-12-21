/**
 * The app-facing Swift files type-check in Swift 6 mode against a stub of the fixed runtime
 * (`test/fixtures/runtime-stubs/FixedRuntime.swift`), compiled as the facade module with no C++ interoperability.
 * Needs `swiftc`: Xcode's (`xcrun swiftc`) on macOS, the toolchain on the PATH elsewhere. Without one the test is
 * skipped, except in CI (`CI` set), where a missing compiler fails it: CI installs Swift for this test. The adapters
 * are not compiled here: they need nitrogen's C++ bridge (see test/emit/nitrogen.test.ts for their signatures).
 */
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SWIFT } from '../../src/generator/emit/names'
import { goldenBase, PKG, SETS, type SetName } from './helpers'

/** The command that runs `swiftc`, or undefined when there is none. */
function findSwiftc(): string[] | undefined {
  if (process.platform === 'darwin' && spawnSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).status === 0) return ['xcrun', 'swiftc']
  if (spawnSync('swiftc', ['--version'], { encoding: 'utf8' }).status === 0) return ['swiftc']
  return undefined
}

const swiftc = findSwiftc()
const stub = join(PKG, 'test', 'fixtures', 'runtime-stubs', 'FixedRuntime.swift')

if (swiftc === undefined && process.env.CI) {
  test('swiftc is available in CI', () => {
    throw new Error('no swiftc: CI must install Swift so that the app-facing Swift is type-checked, not skipped')
  })
}

for (const set of Object.keys(SETS) as SetName[]) {
  test.skipIf(swiftc === undefined)(`${set}: the app-facing Swift type-checks in Swift 6 against the runtime stub`, () => {
    const [command, ...prefix] = swiftc!
    const dir = join(goldenBase(set), 'swift', 'facade')
    const files = readdirSync(dir).map((f) => join(dir, f))
    const result = spawnSync(command!, [...prefix, '-typecheck', '-swift-version', '6', '-package-name', 'contract', '-module-name', SWIFT.facadeModule, stub, ...files], { encoding: 'utf8' })
    expect(`${result.stdout}${result.stderr}`).toBe('')
    expect(result.status).toBe(0)
  }, 120000)
}
