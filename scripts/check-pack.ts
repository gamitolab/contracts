// Runs before `npm pack` and `npm publish` (the package's `prepack`): refuses to pack when the placeholder spec is
// not the generator's registry for no contract. `contracts generate` (or `nuib package` in a project that
// links this package from a workspace, as examples/surfaces does) overwrites that file with an app's contract set,
// and the package would then ship that app's contracts. Of `generated/`, `files` in package.json ships only the
// README and this placeholder, so no other generated file can reach the tarball and this is the only file to check.
//
//   bun scripts/check-pack.ts [package directory]
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { emptyRegistrySpec } from '../src/generator/emit/spec'

export const PLACEHOLDER = 'generated/specs/Contracts.nitro.ts'

/** Why `directory` must not be packed, or undefined when it may be. */
export function packProblem(directory: string): string | undefined {
  let text: string
  try {
    text = readFileSync(join(directory, PLACEHOLDER), 'utf8')
  } catch {
    return `${PLACEHOLDER} is missing.`
  }
  if (text === emptyRegistrySpec()) return undefined
  return (
    `${PLACEHOLDER} holds generated contract code, not the placeholder the package ships (the registry for no contract). ` +
    `An app's contracts were generated into this package, so packing it would publish them. Restore the file: ` +
    `git checkout -- ${PLACEHOLDER} (in this package's folder), or ` +
    `bun -e "import { emptyRegistrySpec } from './src/generator/emit/spec'; await Bun.write('${PLACEHOLDER}', emptyRegistrySpec())"`
  )
}

if (import.meta.main) {
  const problem = packProblem(resolve(process.argv[2] ?? join(import.meta.dirname, '..')))
  if (problem !== undefined) {
    console.error(`contracts: not packed. ${problem}`)
    process.exit(1)
  }
}
