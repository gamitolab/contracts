/**
 * Prepares the example in the current folder: packs the library as npm publishes it, installs it, and generates the
 * example's contracts module. Run it again after a change in the library (`npm run setup` in the example).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const example = process.cwd()
const library = join(import.meta.dir, '..')
const bun = existsSync(join(example, 'bun.lock'))

function run(command: string, args: string[], cwd = example): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: 'utf8' })
  if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${stdout}${stderr}`)
  return stdout.trim()
}

run('bun', ['scripts/build.ts'], library)
const packed = run('npm', ['pack', '--silent', '--pack-destination', 'examples'], library)
renameSync(join(library, 'examples', packed), join(library, 'examples', 'contracts.tgz'))

// The generated packages are dependencies of the app, so their folders must exist before the first install.
const { dependencies } = JSON.parse(readFileSync(join(example, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
for (const [name, folder] of [['app-contracts', 'contracts'], ['app-contracts-swift', 'contracts/swift/facade']] as const) {
  const manifest = join(example, folder, 'package.json')
  if (dependencies[name] === undefined || existsSync(manifest)) continue
  mkdirSync(join(example, folder), { recursive: true })
  writeFileSync(manifest, `${JSON.stringify({ name, version: '0.0.0', private: true })}\n`)
}
if (bun) run('bun', ['add', '../contracts.tgz', '--ignore-scripts'])
else run('npm', ['install', '../contracts.tgz', '--ignore-scripts'])
console.log(run('node', ['node_modules/@gamitolab/contracts/dist/cli/bin.js', 'generate']))
run(bun ? 'bun' : 'npm', ['install'])
console.log('ready')
