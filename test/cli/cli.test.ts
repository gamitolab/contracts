import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextStep, run } from '../../src/cli/main'

const PKG = join(import.meta.dir, '..', '..')
const SAMPLES = join(PKG, 'test', 'generator', 'samples')
const scratches: string[] = []
afterAll(() => {
  for (const s of scratches) rmSync(s, { recursive: true, force: true })
})

/** A scratch project with the four sample contracts copied into `contracts/`. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'contracts-cli-'))
  scratches.push(dir)
  mkdirSync(join(dir, 'contracts'))
  for (const name of ['shop', 'orders', 'loyalty', 'back-handler']) copyFileSync(join(SAMPLES, `${name}.contract.ts`), join(dir, 'contracts', `${name}.contract.ts`))
  return dir
}

const outputs = ['--out', 'out']

function cli(cwd: string, ...args: string[]) {
  let stdout = ''
  let stderr = ''
  const code = run(args, { cwd, stdout: (s) => (stdout += `${s}\n`), stderr: (s) => (stderr += `${s}\n`) })
  return { code, stdout, stderr }
}

/** The built command, run by Node as an installed package runs it. */
function bin(cwd: string, ...args: string[]) {
  const result = spawnSync('node', [join(PKG, 'dist', 'cli', 'bin.js'), ...args], { cwd, encoding: 'utf8' })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** Every file under `dir` with its content, to compare a folder before and after a run. */
function snapshot(dir: string): Record<string, string> {
  return Object.fromEntries(filesUnder(dir).map((p) => [p, readFileSync(join(dir, p), 'utf8')]))
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((p) => statSync(join(dir, p)).isFile()).sort()
}

describe('contracts generate', () => {
  test('writes every output file and the manifest', () => {
    const dir = project()
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('wrote 43 files')
    expect(filesUnder(join(dir, 'out'))).toContain('contracts.manifest.json')
    expect(filesUnder(join(dir, 'out')).length).toBe(43)
  })

  test('a contract with diagnostics: prints them, exits non-zero and writes nothing', () => {
    const dir = project()
    writeFileSync(join(dir, 'contracts', 'bad.contract.ts'), "import type { Contract } from '@gamitolab/contracts'\nexport interface Bad extends Contract { a(): null }\n")
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('NULL_TYPE (rule 3): `null` is not a type of the contract language, alone or in a union. contract "Bad", member "a": null is not allowed in a contract')
    expect(r.stderr).toContain('bad.contract.ts:2:')
    expect(existsSync(join(dir, 'out'))).toBe(false)
  })

  test('is idempotent: a second run writes nothing and says so', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const before = filesUnder(join(dir, 'out')).map((p) => statSync(join(dir, 'out', p)).mtimeMs)
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('up to date, nothing written')
    expect(filesUnder(join(dir, 'out')).map((p) => statSync(join(dir, 'out', p)).mtimeMs)).toEqual(before)
  })

  test('takes paths in any order and gives the same output', () => {
    const a = project()
    const b = project()
    cli(a, 'generate', 'contracts/shop.contract.ts', 'contracts/orders.contract.ts', 'contracts/loyalty.contract.ts', 'contracts/back-handler.contract.ts', ...outputs)
    cli(b, 'generate', 'contracts/back-handler.contract.ts', 'contracts/loyalty.contract.ts', 'contracts/orders.contract.ts', 'contracts/shop.contract.ts', ...outputs)
    const files = filesUnder(join(a, 'out'))
    expect(filesUnder(join(b, 'out'))).toEqual(files)
    for (const f of files) expect(readFileSync(join(b, 'out', f), 'utf8')).toBe(readFileSync(join(a, 'out', f), 'utf8'))
  })

  test('removes the files of a contract that is gone, and only files the manifest lists', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Mine.swift'), '// not generated\n')
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('removed 6 files')
    expect(existsSync(join(dir, 'out', 'specs', 'Orders.nitro.ts'))).toBe(false)
    expect(existsSync(join(dir, 'out', 'js', 'orders.contract.generated.ts'))).toBe(false)
    expect(existsSync(join(dir, 'out', 'swift', 'facade', 'Mine.swift'))).toBe(true)
  })

  test('a contract whose name only changes case keeps its files, also on a disk that ignores case', () => {
    const dir = project()
    const contract = (name: string) =>
      writeFileSync(join(dir, 'api.contract.ts'), `import type { Contract } from '@gamitolab/contracts'\nexport interface ${name} extends Contract {\n  show(id: string): boolean\n}\n`)
    contract('OrdersAPI')
    cli(dir, 'generate', 'api.contract.ts', ...outputs)
    contract('OrdersApi')
    expect(cli(dir, 'generate', 'api.contract.ts', ...outputs).code).toBe(0)
    expect(filesUnder(join(dir, 'out'))).toContain('specs/OrdersApi.nitro.ts')
    expect(cli(dir, 'generate', 'api.contract.ts', ...outputs, '--check').stderr).toBe('')
  })

  test('writes the files of a changed contract when no generated file was edited', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const path = join(dir, 'contracts', 'orders.contract.ts')
    writeFileSync(path, readFileSync(path, 'utf8').replace('showOrder(id: string): boolean', 'showOrder(id: string, force: boolean): boolean'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/wrote \d+ files/)
    expect(readFileSync(join(dir, 'out', 'specs', 'Orders.nitro.ts'), 'utf8')).toContain('force')
    expect(cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs).code).toBe(0)
  })

  test('refuses to remove a left-over file that was changed since it was generated; writes and removes nothing', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const edited = join(dir, 'out', 'specs', 'Orders.nitro.ts')
    writeFileSync(edited, `${readFileSync(edited, 'utf8')}// a line added by hand\n`)
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const before = snapshot(join(dir, 'out'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stdout).toBe('')
    expect(r.stderr).toBe(
      'contracts: out/specs/Orders.nitro.ts was changed since it was generated, and this run would remove it; delete it or move it away, then run again\n' +
        'contracts: 1 file would be lost; nothing written, nothing removed\n',
    )
    expect(snapshot(join(dir, 'out'))).toEqual(before)

    // Once the file is out of the way, the same run goes through and removes the other files of that contract.
    rmSync(edited)
    const again = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(again.code).toBe(0)
    expect(again.stdout).toContain('removed 5 files')
    expect(existsSync(join(dir, 'out', 'js', 'orders.contract.generated.ts'))).toBe(false)
  })

  test('refuses to overwrite a generated file that was changed since it was generated; writes nothing', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), '// edited\n')
    const path = join(dir, 'contracts', 'orders.contract.ts')
    writeFileSync(path, readFileSync(path, 'utf8').replace('showOrder(id: string): boolean', 'showOrder(id: string, force: boolean): boolean'))
    const before = snapshot(join(dir, 'out'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toBe(
      'contracts: out/swift/facade/Shop.swift was changed since it was generated, and this run would overwrite it; delete it or move it away, then run again\n' +
        'contracts: 1 file would be lost; nothing written, nothing removed\n',
    )
    expect(snapshot(join(dir, 'out'))).toEqual(before)

    rmSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'))
    expect(cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs).code).toBe(0)
    expect(cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs).code).toBe(0)
  })

  test('a folder where a generated file was is a changed file: named and refused, as a file to overwrite or to remove', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    for (const path of [join(dir, 'out', 'swift', 'facade', 'Shop.swift'), join(dir, 'out', 'specs', 'Orders.nitro.ts')]) {
      rmSync(path)
      mkdirSync(path)
    }
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toBe(
      'contracts: out/swift/facade/Shop.swift was changed since it was generated, and this run would overwrite it; delete it or move it away, then run again\n' +
        'contracts: out/specs/Orders.nitro.ts was changed since it was generated, and this run would remove it; delete it or move it away, then run again\n' +
        'contracts: 2 files would be lost; nothing written, nothing removed\n',
    )
    expect(existsSync(join(dir, 'out', 'js', 'orders.contract.generated.ts'))).toBe(true)
    const check = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(check.code).toBe(1)
    expect(check.stderr).toContain('stale: out/swift/facade/Shop.swift')
  })

  test('a file the manifest does not list is not compared: without a manifest the output is written over what is there', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const expected = snapshot(join(dir, 'out'))
    rmSync(join(dir, 'out', 'contracts.manifest.json'))
    writeFileSync(join(dir, 'out', 'specs', 'Contracts.nitro.ts'), '// what was there before the first run\n')
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(snapshot(join(dir, 'out'))).toEqual(expected)
  })

  test('a file that already holds the new output is not a conflict, whatever the manifest says', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    rmSync(join(dir, 'out', 'contracts.manifest.json'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('wrote 1 files')
  })
})

test('never removes a file outside the output folders, even when the manifest lists it', () => {
  const dir = project()
  cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
  const manifestFile = join(dir, 'out', 'contracts.manifest.json')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  manifest.files.push({ path: '../../contracts/shop.contract.ts', sha256: '0' })
  writeFileSync(manifestFile, JSON.stringify(manifest))
  const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
  expect(r.code).toBe(0)
  expect(existsSync(join(dir, 'contracts', 'shop.contract.ts'))).toBe(true)
})

describe('contracts generate --check', () => {
  test('fresh output: exits 0 and writes nothing', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('up to date')
  })

  test('no output yet: exits non-zero, names the missing files, writes nothing', () => {
    const dir = project()
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('missing: out/specs/Shop.nitro.ts')
    expect(existsSync(join(dir, 'out'))).toBe(false)
  })

  test('a file edited by hand: exits non-zero and names it', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), '// edited\n')
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('stale: out/swift/facade/Shop.swift')
    expect(readFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), 'utf8')).toBe('// edited\n')
  })

  test('a contract changed since the last run: exits non-zero', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const path = join(dir, 'contracts', 'orders.contract.ts')
    writeFileSync(path, readFileSync(path, 'utf8').replace('showOrder(id: string): boolean', 'showOrder(id: string, force: boolean): boolean'))
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('stale: out/specs/Orders.nitro.ts')
  })

  test('a contract removed since the last run: its files are reported as left over', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('left over: out/specs/Orders.nitro.ts')
  })

  test('files changed by hand, left over or still generated: reports them and changes nothing', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'specs', 'Orders.nitro.ts'), '// edited\n')
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), '// edited\n')
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const before = snapshot(join(dir, 'out'))
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('left over: out/specs/Orders.nitro.ts')
    expect(r.stderr).toContain('stale: out/swift/facade/Shop.swift')
    expect(snapshot(join(dir, 'out'))).toEqual(before)
  })
})

describe('@gamitolab/contracts usage', () => {
  test('--help prints the usage with every option', () => {
    const r = cli(project(), '--help')
    expect(r.code).toBe(0)
    for (const option of ['--out', '--module', '--env', '--check', '--help', '-h']) expect(r.stdout).toContain(option)
  })

  test('without arguments it reads src/**/*.contract.ts and writes ./contracts', () => {
    const dir = project()
    mkdirSync(join(dir, 'src', 'shop'), { recursive: true })
    copyFileSync(join(SAMPLES, 'orders.contract.ts'), join(dir, 'src', 'shop', 'orders.contract.ts'))
    rmSync(join(dir, 'contracts'), { recursive: true })
    expect(cli(dir, 'generate')).toMatchObject({ code: 0, stderr: '' })
    expect(readFileSync(join(dir, 'contracts', 'index.ts'), 'utf8')).toContain("export * from './js/orders.contract.generated'")
  })

  test('an --out that is a file, or inside one, is a usage error', () => {
    const dir = project()
    for (const out of ['contracts/shop.contract.ts', 'contracts/shop.contract.ts/deeper']) {
      const r = cli(dir, 'generate', 'contracts/*.contract.ts', '--out', out)
      expect(r.code).toBe(2)
      expect(r.stderr).toContain(`--out ${out}`)
    }
  })

  test('the environment follows the app, and --env overrides it', () => {
    const dir = project()
    const environment = () => JSON.parse(readFileSync(join(dir, 'out', 'nitro.json'), 'utf8')).environment
    const generate = (...more: string[]) => cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs, ...more)
    expect(generate().code).toBe(0)
    expect(environment()).toBe('react-native')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'nitro-ui-renderer': '0.7.0' } }))
    expect(generate().code).toBe(0)
    expect(environment()).toBe('bare')
    expect(generate('--env', 'react-native').code).toBe(0)
    expect(environment()).toBe('react-native')
    expect(generate('--env', 'web').code).toBe(2)
  })

  test('the build files follow the environment: each framework finds the module and its Nitro package', () => {
    const dir = project()
    const install = (path: string, version: string) => {
      mkdirSync(join(dir, 'node_modules', path), { recursive: true })
      writeFileSync(join(dir, 'node_modules', path, 'package.json'), JSON.stringify({ name: path.split('/node_modules/').at(-1), version }))
    }
    const read = (path: string) => readFileSync(join(dir, 'out', path), 'utf8')
    const generate = (env: string) => expect(cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs, '--env', env).code).toBe(0)

    // Nitro UI brings its own copy of Nitro, which an isolated install keeps below its command line.
    install('nitro-ui-cli', '0.7.0')
    install('nitro-ui-cli/node_modules/nitro-core', '1.0.0-alpha.9')
    generate('nitro-ui')
    expect(JSON.parse(read('package.json')).dependencies).toEqual({ 'nitro-core': '1.0.0-alpha.9' })
    expect(JSON.parse(read('package.json')).swiftpmConfig).toBeUndefined()
    expect(read('specs/Shop.nitro.ts')).toContain("from 'nitro-core'")
    expect(read('android/nitro-ui.gradle')).toContain('"../../node_modules/@gamitolab/contracts/android/nitro-ui.gradle"')

    generate('react-native')
    expect(JSON.parse(read('package.json')).dependencies).toBeUndefined()
    expect(JSON.parse(read('package.json')).swiftpmConfig.dependencies).toContain('react-native-nitro-modules')
    expect(read('specs/Shop.nitro.ts')).toContain("from 'react-native-nitro-modules'")
    // Nitro UI compiles every source below android/src/main, so nothing that needs React Native is there.
    expect(filesUnder(join(dir, 'out', 'android', 'src'))).toEqual(['main/AndroidManifest.xml'])
  })

  test('the module is written for the line of the installed nitrogen, and an unknown one is refused by name', () => {
    const dir = project()
    const install = (version: string) => {
      mkdirSync(join(dir, 'node_modules', 'nitrogen'), { recursive: true })
      writeFileSync(join(dir, 'node_modules', 'nitrogen', 'package.json'), JSON.stringify({ name: 'nitrogen', version }))
    }
    const generate = () => cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const files = () => filesUnder(join(dir, 'out'))

    install('1.0.0-alpha.nightly.137')
    expect(generate().code).toBe(0)
    expect(files()).toContain('Package.swift')

    // CocoaPods: the Swift the app imports is a pod of its own, in a package of its own.
    install('0.37.2')
    expect(generate().code).toBe(0)
    expect(files()).not.toContain('Package.swift')
    const core = readFileSync(join(dir, 'out', 'AppContractsCore.podspec'), 'utf8')
    expect(core).toContain('s.dependency "AppContracts"')
    expect(core).toContain('"SWIFT_EMIT_MODULE_INTERFACE" => "NO"') // or an app that also builds a framework does not compile
    expect(files()).toContain('swift/facade/AppContracts.podspec')
    expect(JSON.parse(readFileSync(join(dir, 'out', 'swift', 'facade', 'package.json'), 'utf8')).name).toBe('app-contracts-swift')
    expect(JSON.parse(readFileSync(join(dir, 'out', 'nitro.json'), 'utf8')).autolinking.AppContractsRegistry.ios.language).toBe('swift')

    install('0.12.0')
    const refused = generate()
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('nitrogen 0.12.0 is not supported')
    expect(refused.stderr).toContain('nothing written')
  })

  test('a type that the installed line of Nitro cannot build is refused before anything is written', () => {
    const dir = project()
    const install = (version: string) => {
      mkdirSync(join(dir, 'node_modules', 'nitrogen'), { recursive: true })
      writeFileSync(join(dir, 'node_modules', 'nitrogen', 'package.json'), JSON.stringify({ name: 'nitrogen', version }))
    }
    writeFileSync(join(dir, 'contracts', 'days.contract.ts'), "import type { Contract } from '@gamitolab/contracts'\n\nexport interface Days extends Contract {\n  openDays(): boolean[]\n}\n")
    const generate = (...more: string[]) => cli(dir, 'generate', 'contracts/days.contract.ts', ...outputs, ...more)

    install('0.37.2')
    for (const more of [[], ['--check']]) {
      const refused = generate(...more)
      expect(refused.code).toBe(1)
      expect(refused.stdout).toBe('')
      expect(refused.stderr.split('\n').filter(Boolean)).toEqual([
        'contracts/days.contract.ts:4:3: NITRO_LIMIT contract "Days", member "openDays": Nitro 0.37 does not build a list of booleans; make it a list of a named type, such as `{ isOn: boolean }`',
        'contracts: 1 diagnostic; nothing written',
      ])
      expect(existsSync(join(dir, 'out'))).toBe(false)
    }

    install('1.0.0-alpha.nightly.137')
    expect(generate().code).toBe(0)
  })

  test('the command says how to add the module until the app depends on it', () => {
    const dir = project()
    mkdirSync(join(dir, 'node_modules', 'nitrogen'), { recursive: true })
    const nitrogen = (version: string) => writeFileSync(join(dir, 'node_modules', 'nitrogen', 'package.json'), JSON.stringify({ name: 'nitrogen', version }))
    const app = (dependencies: Record<string, string>) => writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies }))
    const next = () => nextStep(['generate', 'contracts/*.contract.ts', '--out', 'out'], dir)

    nitrogen('1.0.0-alpha.nightly.137')
    app({ 'react-native': '0.89.1' })
    expect(next()).toBe('add the module to the app: npm install ./out')
    app({ 'react-native': '0.89.1', 'app-contracts': 'file:./out' })
    expect(next()).toBeUndefined()
    app({ 'nitro-ui-renderer': '0.7.0' })
    expect(next()).toContain('"workspaces"')
    nitrogen('0.37.2')
    app({ 'react-native': '0.88.2' })
    expect(next()).toBe('add the module to the app: npm install ./out ./out/swift/facade')
  })

  test('--module names the Swift module, the Kotlin package, the C++ library and the npm package', () => {
    const dir = project()
    expect(cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs, '--module', 'ShopContracts').code).toBe(0)
    expect(filesUnder(join(dir, 'out'))).toContain('kotlin/facade/shopcontracts/Shop.kt')
    expect(JSON.parse(readFileSync(join(dir, 'out', 'package.json'), 'utf8')).name).toBe('shop-contracts')
    expect(readFileSync(join(dir, 'out', 'Package.swift'), 'utf8')).toContain('name: "ShopContractsCore"')
    for (const bad of ['shop', 'NitroUIThing', 'NitroContracts', 'Shop-Contracts', 'A'.repeat(25)]) {
      expect(cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs, '--module', bad).code).toBe(2)
    }
  })

  test('-h prints the same usage as --help and exits 0', () => {
    const help = cli(PKG, '--help')
    for (const args of [['-h'], ['generate', '-h'], ['generate', 'x.contract.ts', '-h']]) {
      const r = cli(PKG, ...args)
      expect(r.code).toBe(0)
      expect(r.stderr).toBe('')
      expect(r.stdout).toBe(help.stdout)
    }
    const built = bin(PKG, '-h')
    expect(built.code).toBe(0)
    expect(built.stdout).toBe(help.stdout)
  })

  // One line that names the argument, then the pointer to --help: no stack trace, no file-system error code.
  const usageError = (r: { code: number | null; stdout: string; stderr: string }, message: string) => {
    expect(r.stderr).toBe(`contracts: ${message}\nRun contracts --help for the usage.\n`)
    expect(r.stdout).toBe('')
    expect(r.code).toBe(2)
  }

  test('a directory given as a contract file is a usage error that names it', () => {
    const dir = project()
    const message = "contracts is a directory; give contract files or a pattern such as 'contracts/**/*.contract.ts'"
    usageError(cli(dir, 'generate', 'contracts', ...outputs), message)
    usageError(bin(dir, 'generate', 'contracts', ...outputs), message)
    expect(existsSync(join(dir, 'out'))).toBe(false)
  })

  test('a pattern that matches only directories matches no file', () => {
    const dir = project()
    usageError(cli(dir, 'generate', 'contr*', ...outputs), 'no file matches contr*')
  })

  test('an unknown command and an unknown short option are usage errors that name them', () => {
    usageError(cli(PKG, 'frobnicate'), 'unknown command "frobnicate"; the commands are "generate" and "frameworks"')
    usageError(bin(PKG, 'frobnicate', 'x.contract.ts'), 'unknown command "frobnicate"; the commands are "generate" and "frameworks"')
    usageError(cli(PKG, 'generate', 'x.contract.ts', ...outputs, '-x'), 'unknown option -x')
  })

  test('an unknown option is a usage error', () => {
    const r = cli(PKG, 'generate', 'x.contract.ts', ...outputs, '--fast')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('--fast')
  })

  test('a pattern that matches no file is an error', () => {
    const dir = project()
    const r = cli(dir, 'generate', 'nowhere/*.contract.ts', ...outputs)
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('nowhere/*.contract.ts')
  })

  test('the package bin runs the command', () => {
    const manifest = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
    expect(manifest.bin).toEqual({ contracts: 'dist/cli/bin.js' })
    // The built bin, run by Node as an installed package runs it (`bun scripts/build.ts` writes it).
    const bin = join(PKG, manifest.bin.contracts)
    expect(readFileSync(bin, 'utf8')).toStartWith('#!/usr/bin/env node\n')
    const result = spawnSync('node', [bin, '--help'], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('contracts generate')
  })
})

describe('a shipped file that is a link into a store outside the output folders', () => {
  // With Bun's `hardlink` backend an installed package's files are hard links into Bun's global cache, and with its
  // `symlink` backend they are symbolic links into it. The run must replace the link, never write through it.
  function linkedPlaceholder(kind: 'hardlink' | 'symlink') {
    const dir = project()
    const store = join(dir, 'store')
    mkdirSync(store)
    const shipped = '// the placeholder the package ships\n'
    writeFileSync(join(store, 'Contracts.nitro.ts'), shipped)
    mkdirSync(join(dir, 'out', 'specs'), { recursive: true })
    const placeholder = join(dir, 'out', 'specs', 'Contracts.nitro.ts')
    if (kind === 'hardlink') linkSync(join(store, 'Contracts.nitro.ts'), placeholder)
    else symlinkSync(join(store, 'Contracts.nitro.ts'), placeholder)
    return { dir, store, shipped, placeholder }
  }

  for (const kind of ['hardlink', 'symlink'] as const) {
    test(`generate replaces a ${kind} and leaves the file it pointed at unchanged`, () => {
      const { dir, store, shipped, placeholder } = linkedPlaceholder(kind)
      const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
      expect(r.stderr).toBe('')
      expect(r.code).toBe(0)
      expect(readFileSync(join(store, 'Contracts.nitro.ts'), 'utf8')).toBe(shipped)
      expect(lstatSync(placeholder).isSymbolicLink()).toBe(false)
      expect(lstatSync(placeholder).nlink).toBe(1)
      expect(readFileSync(placeholder, 'utf8')).toContain('export declare class Contracts extends HybridObject')
      // No temporary file is left next to the outputs.
      expect(readdirSync(join(dir, 'out', 'specs')).filter((name) => name.includes('.tmp'))).toEqual([])
    })
  }
})
