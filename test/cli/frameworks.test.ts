/** `contracts frameworks`: the Swift interface a native app compiles against, from the products of a build. */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runFrameworks } from '../../src/cli/main'

const scratches: string[] = []
afterAll(() => {
  for (const s of scratches) rmSync(s, { recursive: true, force: true })
})

function app() {
  const dir = mkdtempSync(join(tmpdir(), 'contracts-frameworks-test-'))
  scratches.push(dir)
  return dir
}

function run(cwd: string, ...args: string[]) {
  let stdout = ''
  let stderr = ''
  const code = runFrameworks(args, { cwd, stdout: (s) => (stdout += `${s}\n`), stderr: (s) => (stderr += `${s}\n`) })
  return { code, stdout, stderr }
}

/** What the build of `module` leaves for one platform, as a framework or as a library. */
function product(cwd: string, products: string, module: string, platform: 'iphoneos' | 'iphonesimulator', framework: boolean) {
  const folder = join(cwd, products, `Release-${platform}`, module, framework ? `${module}.framework/Modules` : '', `${module}.swiftmodule`)
  mkdirSync(folder, { recursive: true })
  const triple = platform === 'iphoneos' ? 'arm64-apple-ios' : 'arm64-apple-ios-simulator'
  const header = `// swift-interface-format-version: 1.0\n// swift-module-flags: -module-name ${module}\n`
  for (const kind of ['', '.private', '.package']) writeFileSync(join(folder, `${triple}${kind}.swiftinterface`), `${header}@_exported import ${module}\nimport Swift\npublic struct ${module}Marker {}\n`)
  writeFileSync(join(folder, `${triple}.swiftmodule`), 'binary')
}

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((p) => statSync(join(dir, p)).isFile()).sort()

describe('contracts frameworks', () => {
  test('usage errors name the argument', () => {
    const dir = app()
    for (const [args, message] of [
      [['--frob'], 'unknown option --frob'],
      [['somewhere'], 'frameworks takes no somewhere'],
      [['--products'], '--products needs a value'],
      [['--module', 'NitroUIThing'], '--module NitroUIThing'],
    ] as const) {
      const r = run(dir, ...args)
      expect(r.code).toBe(2)
      expect(r.stderr).toContain(message)
    }
    expect(run(dir, '--help').stdout).toContain('--products')
  })

  test.if(process.platform === 'darwin')('says what is missing, and writes nothing', () => {
    const dir = app()
    expect(run(dir).stderr).toContain('no build products in ios/.brownfield/build/Build/Products or ios/build/Build/Products')
    mkdirSync(join(dir, 'ios/build/Build/Products/Release-iphonesimulator'), { recursive: true })
    const r = run(dir)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('no Swift interface of AppContracts for Release')
    expect(existsSync(join(dir, 'build'))).toBe(false)
  })

  test.if(process.platform === 'darwin')('writes both modules with their public interface and no code, from frameworks and from libraries', () => {
    for (const [products, framework] of [['ios/.brownfield/build/Build/Products', true], ['ios/build/Build/Products', false]] as const) {
      const dir = app()
      for (const module of ['AppContracts', 'NitroContracts']) for (const platform of ['iphoneos', 'iphonesimulator'] as const) product(dir, products, module, platform, framework)
      const r = run(dir)
      expect(r.stderr).toBe('')
      expect(r.code).toBe(0)
      const out = join(dir, 'build', 'contracts')
      const slices = (module: string) => ['ios-arm64', 'ios-arm64-simulator'].flatMap((slice) => [
        `${module}.xcframework/${slice}/${module}.framework/Info.plist`,
        `${module}.xcframework/${slice}/${module}.framework/Modules/${module}.swiftmodule/arm64-apple-ios${slice.endsWith('simulator') ? '-simulator' : ''}.swiftinterface`,
        `${module}.xcframework/${slice}/${module}.framework/${module}`,
      ])
      expect(files(out)).toEqual(['AppContracts.xcframework/Info.plist', 'NitroContracts.xcframework/Info.plist', 'Package.swift', ...slices('AppContracts'), ...slices('NitroContracts')].sort())
      const swiftinterface = readFileSync(join(out, slices('AppContracts')[1]!), 'utf8')
      expect(swiftinterface).toContain('AppContractsMarker')
      // The Objective-C half every pod has is not shipped, so nothing may import it.
      expect(swiftinterface).not.toContain('@_exported import AppContracts')
      expect(readFileSync(join(out, 'Package.swift'), 'utf8')).toContain('.library(name: "AppContracts", targets: ["AppContracts", "NitroContracts"])')
      expect(dirname(out)).toBe(join(dir, 'build'))
    }
  }, 60_000)
})
