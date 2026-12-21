/**
 * The file-name backstop: refuse a contract when a file name nitrogen would generate for it passes the platform limit
 * less a margin (`emit/filenames.ts`: 255 - 25 = 230 bytes), instead of letting nitrogen fail with ENAMETOOLONG.
 * The prediction uses the wire shapes the emitters will use (`emit/wire.ts`), so it refuses only what remains long after them.
 */
import { diagnostic, type Diagnostic } from './diagnostics'
import { FILE_NAME_LIMIT, FILE_NAME_MARGIN, FILE_NAME_MAX, byteLength, predictFileNames, type PredictedFile } from './emit/filenames'
import { MODULE_NAME_MAX, moduleNames, SPEC } from './emit/names'
import { typeIndex } from './emit/types'
import { contractShapes } from './emit/wire'
import type { ContractModel, NamedType } from './model'

/** A contract is accepted for every module name or for none. */
const LONGEST_MODULE = moduleNames('M'.repeat(MODULE_NAME_MAX)).core

function advice(contract: ContractModel, file: PredictedFile): string {
  if (file.member !== undefined) return "shorten the member's types (fewer nested arrays, records and optionals, or shorter type names) or its name"
  const own = [`Hybrid${contract.name}`, SPEC.providerStruct(contract.name)].some((prefix) => file.name.startsWith(prefix))
  return own ? 'shorten the contract name' : 'shorten the names of its types or their nesting'
}

/** One diagnostic per contract member (or per contract) that brings a file name over `FILE_NAME_MAX`. */
export function fileNameRefusals(contracts: readonly ContractModel[], types: readonly NamedType[]): Diagnostic[] {
  const index = typeIndex(types)
  const diagnostics: Diagnostic[] = []
  for (const contract of contracts) {
    const shapes = new Map([[contract.name, contractShapes(contract, index)]])
    const worst = new Map<string, PredictedFile>()
    for (const file of predictFileNames([contract], index, shapes, LONGEST_MODULE)) {
      if (file.contract !== contract.name || byteLength(file.name) <= FILE_NAME_MAX) continue
      const key = file.member ?? ''
      const current = worst.get(key)
      if (current === undefined || byteLength(file.name) > byteLength(current.name)) worst.set(key, file)
    }
    for (const [member, file] of worst) {
      const m = contract.members.find((x) => x.name === member)
      const who = m !== undefined ? `the member "${m.name}" of the contract "${contract.name}"` : `the contract "${contract.name}"`
      diagnostics.push(
        diagnostic(
          'FILE_NAME_TOO_LONG',
          m?.location ?? contract.location,
          `${who} makes nitrogen generate the file "${file.name}" (${byteLength(file.name)} bytes), longer than the ${FILE_NAME_MAX} bytes the generator accepts (the ${FILE_NAME_LIMIT}-byte file-name limit less a ${FILE_NAME_MARGIN}-byte margin); ${advice(contract, file)}`,
          { contract: contract.name, ...(m !== undefined ? { member: m.name } : {}) },
        ),
      )
    }
  }
  return diagnostics
}
