import type { SourceLocation } from './model'
import { contractRule, type ContractRuleNumber } from './rules'

/**
 * Every refusal the reader and the validator can give. A code is stable once published: the emitters, tests and
 * docs match on it. `rule` is the number of the contract-language rule the code applies (a row of `CONTRACT_RULES`
 * in `rules.ts`, which holds the text of each rule; the comments below only group the codes), or `null` when the
 * refusal has no numbered rule (a shape nitrogen rejects, or one the contract language does not have).
 */
export const DIAGNOSTICS = {
  // Rule 1: names of structs and enums; generic aliases.
  TYPE_NAME_CONFLICT: { rule: 1 },
  GENERIC_TYPE: { rule: 1 },
  // Rule 2: names generated for a value.
  VALUE_NAME_COLLISION: { rule: 2 },
  // Rule 3: optional only, never null.
  NULL_TYPE: { rule: 3 },
  // Rule 4: number against 64-bit.
  BARE_BIGINT: { rule: 4 },
  NUMBER_LITERAL_UNION: { rule: 4 },
  // Rule 5: errors.
  ERROR_TYPE: { rule: 5 },
  // Rule 6: unions of structs.
  UNION_OF_STRUCTS: { rule: 6 },
  // Rule 7: inline unions.
  INLINE_UNION: { rule: 7 },
  // Rule 8: tuples.
  TUPLE: { rule: 8 },
  // Rule 9: reserved and keyword names.
  RESERVED_NAME: { rule: 9 },
  // Rule 10: callback parameters.
  CALLBACK: { rule: 10 },
  // Rule 11: contract names against class names.
  CONTRACT_NAME_CONFLICT: { rule: 11 },
  GENERATED_NAME_CONFLICT: { rule: 11 },
  // Names the emitters use: platform type names, and enum values as Swift cases and Kotlin entries.
  PLATFORM_TYPE_NAME: { rule: null },
  ENUM_CASE_COLLISION: { rule: null },
  ENUM_CASE_NAME: { rule: null },
  // A control character in a string-literal value; nitrogen and Swift string literals reject it.
  ENUM_VALUE_CHARACTER: { rule: null },
  // A file name nitrogen would generate passes the platform limit minus a margin.
  FILE_NAME_TOO_LONG: { rule: null },
  // A type that the installed line of Nitro cannot build, and another line can.
  NITRO_LIMIT: { rule: null },
  // Shapes nitrogen rejects, and the contract language itself.
  SYNTAX_ERROR: { rule: null },
  TYPESCRIPT_ERROR: { rule: null },
  NO_CONTRACT: { rule: null },
  VOCABULARY_IMPORT: { rule: null },
  CONTRACT_EXTENDS: { rule: null },
  EMPTY_CONTRACT: { rule: null },
  DUPLICATE_MEMBER: { rule: null },
  OPTIONAL_MEMBER: { rule: null },
  UNSUPPORTED_MEMBER: { rule: null },
  PROPERTY_NOT_VALUE: { rule: null },
  VALUE_POSITION: { rule: null },
  PROMISE_POSITION: { rule: null },
  VOID_POSITION: { rule: null },
  OPTIONAL_POSITION: { rule: null },
  REST_PARAMETER: { rule: null },
  MISSING_TYPE: { rule: null },
  INVALID_NAME: { rule: null },
  NON_ASCII_NAME: { rule: null },
  LITERAL_TYPE: { rule: null },
  ANONYMOUS_OBJECT: { rule: null },
  EMPTY_STRUCT: { rule: null },
  RECURSIVE_TYPE: { rule: null },
  STRUCT_SHAPE: { rule: null },
  RECORD_KEY: { rule: null },
  DATE_TYPE: { rule: null },
  MAP_SET_TYPE: { rule: null },
  ANY_UNKNOWN: { rule: null },
  UNION_CASE: { rule: null },
  ENUM_SHAPE: { rule: null },
  ALIAS_NOT_SUPPORTED: { rule: null },
  UNKNOWN_TYPE: { rule: null },
  UNSUPPORTED_TYPE: { rule: null },
} as const satisfies Record<string, { rule: ContractRuleNumber | null }>

export type DiagnosticCode = keyof typeof DIAGNOSTICS

export interface Diagnostic extends SourceLocation {
  code: DiagnosticCode
  /** The number of the contract-language rule, or null for a refusal without a numbered rule. */
  rule: ContractRuleNumber | null
  contract?: string
  member?: string
  /** What is wrong and what to write instead. */
  message: string
}

export function diagnostic(
  code: DiagnosticCode,
  location: SourceLocation,
  message: string,
  subject: { contract?: string; member?: string } = {},
): Diagnostic {
  return { code, rule: DIAGNOSTICS[code].rule, ...location, ...subject, message }
}

/**
 * One line. With a numbered rule: `file:line:column: CODE (rule N): <rule text>. contract "C", member "m": message`,
 * where the rule text is the row of `CONTRACT_RULES`. Without one: `file:line:column: CODE contract "C", member "m": message`.
 */
export function formatDiagnostic(d: Diagnostic): string {
  const subject = [d.contract && `contract "${d.contract}"`, d.member && `member "${d.member}"`].filter(Boolean).join(', ')
  const where = `${d.file}:${d.line}:${d.column}: ${d.code}`
  if (d.rule === null) return `${where}${subject ? ` ${subject}` : ''}: ${d.message}`
  return `${where} (rule ${d.rule}): ${contractRule(d.rule).text}. ${subject ? `${subject}: ` : ''}${d.message}`
}
