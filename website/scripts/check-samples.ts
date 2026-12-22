/**
 * Compiles the code of the documentation against the library, so a sample that stops being true fails here.
 *
 *   bun scripts/check-samples.ts [typescript] [swift] [kotlin]     all three by default
 *
 * Every fenced block of the pages (src/content/docs) and of the library's README in ts, tsx, swift or kotlin is a sample. The contracts it uses are
 * the ones of samples/src and the ones the pages show as `src/*.contract.ts`; `contracts generate` turns them into one
 * module, as in an app. A block that is a fragment gets the imports and the surroundings it leaves out:
 *
 * - without any import, everything of the library and of the generated module is imported; with one, it must be complete;
 * - what belongs to the reader's app (`analytics`, `openOrder`) is declared in samples/prelude.*;
 * - members on their own are put inside a class, and statements inside a function.
 *
 * `nocheck` after the language skips a block that needs a framework which is not here; those come from the examples.
 * Swift needs Xcode. Kotlin needs a JDK, and runs through the library's own Gradle wrapper.
 */
import { spawn } from 'node:child_process'
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'

const SITE = join(import.meta.dirname, '..')
const LIBRARY = join(SITE, '..')
const DOCS = join(SITE, 'src/content/docs')

interface Sample {
  language: 'typescript' | 'swift' | 'kotlin'
  code: string
  /** `page.mdx:line` of the fence, from the root of the repository. */
  where: string
  title: string | undefined
  isJSX: boolean
}

const LANGUAGES: Record<string, Sample['language']> = { ts: 'typescript', tsx: 'typescript', swift: 'swift', kotlin: 'kotlin' }

/** The checked blocks of a page. */
function samplesOf(file: string): Sample[] {
  const lines = readFileSync(file, 'utf8').split('\n')
  const samples: Sample[] = []
  for (let i = 0; i < lines.length; i++) {
    const fence = /^(\s*)```(\w+)(.*)$/.exec(lines[i]!)
    if (fence === null) continue
    const [, indent, name, meta] = fence as unknown as [string, string, string, string]
    const start = i
    while (!/^\s*```\s*$/.test(lines[++i]!)) if (i >= lines.length) throw new Error(`${file}:${start + 1}: the block has no end`)
    const language = LANGUAGES[name]
    if (language === undefined || /\bnocheck\b/.test(meta)) continue
    const code = lines.slice(start + 1, i).map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
    samples.push({ language, code: code.join('\n'), where: `${relative(LIBRARY, file)}:${start + 1}`, title: /title="([^"]*)"/.exec(meta)?.[1], isJSX: name === 'tsx' })
  }
  return samples
}

/** Runs a command to its end; its output, and whether it failed. */
function run(command: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<{ ok: boolean; output: string }> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
    child.on('error', (error) => done({ ok: false, output: String(error) }))
    child.on('close', (code) => done({ ok: code === 0, output }))
  })
}

async function must(command: string, args: string[], cwd: string): Promise<void> {
  const { ok, output } = await run(command, args, cwd)
  if (!ok) throw new Error(`${command} ${args.join(' ')} failed:\n${output}`)
}

/** Does `work` for each item, a few at a time. */
async function each<T>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: limit }, async () => { while (next < items.length) { const i = next++; await work(items[i]!, i) } }))
}

const isImport = (line: string) => /^import\s/.test(line)
const hasImports = (code: string) => code.split('\n').some(isImport)
/** The lines that start at the margin, which say what a block is. */
const heads = (code: string) => code.split('\n').filter((line) => /^[^\s/})\]*]/.test(line) && !isImport(line))
const indented = (code: string) => code.replace(/^(?=.)/gm, '  ')

// ---------- The module that the samples import ----------

const pages = [join(LIBRARY, 'README.md'), ...globSync('**/*.mdx', { cwd: DOCS }).sort().map((page) => join(DOCS, page))]
const all = pages.flatMap(samplesOf)
const isContract = (sample: Sample) => sample.title?.startsWith('src/') === true && sample.title.endsWith('.contract.ts')
const contracts = all.filter(isContract)
const samples = all.filter((sample) => !isContract(sample))

const root = mkdtempSync(join(tmpdir(), 'contracts-samples-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
const failures: string[] = []
const fail = (sample: Sample, output: string) => failures.push(`${sample.where} (${sample.language})\n${output.trim().split('\n').slice(0, 12).map((line) => `    ${line}`).join('\n')}`)

async function generate(): Promise<void> {
  mkdirSync(join(root, 'src'))
  for (const file of globSync('src/*.contract.ts', { cwd: join(SITE, 'samples') })) cpSync(join(SITE, 'samples', file), join(root, file))
  for (const { title, code, where } of contracts) {
    const path = join(root, title!)
    if (existsSync(path)) throw new Error(`${where}: another page has a different ${title}`)
    writeFileSync(path, `${code}\n`)
  }
  writeFileSync(join(root, 'package.json'), '{ "name": "samples", "private": true, "dependencies": { "react-native": "*" } }\n')
  symlinkSync(join(LIBRARY, 'node_modules'), join(root, 'node_modules'))
  await must('bun', ['scripts/build.ts'], LIBRARY)
  const { run: contractsCommand } = await import(join(LIBRARY, 'dist/cli/main.js'))
  const said: string[] = []
  const say = (line: string) => void said.push(line)
  if (contractsCommand(['generate'], { cwd: root, stdout: say, stderr: say }) !== 0) throw new Error(said.join('\n'))
}

/** Every name that `import { … }` can take from a module of the samples. */
const exportedNames = (source: string) => [...source.matchAll(/export (?:declare )?(?:const|function|class|interface|type|enum) (\w+)/g)].map((m) => m[1]!)

// ---------- TypeScript ----------

async function typescript(list: Sample[]): Promise<void> {
  const folder = join(root, 'ts')
  mkdirSync(folder)
  for (const file of globSync('samples/*.d.ts', { cwd: SITE })) cpSync(join(SITE, file), join(folder, basename(file)))
  const generated = globSync('contracts/js/*.generated.ts', { cwd: root }).map((file) => readFileSync(join(root, file), 'utf8')).join('\n')
  const types = globSync('src/*.contract.ts', { cwd: root }).flatMap((file) => exportedNames(readFileSync(join(root, file), 'utf8')))
  const from: Record<string, string[]> = {
    '@gamitolab/contracts': ['consume', 'ContractError', 'ContractSurface', 'provide', 'providedValue', 'useContract', 'useProvide', 'useValue'],
    'app-contracts': [...new Set([...exportedNames(generated), ...types])],
    react: ['useEffect', 'useState'],
    'react-native': ['Button', 'Text', 'View'],
  }
  const files = new Map<string, Sample>()
  list.forEach((sample, i) => {
    const own = new Set([...sample.code.matchAll(/\b(?:function|const|class|type|interface) (\w+)/g)].map((m) => m[1]))
    const used = (name: string) => !own.has(name) && new RegExp(`(?<![\\w.'"])${name}\\b`).test(sample.code)
    const imports = Object.entries(from).flatMap(([module, names]) => {
      // A complete block brings the library's names itself. React and React Native are the reader's own habit.
      if (hasImports(sample.code) && (module === '@gamitolab/contracts' || module === 'app-contracts')) return []
      const missing = names.filter((name) => used(name) && !new RegExp(`^import .*\\b${name}\\b`, 'm').test(sample.code))
      return missing.length > 0 ? [`import { ${missing.join(', ')} } from '${module}'`] : []
    })
    const name = `sample${i}.tsx`
    files.set(name, sample)
    // On the first line, so the lines of an error are the ones of the page.
    writeFileSync(join(folder, name), `${imports.join('; ')}; export {}; ${sample.code.trimStart()}\n`)
  })
  writeFileSync(join(folder, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      strict: true, noEmit: true, jsx: 'react-jsx', module: 'esnext', moduleResolution: 'bundler', moduleDetection: 'force', target: 'es2024', lib: ['es2024', 'dom'],
      skipLibCheck: true, types: [], preserveSymlinks: false,
      paths: { '@gamitolab/contracts': [join(LIBRARY, 'src/index.ts')], 'app-contracts': [join(root, 'contracts/index.ts')] },
    },
    include: ['*.tsx', '*.d.ts'],
  }))
  const { output } = await run('node', [join(LIBRARY, 'node_modules/typescript/bin/tsc'), '-p', folder, '--pretty', 'false'], root)
  const errors = new Map<string, string[]>()
  let last: string[] | undefined
  for (const line of output.split('\n')) {
    const found = /(?:^|\/)(sample\d+\.tsx|\w+\.d\.ts)\((\d+),\d+\): (.*)$/.exec(line)
    if (found !== null) {
      last = errors.get(found[1]!) ?? []
      errors.set(found[1]!, last)
      last.push(`line ${found[2]}: ${found[3]}`)
      // The generated module imports what nitrogen writes, which the samples do not need.
    } else if (/error TS/.test(line)) { if (!line.includes("'#nitro/")) failures.push(line); last = undefined }
    else if (line.trim() && last) last.push(line)
  }
  for (const [name, lines] of errors) {
    const sample = files.get(name)
    if (sample) fail(sample, lines.join('\n'))
    else failures.push(`samples/${name}\n    ${lines.join('\n    ')}`)
  }
}

// ---------- Swift ----------

async function swift(list: Sample[]): Promise<void> {
  const folder = join(root, 'swift')
  mkdirSync(folder)
  const sdk = (await run('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], root)).output.trim()
  const common = ['swiftc', '-sdk', sdk, '-target', 'arm64-apple-ios16.0-simulator', '-swift-version', '6', '-I', folder]
  const module = (name: string, files: string[]) =>
    must('xcrun', [...common, '-emit-module', '-parse-as-library', '-package-name', 'samples', '-module-name', name, '-o', join(folder, `${name}.swiftmodule`), ...files], root)
  await module('NitroContracts', globSync('ios/Sources/NitroContracts/*.swift', { cwd: LIBRARY }).map((file) => join(LIBRARY, file)))
  await module('AppContracts', globSync('contracts/swift/facade/*.swift', { cwd: root }).map((file) => join(root, file)))
  // A module of its own, so a sample can declare again what another one takes from it.
  await module('Prelude', ['-enable-testing', join(SITE, 'samples/prelude.swift')])
  await each(list, Math.min(4, availableParallelism()), async (sample, i) => {
    const own = join(folder, String(i))
    mkdirSync(own)
    let { code } = sample
    const starts = heads(code)
    // Members on their own belong to a class of the app, which is on the main thread.
    if (starts.length > 0 && starts.every((line) => /^(func|override func|let \w+ = ProvidedValue)\b/.test(line))) code = `@MainActor class Sample {\n${code}\n}`
    const given = hasImports(sample.code) ? '@testable import Prelude' : '@testable import Prelude; import AppContracts; import UIKit'
    writeFileSync(join(own, 'main.swift'), `${given}; ${code}\n`)
    const { ok, output } = await run('xcrun', [...common, '-typecheck', '-suppress-warnings', join(own, 'main.swift')], root)
    if (!ok) fail(sample, output.replaceAll(`${own}/main.swift:`, 'line '))
  })
}

// ---------- Kotlin ----------

async function kotlin(list: Sample[]): Promise<void> {
  const folder = join(root, 'kotlin')
  mkdirSync(join(folder, 'samples'), { recursive: true })
  cpSync(join(LIBRARY, 'android/gradle'), join(folder, 'gradle'), { recursive: true })
  cpSync(join(LIBRARY, 'android/gradlew'), join(folder, 'gradlew'))
  cpSync(join(LIBRARY, 'android/settings.gradle.kts'), join(folder, 'settings.gradle.kts'))
  // The library's own build, with the samples as its sources and without its tests.
  const build = readFileSync(join(LIBRARY, 'android/build.gradle.kts'), 'utf8')
  const plugins = /plugins \{[^}]*\}/.exec(build)![0]
  const coroutines = /"org\.jetbrains\.kotlinx:kotlinx-coroutines-core:[^"]+"/.exec(build)![0]
  writeFileSync(join(folder, 'build.gradle.kts'), `${plugins}
dependencies { implementation(${coroutines}) }
sourceSets { main { kotlin.setSrcDirs(listOf("${join(LIBRARY, 'android/src/main/kotlin')}", "${join(root, 'contracts/kotlin/facade')}", "samples", "${join(SITE, 'samples')}")) } }
kotlin { compilerOptions { suppressWarnings.set(true) } }
`)
  const files = new Map<string, Sample>()
  const common = ['appcontracts.*', 'com.gamitolab.contracts.*', 'com.gamitolab.contracts.ContractFailureReason', 'kotlin.coroutines.resume', 'kotlinx.coroutines.*', 'java.io.File', 'samples.prelude.*']
  list.forEach((sample, i) => {
    // Each sample is in a package of its own, whatever the one it shows.
    const lines = sample.code.split('\n').filter((line) => !line.startsWith('package '))
    const imports = lines.filter(isImport)
    let code = lines.filter((line) => !isImport(line)).join('\n').trim()
    const starts = heads(code)
    const isDeclaration = (line: string) => /^(class|object|interface|data|fun|suspend fun|private|@)\b/.test(line)
    if (starts.some((line) => line.startsWith('override '))) code = `abstract class Sample : ShopProvider {\n${code}\n}`
    else if (!starts.every(isDeclaration)) code = `@Suppress("unused") suspend fun CoroutineScope.sample() {\n${indented(code)}\n}`
    const needed = imports.length > 0 ? ['samples.prelude.*', 'kotlinx.coroutines.CoroutineScope'].map((name) => `import ${name}`) : common.map((name) => `import ${name}`)
    const name = `Sample${i}.kt`
    files.set(name, sample)
    writeFileSync(join(folder, 'samples', name), `package samples.sample${i}\n\n${[...needed, ...imports].join('\n')}\n\n${code}\n`)
  })
  const { ok, output } = await run('sh', ['gradlew', '--no-daemon', '--quiet', '--console=plain', 'compileKotlin'], folder)
  if (ok) return
  const errors = new Map<string, string[]>()
  for (const line of output.split('\n').filter((l) => l.startsWith('e: '))) {
    const found = /([^/]+\.kt):(\d+):\d+ (.*)$/.exec(line)
    const name = found?.[1] ?? 'the build'
    errors.set(name, [...(errors.get(name) ?? []), found ? found[3]! : line])
  }
  if (errors.size === 0) failures.push(output)
  for (const [name, lines] of errors) {
    const sample = files.get(name)
    if (sample) fail(sample, `${lines.join('\n')}`)
    else failures.push(`samples/${name}\n    ${lines.join('\n    ')}`)
  }
}

// ---------- Run ----------

const checks = { typescript, swift, kotlin }
const wanted = process.argv.slice(2).length > 0 ? (process.argv.slice(2) as (keyof typeof checks)[]) : (Object.keys(checks) as (keyof typeof checks)[])
for (const name of wanted) if (!(name in checks)) throw new Error(`unknown language ${name}: ${Object.keys(checks).join(', ')}`)

await generate()
await Promise.all(wanted.map((name) => checks[name](samples.filter((sample) => sample.language === name))))
const counts = wanted.map((name) => `${samples.filter((sample) => sample.language === name).length} ${name}`).join(', ')
if (failures.length > 0) {
  console.error(`${failures.sort().join('\n\n')}\n\n${failures.length} samples do not compile (${counts}, ${contracts.length + 1} contract files)`)
  process.exit(1)
}
console.log(`samples: ${counts} compile, with ${contracts.length + 1} contract files`)
