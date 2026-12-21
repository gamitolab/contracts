import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { readContracts } from '../../src/generator/reader'

const FIXTURE = join(import.meta.dir, '..', 'fixtures', 'toolong', 'toolong.contract.ts')

test('a member whose predicted nitrogen file name passes 230 bytes is refused, naming the member and what to shorten', () => {
  const { model, diagnostics } = readContracts([FIXTURE])
  expect(diagnostics.map((d) => ({ code: d.code, contract: d.contract, member: d.member, line: d.line }))).toEqual([{ code: 'FILE_NAME_TOO_LONG', contract: 'Warehouse', member: 'stock', line: 9 }])
  const message = diagnostics[0]!.message
  expect(message).toContain('"stock"')
  expect(message).toContain('Promise_')
  expect(message).toMatch(/\(\d{3} bytes\)/)
  expect(message).toContain('230')
  expect(message).toContain('shorten')
  expect(model.contracts).toEqual([])
})
