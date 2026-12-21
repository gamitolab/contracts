/**
 * The numbered rules of the contract language that refuse input: the one table the diagnostics and the guide
 * (`docs/contract-language.md`) read. A number is stable once published. `text` is one line that says what the generator refuses under the rule,
 * written so that it reads alone, without a final full stop; what to write instead is in each diagnostic's message.
 */
export const CONTRACT_RULES = [
  { number: 1, text: 'A type name has one shape, differs from every other type name by more than case, and is not the name of a contract or of a vocabulary type; no contract, call or type is generic except the vocabulary\'s `Value<T>`' },
  { number: 2, text: 'A value `x` generates the names `getX` and `addOnXChangedListener`; no member of the contract may have one of them, and no two values may generate the same ones' },
  { number: 3, text: '`null` is not a type of the contract language, alone or in a union' },
  { number: 4, text: 'No bare `bigint`, and no number literal type or union of number literals' },
  { number: 5, text: '`Error` and the other built-in error classes are not value types' },
  { number: 6, text: 'A named union may not have a struct among its cases' },
  { number: 7, text: 'A union is a named type; the only union written inline is `T | undefined`' },
  { number: 8, text: 'No tuple types' },
  { number: 9, text: 'A member, a parameter or a struct field may not take a name that is reserved in C++, Swift, Kotlin, TypeScript or Nitro' },
  { number: 10, text: 'No function type, constructor type or `Function` as a type' },
  { number: 11, text: 'Contract names differ by more than case; no contract or type may take a name the generated code declares, a prefix nitrogen uses for its own types, or `J` followed by another declared name; no member may generate a struct name that another member or a contract also generates' },
] as const satisfies readonly { number: number; text: string }[]

export type ContractRule = (typeof CONTRACT_RULES)[number]
export type ContractRuleNumber = ContractRule['number']

/** The row of rule `number`. */
export function contractRule(number: ContractRuleNumber): ContractRule {
  return CONTRACT_RULES.find((rule) => rule.number === number)!
}
