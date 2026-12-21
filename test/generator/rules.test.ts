/**
 * The numbered contract rules live in one table (`CONTRACT_RULES`). Every diagnostic that applies a rule prints the
 * rule's text from that table, and `docs/contract-language.md` lists the same table.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONTRACT_RULES, DIAGNOSTICS, contractRule, formatDiagnostic, type DiagnosticCode } from '../../src/generator/index'
import { read } from './helpers'

const GUIDE = readFileSync(join(import.meta.dir, '..', '..', 'docs', 'contract-language.md'), 'utf8')

describe('the table of contract rules', () => {
  test('numbers are unique and ascending, and each text is one line', () => {
    const numbers = CONTRACT_RULES.map((rule) => rule.number)
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b))
    for (const rule of CONTRACT_RULES) {
      expect(rule.text).not.toMatch(/[\n\r]/)
      expect(rule.text.trim()).toBe(rule.text)
      expect(rule.text.length).toBeGreaterThan(10)
      expect(rule.text).not.toMatch(/[.:]$/)
    }
  })

  test('every rule number a diagnostic code names is in the table, and every rule of the table has a code', () => {
    const used = new Set(Object.values(DIAGNOSTICS).flatMap((entry) => (entry.rule === null ? [] : [entry.rule])))
    expect([...used].sort((a, b) => a - b)).toEqual(CONTRACT_RULES.map((rule) => rule.number))
  })

  test('contractRule returns the row of a number', () => {
    expect(contractRule(3)).toBe(CONTRACT_RULES.find((rule) => rule.number === 3)!)
  })
})

describe('a printed diagnostic', () => {
  test('with a numbered rule: CODE (rule N): <rule text>, then the subject and the message', () => {
    const { diagnostics } = read('export interface Bad extends Contract { a(): null }\n')
    expect(diagnostics.length).toBe(1)
    const d = diagnostics[0]!
    expect(formatDiagnostic(d)).toBe(
      `${d.file}:2:46: NULL_TYPE (rule 3): ${contractRule(3).text}. contract "Bad", member "a": null is not allowed in a contract; write \`T | undefined\` or \`name?: T\``,
    )
  })

  test('every code with a rule prints that rule text from the table; the message stays', () => {
    for (const [code, entry] of Object.entries(DIAGNOSTICS)) {
      if (entry.rule === null) continue
      const line = formatDiagnostic({ code: code as DiagnosticCode, rule: entry.rule, file: 'a.ts', line: 1, column: 2, message: 'what is wrong' })
      expect(line).toBe(`a.ts:1:2: ${code} (rule ${entry.rule}): ${contractRule(entry.rule).text}. what is wrong`)
    }
  })

  test('without a numbered rule: CODE, the subject and the message, as before', () => {
    expect(formatDiagnostic({ code: 'EMPTY_CONTRACT', rule: null, file: 'a.ts', line: 3, column: 1, contract: 'A', message: 'm' })).toBe('a.ts:3:1: EMPTY_CONTRACT contract "A": m')
    expect(formatDiagnostic({ code: 'SYNTAX_ERROR', rule: null, file: 'a.ts', line: 3, column: 1, message: 'm' })).toBe('a.ts:3:1: SYNTAX_ERROR: m')
  })
})

test('the section "Contract rules" of the guide lists exactly the table', () => {
  const section = GUIDE.match(/^## Contract rules\n([\s\S]*?)(?=^## )/m)?.[1]
  expect(section).toBeDefined()
  const listed = [...section!.matchAll(/^- Rule (\d+): (.+)$/gm)].map((m) => ({ number: Number(m[1]), text: m[2]! }))
  expect(listed).toEqual(CONTRACT_RULES.map((rule) => ({ number: rule.number, text: rule.text })))
  // No other list item in the section: a rule written by hand next to the list would not be checked.
  expect(section!.split('\n').filter((line) => line.startsWith('- ')).length).toBe(CONTRACT_RULES.length)
})
