import { readContracts, type ContractSourceInput } from '../../src/generator/reader'

/** Every fixture starts with this line, so a diagnostic on fixture line N is on line N + 1 of the file. */
export const HEADER = "import type { Contract, Value, Int64, UInt64 } from '@gamitolab/contracts'\n"

export const FIXTURE = '/virtual/fixture.contract.ts'

/** Reads one in-memory contract file (plus optional extra in-memory files). */
export function read(body: string, extra: ContractSourceInput[] = []) {
  return readContracts([{ path: FIXTURE, text: HEADER + body }, ...extra])
}

/** The diagnostics as compact tuples: code, line (of the fixture file, header included), contract, member. */
export function codes(body: string, extra: ContractSourceInput[] = []) {
  return read(body, extra).diagnostics.map((d) => ({ code: d.code, line: d.line, contract: d.contract, member: d.member }))
}
