/**
 * The generator command. `run` writes the module from the contracts, with its I/O injected, so tests call it in process;
 * `bin.ts` wires it to the process and runs nitrogen on the result.
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { formatDiagnostic } from '../generator/diagnostics'
import { emitModule, manifestHashes, manifestPath, type EmittedFile, type Manifest, type OutputRoots } from '../generator/emit'
import { DEFAULT_MODULE, GENERATOR_BIN, isModuleName, MODULE_NAME_MAX, moduleNames, PACKAGE_NAME, type NitroEnvironment } from '../generator/emit/names'
import { readContracts } from '../generator/reader'
import { SWIFT_PACKAGE_FOLDER, swiftPackage } from '../generator/pods'
import type { NitroLine } from '../generator/emit/nitro'
import { frameworks, type FrameworksOptions } from './frameworks'
import { lineOf, locate, unsupported } from './toolchain'

export interface Io {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export const DEFAULT_OUT = 'contracts'
const FRAMEWORKS_OUT = 'build/contracts'
const DEFAULT_INPUT = 'src/**/*.contract.ts'

export const USAGE = `Usage: ${GENERATOR_BIN} <command> [options], in the app's folder

${GENERATOR_BIN} generate [contract files or patterns...]
  Reads the contracts, checks them, and writes a module with their TypeScript, Swift and Kotlin into the app. Nothing
  is written when any contract has a problem. Run it after a contract changes.

  contracts files    default 'src/**/*.contract.ts'
  --out <dir>        the folder of the generated module (default ${DEFAULT_OUT})
  --module <name>    the Swift module the app imports (default ${DEFAULT_MODULE}); the other names derive from it
  --env <name>       react-native or nitro-ui; by default, the one package.json depends on
  --check            write nothing; exit 1 when the output on disk is missing, stale or left over

${GENERATOR_BIN} frameworks
  For a native app that gets the React Native app as a framework: writes the Swift interface of the contracts, as
  XCFrameworks in a Swift package. Run it after the tool that builds that framework.

  --products <dir>   the build products (by default, where React Native Brownfield or Expo Brownfield leave them)
  --out <dir>        the folder of the Swift package (default ${FRAMEWORKS_OUT})
  --configuration <name>   the configuration that was built (default Release)
  --module <name>    the Swift module the app imports (default ${DEFAULT_MODULE})

  --help, -h         print this text

Exit codes: 0 done or up to date, 1 a contract has a problem or the output cannot be written, 2 usage error.
A generated file that was edited by hand is never overwritten: the run names it and stops.`

interface Options {
  inputs: string[]
  out: string
  module: string
  env: NitroEnvironment | undefined
  check: boolean
  help: boolean
}

const ENVIRONMENTS: Record<string, NitroEnvironment> = { 'react-native': 'react-native', 'nitro-ui': 'bare' }

class UsageError extends Error {}

/** Takes the value of `option` from the arguments left. */
function valueOf(option: string, rest: string[]): string {
  const value = rest.shift()
  if (value === undefined || value.startsWith('-')) throw new UsageError(`${option} needs a value`)
  return value
}

function moduleOf(name: string): string {
  if (isModuleName(name)) return name
  throw new UsageError(`--module ${name}: use letters and digits, a capital first, at most ${MODULE_NAME_MAX} characters, and not a name of Nitro or of this library`)
}

function usageFailure(error: unknown, io: Io): number {
  if (!(error instanceof UsageError)) throw error
  io.stderr(`${GENERATOR_BIN}: ${error.message}`)
  io.stderr(`Run ${GENERATOR_BIN} --help for the usage.`)
  return 2
}

function parse(args: readonly string[]): Options {
  const options: Options = { inputs: [], out: DEFAULT_OUT, module: DEFAULT_MODULE, env: undefined, check: false, help: false }
  const rest = [...args]
  if (rest[0] === 'generate') rest.shift()
  else if (!rest.includes('--help') && !rest.includes('-h')) throw new UsageError(rest.length === 0 ? 'no command given' : `unknown command "${rest[0]}"; the commands are "generate" and "frameworks"`)
  while (rest.length > 0) {
    const arg = rest.shift()!
    switch (arg) {
      case '--out':
        options.out = valueOf(arg, rest)
        break
      case '--module':
        options.module = moduleOf(valueOf(arg, rest))
        break
      case '--env': {
        const name = valueOf(arg, rest)
        options.env = ENVIRONMENTS[name]
        if (options.env === undefined) throw new UsageError(`--env ${name}: it is react-native or nitro-ui`)
        break
      }
      case '--check':
        options.check = true
        break
      case '--help':
      case '-h':
        options.help = true
        break
      default:
        if (arg.startsWith('-')) throw new UsageError(`unknown option ${arg}`)
        options.inputs.push(arg)
    }
  }
  if (options.inputs.length === 0) options.inputs.push(DEFAULT_INPUT)
  return options
}

/** The dependencies in the `package.json` of the app in `cwd`; none without one. */
function dependenciesOf(cwd: string): Record<string, string> {
  try {
    return (JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {}
  } catch {
    return {}
  }
}

/** The framework the app in `cwd` depends on. An app outside both gets React Native's, the common case. */
function environmentOf(cwd: string): NitroEnvironment {
  const names = Object.keys(dependenciesOf(cwd))
  return !names.includes('react-native') && names.some((name) => name.startsWith('nitro-ui')) ? 'bare' : 'react-native'
}

/** The installed runtime package as the app in `cwd` sees it, for the paths written into the module. */
function runtimeOf(cwd: string): string {
  for (let directory = cwd; ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', ...PACKAGE_NAME.split('/'))
    if (existsSync(candidate)) return relative(cwd, candidate).split(sep).join('/')
    if (dirname(directory) === directory) return `node_modules/${PACKAGE_NAME}`
  }
}

const isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true

/** Expands patterns relative to `cwd`; returns absolute paths of files, sorted and without duplicates. */
function expand(inputs: readonly string[], cwd: string): string[] {
  const files = new Set<string>()
  for (const input of inputs) {
    const pattern = /[*?[{]/.test(input)
    if (!pattern && isDirectory(resolve(cwd, input))) {
      throw new UsageError(`${input} is a directory; give contract files or a pattern such as '${input.replace(/\/+$/, '')}/**/*.contract.ts'`)
    }
    const candidates = pattern ? globSync(input, { cwd }).map((p) => resolve(cwd, p)) : existsSync(resolve(cwd, input)) ? [resolve(cwd, input)] : []
    const matches = candidates.filter((p) => !isDirectory(p))
    if (matches.length === 0) throw new UsageError(`no file matches ${input}`)
    for (const m of matches) files.add(m)
  }
  return [...files].sort()
}

const show = (cwd: string, path: string) => relative(cwd, path).split(sep).join('/')

/** The nearest existing path at or above `path`, when it is a file: nothing can be written at or under it. */
function fileInTheWay(path: string): string | undefined {
  let current = path
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current)
  return existsSync(current) && !isDirectory(current) ? current : undefined
}

/** What the previous run wrote, from its manifest: each path with the SHA-256 of its content. Empty without one. */
function previousOutput(path: string): Map<string, string> {
  if (!existsSync(path)) return new Map()
  try {
    return manifestHashes(JSON.parse(readFileSync(path, 'utf8')) as Manifest, path)
  } catch {
    return new Map()
  }
}

/** The SHA-256 of a file's content; undefined for a directory, which is never what a previous run wrote. */
const hashOfFile = (path: string) => (isDirectory(path) ? undefined : createHash('sha256').update(readFileSync(path)).digest('hex'))

/**
 * Writes `contents` to a temporary file in the same folder, then renames it over `path`. The rename replaces the
 * directory entry, so a file that is a hard link or a symbolic link into a store outside the output folders keeps
 * its content: Bun installs a package as clonefile copies on macOS, but with hard links on Linux and Windows (its
 * default backend there), and as symbolic links with `--backend symlink` (bun-types 1.4.4, docs/pm/cli/install.mdx,
 * "Backends"; `bun install --help`), both into its global cache. Writing in place would change the cache, and with
 * it every project installed from it. The temporary name ends in `.tmp`, so no build compiles a leftover one.
 */
function replaceFile(path: string, contents: string): void {
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, contents)
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/** The folder of the module `args` name, for what runs after `run`. */
export function target(args: readonly string[], cwd: string): { root: string; check: boolean } {
  const options = parse(args)
  return { root: resolve(cwd, options.out), check: options.check || options.help }
}

/** What the app builds the module with: its framework, and the line of the nitrogen it has. */
function buildOf(options: Options, cwd: string): { environment: NitroEnvironment; nitro: NitroLine } {
  const installed = locate('nitrogen', cwd)
  const nitro = installed === undefined ? '1.0' : lineOf(installed.version)
  if (nitro === undefined) throw new Error(unsupported(installed!.version))
  return { environment: options.env ?? environmentOf(cwd), nitro }
}

/** What is left for the app to do: depend on the module. Undefined when it does. */
export function nextStep(args: readonly string[], cwd: string): string | undefined {
  const options = parse(args)
  const { environment, nitro } = buildOf(options, cwd)
  const names = moduleNames(options.module)
  const folder = show(cwd, resolve(cwd, options.out))
  const packages = [{ name: names.npm, folder }]
  if (nitro === '0.37') packages.push({ name: swiftPackage(names), folder: `${folder}/${SWIFT_PACKAGE_FOLDER}` })
  const missing = packages.filter((p) => !(p.name in dependenciesOf(cwd)))
  if (missing.length === 0) return undefined
  if (environment === 'bare') return `add "${folder}" to "workspaces" and "${names.npm}": "workspace:*" to "dependencies" in package.json, then install`
  return `add the module to the app: npm install ${missing.map((p) => `./${p.folder}`).join(' ')}`
}

export function run(args: readonly string[], io: Io): number {
  let options: Options
  let inputs: string[]
  let root: string
  let roots: OutputRoots
  try {
    options = parse(args)
    if (options.help) {
      io.stdout(USAGE)
      return 0
    }
    inputs = expand(options.inputs, io.cwd)
    root = resolve(io.cwd, options.out)
    const blocker = fileInTheWay(root)
    if (blocker !== undefined) throw new UsageError(`--out ${options.out} is ${blocker === root ? '' : `inside ${show(io.cwd, blocker)}, which is `}a file; it must be a folder`)
    roots = { js: join(root, 'js'), specs: join(root, 'specs'), swift: join(root, 'swift'), kotlin: join(root, 'kotlin'), manifest: join(root, `${GENERATOR_BIN}.manifest.json`) }
  } catch (error) {
    return usageFailure(error, io)
  }

  const { model, diagnostics } = readContracts(inputs)
  if (diagnostics.length > 0) {
    for (const d of diagnostics) io.stderr(formatDiagnostic({ ...d, file: show(io.cwd, d.file) }))
    io.stderr(`${GENERATOR_BIN}: ${diagnostics.length} diagnostic${diagnostics.length === 1 ? '' : 's'}; nothing written`)
    return 1
  }

  let files: EmittedFile[]
  try {
    const { environment, nitro } = buildOf(options, io.cwd)
    const nitroCore = environment === 'bare' ? locate('nitro-core', io.cwd)?.version : undefined
    files = emitModule(model, roots, moduleNames(options.module), { root, folder: show(io.cwd, root), environment, nitro, runtime: runtimeOf(io.cwd), nitroCore })
  } catch (error) {
    io.stderr(`${GENERATOR_BIN}: ${error instanceof Error ? error.message : String(error)}; nothing written`)
    return 1
  }

  const changed = files.filter((f) => !existsSync(f.path) || isDirectory(f.path) || readFileSync(f.path, 'utf8') !== f.contents)
  const produced = new Set(files.map((f) => f.path))
  // Only files the previous manifest lists, and only inside the module's folder, are ever removed.
  const inside = (path: string) => !relative(root, path).startsWith('..') && !isAbsolute(relative(root, path))
  const previous = previousOutput(manifestPath(roots))
  const leftOver = [...previous.keys()].filter((p) => !produced.has(p) && inside(p) && existsSync(p))

  if (options.check) {
    if (changed.length === 0 && leftOver.length === 0) {
      io.stdout(`${GENERATOR_BIN}: ${files.length} files up to date`)
      return 0
    }
    for (const f of changed) io.stderr(`${existsSync(f.path) ? 'stale' : 'missing'}: ${show(io.cwd, f.path)}`)
    for (const p of leftOver) io.stderr(`left over: ${show(io.cwd, p)}`)
    io.stderr(`${GENERATOR_BIN}: output is out of date; run without --check`)
    return 1
  }

  if (changed.length === 0 && leftOver.length === 0) {
    io.stdout(`${GENERATOR_BIN}: ${files.length} files up to date, nothing written`)
    return 0
  }

  // A file the previous manifest lists is overwritten or removed only while its content has the hash recorded there.
  // Every conflict is found before the first write, so a refused run changes nothing.
  const edited = (path: string) => previous.has(path) && existsSync(path) && previous.get(path) !== hashOfFile(path)
  const conflicts = [
    ...changed.filter((f) => f.role !== 'manifest' && edited(f.path)).map((f) => `${show(io.cwd, f.path)} was changed since it was generated, and this run would overwrite it`),
    ...leftOver.filter(edited).map((p) => `${show(io.cwd, p)} was changed since it was generated, and this run would remove it`),
  ]
  if (conflicts.length > 0) {
    for (const conflict of conflicts) io.stderr(`${GENERATOR_BIN}: ${conflict}; delete it or move it away, then run again`)
    io.stderr(`${GENERATOR_BIN}: ${conflicts.length} file${conflicts.length === 1 ? '' : 's'} would be lost; nothing written, nothing removed`)
    return 1
  }

  try {
    for (const f of changed) {
      mkdirSync(dirname(f.path), { recursive: true })
      replaceFile(f.path, f.contents)
    }
    for (const p of leftOver) rmSync(p)
  } catch (error) {
    io.stderr(`${GENERATOR_BIN}: cannot write the output: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  io.stdout(`${GENERATOR_BIN}: wrote ${changed.length} files${leftOver.length > 0 ? `, removed ${leftOver.length} files` : ''}`)
  return 0
}

/** The `frameworks` command; `args` come after its name. */
export function runFrameworks(args: readonly string[], io: Io): number {
  const options: FrameworksOptions = { cwd: io.cwd, module: DEFAULT_MODULE, products: undefined, out: FRAMEWORKS_OUT, configuration: 'Release' }
  try {
    const rest = [...args]
    while (rest.length > 0) {
      const arg = rest.shift()!
      if (arg === '--help' || arg === '-h') {
        io.stdout(USAGE)
        return 0
      }
      if (arg === '--products') options.products = valueOf(arg, rest)
      else if (arg === '--out') options.out = valueOf(arg, rest)
      else if (arg === '--configuration') options.configuration = valueOf(arg, rest)
      else if (arg === '--module') options.module = moduleOf(valueOf(arg, rest))
      else throw new UsageError(arg.startsWith('-') ? `unknown option ${arg}` : `frameworks takes no ${arg}`)
    }
  } catch (error) {
    return usageFailure(error, io)
  }
  try {
    const out = show(io.cwd, frameworks(options))
    io.stdout(`${GENERATOR_BIN}: wrote ${options.module} and its runtime in ${out}; add that folder to the native app as a local Swift package`)
    return 0
  } catch (error) {
    io.stderr(`${GENERATOR_BIN}: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
