// Builds the package's JavaScript and declarations into dist/ with tsc (tsconfig.build.json: no tests, no source
// maps), then rewrites relative specifiers to the emitted files (`./reader` → `./reader.js`), so dist/ is valid ESM
// for Node and for any resolver, not only for bundlers that guess extensions. dist/cli/bin.js is the
// `contracts` command and is made executable.
//
// Only dist/ is marked as ESM. The package's root is not: Expo and React Native's CLI both read a library's
// `react-native.config.js`, and only under that name and as CommonJS do both understand it.
//
//   bun scripts/build.ts
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'

export const PACKAGE_ROOT = resolve(import.meta.dirname, '..')

// An import or export statement at the start of a line, or a bare `import './x'`. The emitters hold import lines of
// the generated code inside string templates; those do not start a line of this package's own code with `import`
// or `export`, and a specifier with a `${` placeholder is never one of this package's.
const STATEMENT = /^([ \t]*(?:import|export)\b[^'"\n;]*?\bfrom\s*|[ \t]*import\s+)(['"])(\.{1,2}\/[^'"]*)\2/gm
// `import("./x").Name` inside a declaration file.
const TYPE_IMPORT = /(\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]*)\2/g

/** Rewrites relative specifiers of an emitted file in `outDir` to the emitted .js files next to it. */
export function rewriteSpecifiers(code: string, file: string): string {
  const rewrite = (whole: string, head: string, quote: string, specifier: string) => {
    if (specifier.includes('${') || /\.(c|m)?js$/.test(specifier)) return whole
    const base = resolve(dirname(file), specifier)
    let target: string | undefined
    if (existsSync(`${base}.js`)) target = `${specifier}.js`
    else if (existsSync(join(base, 'index.js')) && statSync(base).isDirectory()) target = `${specifier}/index.js`
    if (target === undefined) throw new Error(`${file}: "${specifier}" has no emitted file`)
    return `${head}${quote}${target}${quote}`
  }
  const statements = code.replace(STATEMENT, rewrite)
  return file.endsWith('.d.ts') ? statements.replace(TYPE_IMPORT, rewrite) : statements
}

function filesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

export function build(root = PACKAGE_ROOT): string[] {
  const outDir = join(root, 'dist')
  rmSync(outDir, { recursive: true, force: true })
  // typescript is a devDependency; resolved from the package so a hoisted install works too.
  const tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc')
  const result = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.build.json')], { cwd: root, encoding: 'utf8' })
  if (result.error !== undefined) throw new Error(`cannot run ${tsc}: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`tsc failed:\n${result.stdout}${result.stderr}`)
  const files = filesUnder(outDir).sort()
  for (const file of files) {
    if (!/\.(js|d\.ts)$/.test(file)) continue
    writeFileSync(file, rewriteSpecifiers(readFileSync(file, 'utf8'), file))
  }
  writeFileSync(join(outDir, 'package.json'), '{ "type": "module" }\n')
  chmodSync(join(outDir, 'cli', 'bin.js'), 0o755)
  return files.map((file) => relative(root, file))
}

if (import.meta.main) {
  try {
    console.log(`built ${build().length} files into dist/`)
  } catch (error) {
    console.error(`build: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
