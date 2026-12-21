/**
 * Every name the generator derives or reserves, in one place. The emitters reuse these functions so
 * that the validator and the emitted code agree.
 */
import { FIXED_NAMES, PACKAGE_NAME, SPEC, contractDerivedNames, memberDerivedNames } from './emit/names'

/** The module a contract file imports the vocabulary from. */
export const VOCABULARY_MODULE = PACKAGE_NAME

/** The vocabulary names, as exported by `src/contract.ts`. */
export const VOCABULARY = {
  contract: 'Contract',
  value: 'Value',
  int64: 'Int64',
  uint64: 'UInt64',
} as const

export type VocabularyName = (typeof VOCABULARY)[keyof typeof VOCABULARY]

export const VOCABULARY_NAMES: readonly string[] = Object.values(VOCABULARY)

/** Rule 2: the getter generated for a `Value<T>` member `x`. */
export const valueGetterName = SPEC.valueGetter

/** Rule 2: the listener registration generated for a `Value<T>` member `x`. */
export const valueListenerName = SPEC.valueListener

/** The struct of functions React hands over when it provides contract `C`. */
export const providerName = SPEC.providerStruct

/** Rule 2: one module-wide subscription type returned by every value listener. */
export const VALUE_SUBSCRIPTION = SPEC.valueSubscription

/**
 * Class and type names the generated code declares or names unqualified whatever the contracts are: the Nitro
 * classes of the module (`Contracts`, `Registration`, `ValueSubscription` and their implementation classes) and the
 * fixed runtime symbols the emitted Swift, Kotlin and TypeScript reference (`emit/names.ts`, `FIXED_RUNTIME`).
 * Rules 1 and 11: no contract and no named type may take one of these, ignoring case.
 */
export const FIXED_GENERATED_NAMES: readonly string[] = FIXED_NAMES

/** A contract as the name rules see it: its name and its member names. */
export interface NamedContract {
  name: string
  memberNames: readonly { name: string; isValue: boolean }[]
}

/** The names derived from one member (the generated argument, result and value structs), reserved whether used or not. */
export const memberGeneratedNames = (contract: string, member: { name: string; isValue: boolean }) => memberDerivedNames(contract, member.name, member.isValue)

/**
 * All generated names for a set of contracts: the fixed ones, the names derived from each contract name and the
 * names derived from each member.
 */
export function generatedNames(contracts: readonly NamedContract[]): string[] {
  return [...FIXED_GENERATED_NAMES, ...contracts.flatMap((c) => [...contractDerivedNames(c.name), ...c.memberNames.flatMap((m) => memberGeneratedNames(c.name, m))])]
}
