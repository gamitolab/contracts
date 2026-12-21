/**
 * @gamitolab/contracts/generator: the generator front half (reader, validator, canonical form and hash)
 * that the emitters consume. Contract files import the root entry instead, which holds only the vocabulary.
 */
export type { Contract, Int64, UInt64, Value } from '../contract'
export { CANONICAL_FORM, canonicalForm, hashContract, type CanonicalOptions } from './canonical'
export { DIAGNOSTICS, formatDiagnostic, type Diagnostic, type DiagnosticCode } from './diagnostics'
export { CONTRACT_RULES, contractRule, type ContractRule, type ContractRuleNumber } from './rules'
export { KEYWORDS, reservedIn, type KeywordTarget } from './keywords'
export type * from './model'
export {
  FIXED_GENERATED_NAMES,
  VALUE_SUBSCRIPTION,
  VOCABULARY,
  VOCABULARY_MODULE,
  generatedNames,
  providerName,
  valueGetterName,
  valueListenerName,
} from './names'
export { readContracts, type ContractSourceInput, type ReadResult } from './reader'
export {
  emitModule,
  generatedJsName,
  manifestFiles,
  manifestPath,
  type EmittedFile,
  type FileRole,
  type Manifest,
  type OutputRoots,
} from './emit'
export { FIXED_RUNTIME, GENERATOR_BIN, isModuleName, KOTLIN, moduleNames, type ModuleNames, SPEC, SWIFT, TS, nitroConfig } from './emit/names'
