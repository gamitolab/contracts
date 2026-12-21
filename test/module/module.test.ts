/**
 * The package is a Nitro module: `nitro.json`, the `#nitro/*` imports, the exact `nitro-core` pin, and the
 * generated code under `generated/` that `Package.swift` and the Android library compile. The package ships no
 * contract code: `generated/` holds a placeholder spec, the generator's registry for no contract, which nitrogen (and
 * so `nitro-ui prepare`) accepts; the Swift and Gradle builds of the library stop with a message naming
 * `contracts generate` until it has run.
 *
 * Nitrogen and Nitro UI's CLI are devDependencies of the package (`test/support/upstream.ts`); this file fails when
 * they are not installed.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../../src/cli/main'
import { FRAMEWORK_CLI, NITROGEN, NITRO_CORE, PKG } from '../support/upstream'
import { KOTLIN, NITRO_MODULE, PACKAGE_NAME, SWIFT, nitroConfig } from '../../src/generator/emit/names'
import { emptyRegistrySpec } from '../../src/generator/emit/spec'

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

describe('the package as a Nitro module', () => {
  test('nitro.json is exactly nitroConfig()', () => {
    expect(json(join(PKG, 'nitro.json'))).toEqual(nitroConfig())
  })

  test('nitrogen ignores the test folder, whose golden specs are not part of the module', () => {
    expect(nitroConfig().ignorePaths).toContain('**/test/**')
  })

  test('package.json maps #nitro/* to nitrogen output and pins nitro-core like the framework', () => {
    const manifest = json(join(PKG, 'package.json'))
    expect(manifest.imports['#nitro/*']).toBe('./nitrogen/generated/shared/javascript/*.cjs')
    const framework = json(join(FRAMEWORK_CLI, 'package.json'))
    expect(manifest.dependencies[NITRO_MODULE.runtimePackage]).toBe(framework.dependencies['nitro-core'])
    // The tests run the nitrogen this package installs; it is the one `nitro-ui prepare` runs.
    expect(manifest.devDependencies['nitro-ui-cli']).toBe(framework.version)
    expect(manifest.devDependencies.nitrogen).toBe(framework.dependencies.nitrogen)
    expect(json(join(NITROGEN, '..', '..', 'package.json')).version).toBe(framework.dependencies.nitrogen)
  })

  test('Package.swift names the module of nitro.json as its product and compiles generated/', () => {
    const manifest = readFileSync(join(PKG, 'Package.swift'), 'utf8')
    expect(manifest).toContain(`let name = "${NITRO_MODULE.appleModule}"`)
    expect(manifest).toContain('"generated/swift/facade"')
    expect(manifest).toContain('"generated/swift/core"')
  })
})

const GENERATE = 'contracts generate'

/** A copy of the package's module files as an app gets them, with nitro-core resolvable, in a scratch folder. */
function shippedModule(): string {
  const dir = mkdtempSync(join(tmpdir(), 'contracts-shipped-'))
  for (const name of ['nitro.json', 'package.json', 'generated']) cpSync(join(PKG, name), join(dir, name), { recursive: true })
  mkdirSync(join(dir, 'node_modules'))
  symlinkSync(NITRO_CORE, join(dir, 'node_modules', 'nitro-core'))
  return dir
}

describe('the package ships no contract code', () => {
  test('the only committed files of generated/ are its README and the placeholder spec; nitrogen/generated is not committed', () => {
    const listed = spawnSync('git', ['ls-files', 'generated', 'nitrogen'], { cwd: PKG, encoding: 'utf8' })
    expect(listed.status).toBe(0)
    expect(listed.stdout.trim().split('\n').sort()).toEqual(['generated/README.md', 'generated/specs/Contracts.nitro.ts'])
  })

  test("the placeholder spec is the generator's registry for no contract, and nitrogen (what nitro-ui prepare runs) accepts it", () => {
    // Regenerate it with: bun -e "import { emptyRegistrySpec } from './src/generator/emit/spec'; await Bun.write('generated/specs/Contracts.nitro.ts', emptyRegistrySpec())"
    expect(readFileSync(join(PKG, 'generated', 'specs', 'Contracts.nitro.ts'), 'utf8')).toBe(emptyRegistrySpec())
    const dir = shippedModule()
    try {
      const result = spawnSync(process.execPath, [NITROGEN, '.', '--out', 'nitrogen/generated'], { cwd: dir, encoding: 'utf8' })
      expect(`${result.stdout}${result.stderr}`).not.toContain('error')
      expect(result.status).toBe(0)
      expect(existsSync(join(dir, 'nitrogen', 'generated', 'android', `${NITRO_MODULE.cxxLibName}+autolinking.cmake`))).toBe(true)
      // The library's own builds still stop: neither Swift nor Kotlin facade code is shipped.
      expect(existsSync(join(dir, 'generated', 'swift'))).toBe(false)
      expect(existsSync(join(dir, 'generated', 'kotlin'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the generator replaces the placeholder, and nitrogen then succeeds', () => {
    const dir = shippedModule()
    try {
      let out = ''
      const code = run(
        ['generate', join(PKG, 'test/generator/samples/*.contract.ts'), '--js', 'generated/js', '--specs', 'generated/specs', '--swift', 'generated/swift', '--kotlin', 'generated/kotlin'],
        { cwd: dir, stdout: (s) => (out += `${s}\n`), stderr: (s) => (out += `${s}\n`) },
      )
      expect(out).not.toContain('error')
      expect(code).toBe(0)
      expect(readFileSync(join(dir, 'generated', 'specs', 'Contracts.nitro.ts'), 'utf8')).not.toBe(emptyRegistrySpec())
      const result = spawnSync(process.execPath, [NITROGEN, '.', '--out', 'nitrogen/generated'], { cwd: dir, encoding: 'utf8' })
      expect(result.status).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the Swift package compiles an #error naming the command when generated/swift/facade has no Swift file', () => {
    const manifest = readFileSync(join(PKG, 'Package.swift'), 'utf8')
    expect(manifest).toContain('let contractsGenerated = hasSwiftFiles("generated/swift/facade")')
    expect(manifest).toContain('(contractsGenerated ? ["generated/swift/facade"] : ["ios/NotGenerated"])')
    const error = readFileSync(join(PKG, 'ios', 'NotGenerated', 'NotGenerated.swift'), 'utf8')
    expect(error).toContain(`#error("contracts: the app's contract code was not generated. Run \`${GENERATE}\``)
  })

  test('the Gradle library stops with a message naming the command when generated/kotlin/facade has no Kotlin file', () => {
    const build = readFileSync(join(PKG, 'android', 'library', 'build.gradle.kts'), 'utf8')
    expect(build).toContain('if (file("../../generated/kotlin/facade").walkTopDown().none { it.isFile && it.extension == "kt" }) {')
    expect(build).toContain(`Run \`${GENERATE}\``)
  })
})

describe('module names without the prefix Nitro UI reserves for its own modules', () => {
  test('the Swift facade, the Nitro core and the Android C++ library take names outside that prefix', () => {
    expect(SWIFT.facadeModule).toBe('NitroContracts')
    expect(NITRO_MODULE.appleModule).toBe('NitroContractsCore')
    expect(SWIFT.coreModule).toBe('NitroContractsCore')
    expect(NITRO_MODULE.cxxLibName).toBe('NitroContractsCore')
  })

  test('the Kotlin package and the npm package name do not change', () => {
    expect(KOTLIN.facadePackage).toBe('com.gamitolab.contracts')
    expect(KOTLIN.corePackage).toBe('com.margelo.nitro.contracts')
    expect(PACKAGE_NAME).toBe('@gamitolab/contracts')
  })

  test('Package.swift names the facade target of the name table', () => {
    const manifest = readFileSync(join(PKG, 'Package.swift'), 'utf8')
    expect(manifest).toContain(`let facade = "${SWIFT.facadeModule}"`)
    expect(manifest).toContain(`"ios/Sources/${SWIFT.facadeModule}"`)
  })

  test("the CLI's own discoverModules accepts the package as an app dependency", async () => {
    // The module discovery of Nitro UI's CLI, loaded from the installed package's sources (it has no export for it).
    const { discoverModules } = await import(join(FRAMEWORK_CLI, 'src', 'nativeModules.ts'))
    const app = mkdtempSync(join(tmpdir(), 'contracts-discover-'))
    try {
      mkdirSync(join(app, 'node_modules'))
      writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'discover', private: true, dependencies: { [PACKAGE_NAME]: '0.0.0' } }))
      symlinkSync(PKG, join(app, 'node_modules', PACKAGE_NAME))
      const found = await discoverModules(app, [])
      expect(found).toEqual([
        {
          directory: expect.stringMatching(/@gamitolab/contracts$/),
          name: NITRO_MODULE.appleModule,
          wrapper: `app-${NITRO_MODULE.appleModule.toLowerCase()}`,
          namespace: NITRO_MODULE.cxxNamespace.join('::'),
          androidLibrary: NITRO_MODULE.cxxLibName,
        },
      ])
    } finally {
      rmSync(app, { recursive: true, force: true })
    }
  })
})
