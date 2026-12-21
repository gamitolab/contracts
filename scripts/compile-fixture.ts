/**
 * Compiles this package as a Nitro module against the Nitro UI version the repository installs and the base it binds
 * to, with a contract set generated into `generated/`. The package ships that folder empty, so the `generate` step
 * comes first. Compile only: nothing runs on a device.
 *
 *   bun scripts/compile-fixture.ts [generate] [discover] [ios] [android]   (no step: all four, in that order)
 *   bun scripts/compile-fixture.ts reset                                   (put back the shipped `generated/`)
 *   CONTRACT_SET=wide bun scripts/compile-fixture.ts                       (another golden set; default `samples`)
 *
 * - generate: removes `generated/` and `nitrogen/generated` (nitrogen's file names carry the module name and the
 *   contract names, so old files would survive), runs `contracts generate` on the contract set into
 *   `generated/`, then the installed nitrogen into `nitrogen/generated`, exactly as `nitro-ui prepare` runs it
 *   (`<bun> nitrogen.js . --out …`). None of it is committed (the package's `.gitignore`); the generator replaces
 *   the committed placeholder `generated/specs/Contracts.nitro.ts`.
 * - reset: removes `generated/` and `nitrogen/generated` and writes the shipped placeholder and README back from the
 *   last commit (`test/module/module.test.ts` checks them). Without the `generate` step, ios and android show the
 *   build's own "not generated" message.
 * - discover: asks the CLI's own `discoverModules` about a scratch app that depends on this package and on the base,
 *   prints the module records it returns and fails the script if it refuses the package. The ios and android steps
 *   use those records, so they always run discovery first.
 * - ios: lays out `.nitro/native` in a scratch folder with the CLI's own `linkNativePackages` and
 *   `linkSwiftPackage` (what `prepare` does for an app), then `xcodebuild` builds the product named in `nitro.json`
 *   for the generic iOS Simulator.
 * - android: writes `.nitro/android` with the CLI's own `prepareAndroid` and a Gradle root that includes the
 *   runtime project, the base's library and this package's library (`android/library`), then compiles the library's
 *   Kotlin and the runtime's native library (with this module's JNI code) for arm64-v8a.
 *
 * Nitro UI's CLI and nitrogen are the ones this package installs (`test/support/upstream.ts`); the base is the
 * repository's `packages/nitro-ui-brownfield`. Everything except `generated/` and `nitrogen/generated` is written
 * under the scratch folder: `$CONTRACT_SCRATCH` when set, otherwise a new `mktemp -d` folder. The folder is kept and
 * printed.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { FRAMEWORK_CLI as CLI, NITROGEN, PKG } from '../test/support/upstream'

const REPO = join(PKG, '..', '..')
// Nitro UI's CLI has no export for these functions; they are loaded from the installed package's sources.
const cli = (file: string) => import(join(CLI, 'src', file))

/** The CLI's `NativeModule` record (`src/nativeModules.ts` of nitro-ui-cli). */
type NativeModule = { directory: string; name: string; wrapper: string; namespace: string; androidLibrary: string }

const scratch = process.env.CONTRACT_SCRATCH ?? mkdtempSync(join(tmpdir(), 'contracts-compile-'))
mkdirSync(scratch, { recursive: true })
console.log(`scratch: ${scratch}`)

function sh(command: string[], cwd: string, log?: string): number {
  console.log(`$ (cd ${cwd} && ${command.join(' ')})${log ? ` > ${log}` : ''}`)
  const result = spawnSync(command[0]!, command.slice(1), { cwd, encoding: 'utf8', stdio: log ? 'pipe' : 'inherit', maxBuffer: 1 << 30 })
  if (log) writeFileSync(log, `${result.stdout ?? ''}${result.stderr ?? ''}`)
  console.log(`exit ${result.status}`)
  return result.status ?? 1
}

/** The contract sets of the golden tests (`test/emit/helpers.ts`), as the generator command's inputs. */
const SETS: Record<string, string[]> = {
  samples: ['test/generator/samples/*.contract.ts'],
  wide: ['test/fixtures/wide/wide.contract.ts', 'test/fixtures/wide/extra.contract.ts'],
  long: ['test/fixtures/long/long.contract.ts'],
  returns: ['test/fixtures/returns/returns.contract.ts'],
}
const set = process.env.CONTRACT_SET ?? 'samples'
if (SETS[set] === undefined) {
  console.log(`unknown CONTRACT_SET ${set}; one of ${Object.keys(SETS).join(', ')}`)
  process.exit(1)
}
console.log(`contract set: ${set}`)

function generate() {
  for (const out of ['generated', join('nitrogen', 'generated')]) rmSync(join(PKG, out), { recursive: true, force: true })
  const outputs = ['--js', 'generated/js', '--specs', 'generated/specs', '--swift', 'generated/swift', '--kotlin', 'generated/kotlin']
  if (sh([process.execPath, 'src/cli/bin.ts', 'generate', ...SETS[set]!, ...outputs], PKG) !== 0) process.exit(1)
  if (sh([process.execPath, NITROGEN, '.', '--out', 'nitrogen/generated'], PKG) !== 0) process.exit(1)
}

/** The base this package binds to, as the repository has it. */
const BASE = join(REPO, 'packages', 'nitro-ui-brownfield')

/**
 * A scratch app whose dependencies are this package and the base, as an app would install them: `nitro-ui prepare`
 * discovers native modules among the app's own dependencies only.
 */
function scratchApp(): string {
  const root = join(scratch, 'app')
  mkdirSync(join(root, 'node_modules'), { recursive: true })
  const version = (directory: string) => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).version as string
  const dependencies = { 'nitro-ui-brownfield': version(BASE), '@gamitolab/contracts': version(PKG) }
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'contract-compile', private: true, dependencies }, null, 2)}\n`)
  for (const [name, target] of [['@gamitolab/contracts', PKG], ['nitro-ui-brownfield', BASE]] as const) {
    const link = join(root, 'node_modules', name)
    if (!existsSync(link)) symlinkSync(target, link)
  }
  return root
}

/** The CLI's real discovery on the scratch app: this package's module and the base's; exits with 1 otherwise. */
async function discover(): Promise<{ module: NativeModule; base: NativeModule }> {
  const { discoverModules } = await cli('nativeModules.ts')
  let found: NativeModule[]
  try {
    found = await discoverModules(scratchApp(), [])
  } catch (error) {
    console.log(`discoverModules refused: ${(error as Error).message}`)
    process.exit(1)
  }
  console.log(`discoverModules: ${JSON.stringify(found)}`)
  const name = JSON.parse(readFileSync(join(PKG, 'nitro.json'), 'utf8')).apple.moduleName as string
  const baseName = JSON.parse(readFileSync(join(BASE, 'nitro.json'), 'utf8')).apple.moduleName as string
  const module = found.find((m) => m.name === name)
  const base = found.find((m) => m.name === baseName)
  if (found.length !== 2 || module === undefined || base === undefined) {
    console.log(`discoverModules did not return exactly this package's module ${name} and the base's ${baseName}`)
    process.exit(1)
  }
  return { module, base }
}

async function ios({ module, base }: { module: NativeModule; base: NativeModule }): Promise<number> {
  const { linkNativePackages } = await cli('linkNativePackages.ts')
  const { linkSwiftPackage } = await cli('nativeModules.ts')
  const { packageDirectory } = await cli('packageDirectory.ts')
  const native = join(scratch, 'app', '.nitro', 'native')
  await linkNativePackages({ directory: native, frameworkDirectory: CLI, moduleNames: [module.wrapper, base.wrapper, 'layout-provider'] })
  // The layout provider `prepare` links for an app that configures none.
  await linkSwiftPackage(join(native, 'layout-provider'), packageDirectory('nitro-ui-layout-starlight', CLI), true)
  // The base's wrapper sits next to this package's, where `Package.swift` looks for it (`../app-nitrobrownfieldcore`).
  await linkSwiftPackage(join(native, base.wrapper), BASE, false)
  const wrapper = join(native, module.wrapper)
  await linkSwiftPackage(wrapper, PKG, false)
  const destination = 'generic/platform=iOS Simulator'
  const derived = join(scratch, 'ios-derived-data')
  return sh(['xcodebuild', '-scheme', module.name, '-destination', destination, '-derivedDataPath', derived, '-skipPackagePluginValidation', 'build'], wrapper, join(scratch, 'ios-build.log'))
}

async function android({ module, base }: { module: NativeModule; base: NativeModule }): Promise<number> {
  const { prepareAndroid } = await cli('prepareAndroid.ts')
  const { packageDirectory } = await cli('packageDirectory.ts')
  const root = scratchApp()
  const provider = packageDirectory('nitro-ui-layout-starlight', CLI)
  await prepareAndroid(root, CLI, [base, module], provider)
  const project = join(root, 'android')
  mkdirSync(project, { recursive: true })
  // The plugin versions and Gradle properties of the repository's Android example host.
  const host = join(REPO, 'examples', 'android', 'android')
  const plugin = (id: string) => {
    const version = new RegExp(`id\\("${id.replaceAll('.', '\\.')}"\\) version "([^"]+)"`).exec(readFileSync(join(host, 'build.gradle.kts'), 'utf8'))?.[1]
    if (version === undefined) throw new Error(`${host}/build.gradle.kts does not pin ${id}`)
    return version
  }
  const agp = plugin('com.android.application')
  const kotlin = plugin('org.jetbrains.kotlin.android')
  const plugins = [`id("com.android.application") version "${agp}" apply false`, `id("com.android.library") version "${agp}" apply false`, `id("org.jetbrains.kotlin.android") version "${kotlin}" apply false`]
  writeFileSync(join(project, 'build.gradle.kts'), `plugins {\n${plugins.map((line) => `  ${line}`).join('\n')}\n}\n`)
  writeFileSync(join(project, 'gradle.properties'), readFileSync(join(host, 'gradle.properties'), 'utf8'))
  writeFileSync(join(project, 'settings.gradle.kts'), androidSettings())
  const gradlew = join(PKG, 'android', 'gradlew')
  // Compile only: this library's Kotlin (with the base's, which it binds to), and `:runtime`'s native build, which
  // compiles nitrogen's JNI code of this module and of the base through `modules.cmake`. The Nitro UI plugin hangs the app's JavaScript bundle off `preBuild`; there is
  // no app here and nothing compiled reads the bundle, so that one task is excluded.
  const tasks = [':gamitolab_contracts:compileDebugKotlin', ':runtime:externalNativeBuildDebug']
  const skip = ['-x', ':runtime:bundleDebugJavaScript']
  // The image task reads the bundle's image folder; without the bundle that folder is empty, but it must exist.
  mkdirSync(join(root, '.nitro', 'android', 'runtime-build', 'generated', 'nitroUI', 'images', 'debug'), { recursive: true })
  return sh([gradlew, '-p', project, '--no-daemon', '-PnitroUIAbis=arm64-v8a', ...tasks, ...skip], project, join(scratch, 'android-build.log'))
}

/** The settings of a source-built host's Gradle build without the app: the runtime, the base and this library. */
function androidSettings(): string {
  return `pluginManagement {
  val nitro = java.util.Properties()
  file("../.nitro/android/paths.properties").reader(Charsets.UTF_8).use { nitro.load(it) }
  includeBuild(File(nitro.getProperty("cliDirectory"), "android/gradle-plugin"))
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories { google(); mavenCentral() }
}
rootProject.name = "ContractCompile"
val nitro = java.util.Properties()
file("../.nitro/android/paths.properties").reader(Charsets.UTF_8).use { nitro.load(it) }
include(":runtime", ":nitro-ui-brownfield", ":gamitolab_contracts")
project(":runtime").projectDir = file(nitro.getProperty("runtimeDirectory"))
project(":nitro-ui-brownfield").projectDir = file("../node_modules/nitro-ui-brownfield/android/library")
project(":gamitolab_contracts").projectDir = file("../node_modules/@gamitolab/contracts/android/library")
val configDirectory = nitro.getProperty("configDirectory")
gradle.beforeProject { extensions.extraProperties.set("nitroUIConfigDirectory", configDirectory) }
`
}

/** The files of `generated/` the package ships. */
const SHIPPED = ['generated/README.md', 'generated/specs/Contracts.nitro.ts']

/** Back to what the package ships: no generated code, the placeholder and README as the last commit has them. */
function reset() {
  for (const out of ['generated', join('nitrogen', 'generated')]) rmSync(join(PKG, out), { recursive: true, force: true })
  for (const file of SHIPPED) {
    const shown = spawnSync('git', ['show', `HEAD:${relative(REPO, join(PKG, file))}`], { cwd: REPO, encoding: 'utf8' })
    if (shown.status !== 0) {
      console.log(`cannot read ${file} from the last commit: ${shown.stderr}`)
      process.exit(1)
    }
    mkdirSync(dirname(join(PKG, file)), { recursive: true })
    writeFileSync(join(PKG, file), shown.stdout)
  }
  console.log(`restored ${SHIPPED.join(', ')}`)
}

const steps = process.argv.slice(2)
if (steps.includes('reset')) {
  reset()
  process.exit(0)
}
const wants = (step: string) => steps.length === 0 || steps.includes(step)
let failed = false
if (wants('generate')) generate()
const modules = wants('discover') || wants('ios') || wants('android') ? await discover() : undefined
if (modules && wants('ios')) failed = (await ios(modules)) !== 0 || failed
if (modules && wants('android')) failed = (await android(modules)) !== 0 || failed
console.log(`scratch kept: ${scratch}`)
process.exit(failed ? 1 : 0)
