/**
 * The generator command: `contracts generate <contract files or patterns> --js <dir> --specs <dir>
 * --swift <dir> --kotlin <dir> [--manifest <file>] [--check]`. `run` is the whole command with its I/O injected, so
 * tests call it in process; `bin.ts` wires it to the process.
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { formatDiagnostic } from '../generator/diagnostics'
import { emitModule, manifestHashes, manifestPath, type EmittedFile, type Manifest, type OutputRoots } from '../generator/emit'
import { GENERATOR_BIN } from '../generator/emit/names'
import { readContracts } from '../generator/reader'

export interface Io {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export const USAGE = `Usage: ${GENERATOR_BIN} generate <contract files or patterns...> --js <dir> --specs <dir> --swift <dir> --kotlin <dir> [--manifest <file>] [--check]

Reads the contracts in the given files (patterns such as 'src/**/*.contract.ts' are expanded), checks them, and
writes the generated code. Nothing is written when any contract has a diagnostic.

Options:
  --js <dir>         the generated TypeScript half, one <file>.generated.ts per contract file
  --specs <dir>      the Nitro specs (*.nitro.ts): the src folder of the Nitro module the generated code lives in
  --swift <dir>      Swift: facade/ (what the app imports) and core/ (adapters to nitrogen's code)
  --kotlin <dir>     Kotlin: facade/ (what the app imports) and core/ (adapters to nitrogen's code)
  --manifest <file>  the list of written files with their hashes (default <specs>/${GENERATOR_BIN}.manifest.json)
  --check            write nothing; exit 1 when the output on disk is missing, stale or left over
  --help, -h         print this text

Exit codes: 0 done or up to date, 1 diagnostics, stale output or a file that would be lost, 2 usage error.
A second run with the same inputs writes nothing. Files of a contract that is gone are removed, and only files the
previous manifest lists. A file the previous manifest lists is overwritten or removed only while its content has the
hash recorded there: when it was changed since it was generated, the run names it, writes and removes nothing, and
exits 1. Delete that file or move it away, then run again.`

interface Options {
  inputs: string[]
  roots: Partial<OutputRoots>
  check: boolean
  help: boolean
}

class UsageError extends Error {}

function parse(args: readonly string[]): Options {
  const options: Options = { inputs: [], roots: {}, check: false, help: false }
  const rest = [...args]
  if (rest[0] === 'generate') rest.shift()
  else if (!rest.includes('--help') && !rest.includes('-h')) throw new UsageError(rest.length === 0 ? 'no command given' : `unknown command "${rest[0]}"; the command is "generate"`)
  const valueOf = (option: string) => {
    const value = rest.shift()
    if (value === undefined || value.startsWith('-')) throw new UsageError(`${option} needs a value`)
    return value
  }
  while (rest.length > 0) {
    const arg = rest.shift()!
    switch (arg) {
      case '--js':
      case '--specs':
      case '--swift':
      case '--kotlin':
      case '--manifest':
        options.roots[arg.slice(2) as keyof OutputRoots] = valueOf(arg)
        break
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
  return options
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

/** Refuses output arguments that cannot hold the output: a folder option at or under a file, a manifest that is a folder. */
function checkOutputArguments(given: Partial<OutputRoots>, roots: OutputRoots, cwd: string): void {
  for (const key of ['js', 'specs', 'swift', 'kotlin'] as const) {
    const blocker = fileInTheWay(roots[key])
    if (blocker === undefined) continue
    if (blocker === roots[key]) throw new UsageError(`--${key} ${given[key]} is a file; it must be a folder`)
    throw new UsageError(`--${key} ${given[key]} is inside ${show(cwd, blocker)}, which is a file; it must be a folder`)
  }
  if (roots.manifest === undefined) return
  if (isDirectory(roots.manifest)) throw new UsageError(`--manifest ${given.manifest} is a directory; it must be a file`)
  const blocker = fileInTheWay(dirname(roots.manifest))
  if (blocker !== undefined) throw new UsageError(`--manifest ${given.manifest} is inside ${show(cwd, blocker)}, which is a file`)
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

export function run(args: readonly string[], io: Io): number {
  let options: Options
  let inputs: string[]
  let roots: OutputRoots
  try {
    options = parse(args)
    if (options.help) {
      io.stdout(USAGE)
      return 0
    }
    const missing = (['js', 'specs', 'swift', 'kotlin'] as const).filter((k) => options.roots[k] === undefined)
    if (missing.length > 0) throw new UsageError(`missing ${missing.map((k) => `--${k}`).join(', ')}`)
    if (options.inputs.length === 0) throw new UsageError('no contract file given')
    inputs = expand(options.inputs, io.cwd)
    roots = {
      js: resolve(io.cwd, options.roots.js!),
      specs: resolve(io.cwd, options.roots.specs!),
      swift: resolve(io.cwd, options.roots.swift!),
      kotlin: resolve(io.cwd, options.roots.kotlin!),
      ...(options.roots.manifest === undefined ? {} : { manifest: resolve(io.cwd, options.roots.manifest) }),
    }
    checkOutputArguments(options.roots, roots, io.cwd)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    io.stderr(`${GENERATOR_BIN}: ${error.message}`)
    io.stderr(`Run ${GENERATOR_BIN} --help for the usage.`)
    return 2
  }

  const { model, diagnostics } = readContracts(inputs)
  if (diagnostics.length > 0) {
    for (const d of diagnostics) io.stderr(formatDiagnostic({ ...d, file: show(io.cwd, d.file) }))
    io.stderr(`${GENERATOR_BIN}: ${diagnostics.length} diagnostic${diagnostics.length === 1 ? '' : 's'}; nothing written`)
    return 1
  }

  let files: EmittedFile[]
  try {
    files = emitModule(model, roots)
  } catch (error) {
    io.stderr(`${GENERATOR_BIN}: ${error instanceof Error ? error.message : String(error)}; nothing written`)
    return 1
  }

  const changed = files.filter((f) => !existsSync(f.path) || isDirectory(f.path) || readFileSync(f.path, 'utf8') !== f.contents)
  const produced = new Set(files.map((f) => f.path))
  // Only files the previous manifest lists, and only inside the output folders, are ever removed.
  const inside = (path: string) => [roots.js, roots.specs, roots.swift, roots.kotlin].some((root) => !relative(root, path).startsWith('..') && !isAbsolute(relative(root, path)))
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
  // Every conflict is found before the first write, so a refused run changes nothing. A file the manifest does not
  // list is not compared: that is how the placeholder spec the package ships is replaced on the first run.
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
