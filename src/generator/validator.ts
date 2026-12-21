import { namedShape } from './canonical'
import { diagnostic, type Diagnostic } from './diagnostics'
import { reservedIn } from './keywords'
import type { NamedType, SourceLocation } from './model'
import { NITROGEN_PREFIXES, SWIFT_UNUSABLE_CASES, contractDerivedNames, enumEntryName, platformTypeIn, swiftEnumCaseName } from './emit/names'
import { FIXED_GENERATED_NAMES, VOCABULARY_NAMES, generatedNames, memberGeneratedNames, valueGetterName, valueListenerName } from './names'

/** Characters a string-literal value may not contain. */
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f\u2028\u2029]/

export interface Subject {
  contract?: string
  member?: string
}

const showLocation = (l: SourceLocation) => `${l.file}:${l.line}:${l.column}`

/**
 * Checks a member, parameter or struct field name: ASCII (nitrogen refuses non-ASCII), a plain identifier
 * that Swift, Kotlin and C++ all accept, and not reserved in any target (rule 9). Returns the diagnostic, if any.
 */
export function checkName(
  name: string,
  what: 'member' | 'parameter' | 'field',
  location: SourceLocation,
  subject: Subject,
): Diagnostic | undefined {
  if (/[^\x00-\x7f]/.test(name)) {
    return diagnostic(
      'NON_ASCII_NAME',
      location,
      `the ${what} name "${name}" has a non-ASCII character; Nitro creates JavaScript names with ASCII-only functions, so use an ASCII name`,
      subject,
    )
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return diagnostic('INVALID_NAME', location, `the ${what} name "${name}" must use only ASCII letters, digits and _, and not start with a digit`, subject)
  }
  const targets = reservedIn(name)
  if (targets.length > 0) {
    return diagnostic(
      'RESERVED_NAME',
      location,
      `the ${what} name "${name}" is reserved in ${targets.join(', ')}; choose another name (the generator never renames, so the contract and the native API keep the same names)`,
      subject,
    )
  }
  return undefined
}

/** A contract as the reader saw it, before the module-wide rules. */
export interface ReadContract {
  name: string
  location: SourceLocation
  /** Every member name the contract declares, read or not, with its kind when it is a value. */
  memberNames: { name: string; location: SourceLocation; isValue: boolean }[]
}

/** A named type as the reader saw it, in reading order, with the contract and member that first reached it. */
export interface ReadType {
  type: NamedType
  subject: Subject
}

export interface ModuleVerdict {
  diagnostics: Diagnostic[]
  /** Names of contracts and types that a module-wide rule refused. */
  refusedContracts: Set<string>
  refusedTypes: Set<string>
}

/**
 * The rules that need the whole set of files passed to `readContracts`: rule 1 (one declaration per name,
 * ignoring case), rule 2 (names generated for a value), rule 11 (contract names against each other and against
 * generated names).
 */
export function validateModule(contracts: readonly ReadContract[], types: readonly ReadType[]): ModuleVerdict {
  const diagnostics: Diagnostic[] = []
  const refusedContracts = new Set<string>()
  const refusedTypes = new Set<string>()

  // Rule 11: contracts unique ignoring case, and not named like a generated class.
  const contractByKey = new Map<string, ReadContract>()
  const generated = new Map(generatedNames(contracts).map((n) => [n.toLowerCase(), n]))
  for (const contract of contracts) {
    const key = contract.name.toLowerCase()
    const first = contractByKey.get(key)
    if (first !== undefined) {
      refusedContracts.add(contract.name)
      diagnostics.push(
        diagnostic(
          'CONTRACT_NAME_CONFLICT',
          contract.location,
          `the contract "${contract.name}" has the name of the contract "${first.name}" at ${showLocation(first.location)} (names must differ ignoring case, because they name generated files); rename one`,
          { contract: contract.name },
        ),
      )
      continue
    }
    contractByKey.set(key, contract)
    const clash = generated.get(key)
    if (clash !== undefined) {
      refusedContracts.add(contract.name)
      diagnostics.push(
        diagnostic(
          'GENERATED_NAME_CONFLICT',
          contract.location,
          `the contract "${contract.name}" takes the name "${clash}", which the generator declares itself; rename the contract`,
          { contract: contract.name },
        ),
      )
    }
  }

  // Rule 2: a value `x` generates getX and addOnXChangedListener; no other member may take them.
  for (const contract of contracts) {
    const generatedFor = new Map<string, string>()
    for (const m of contract.memberNames.filter((m) => m.isValue)) {
      const getter = valueGetterName(m.name)
      const other = generatedFor.get(getter)
      if (other !== undefined) {
        refusedContracts.add(contract.name)
        diagnostics.push(
          diagnostic(
            'VALUE_NAME_COLLISION',
            m.location,
            `the values "${other}" and "${m.name}" both generate "${getter}" and "${valueListenerName(m.name)}"; rename one`,
            { contract: contract.name, member: m.name },
          ),
        )
        continue
      }
      generatedFor.set(getter, m.name)
      generatedFor.set(valueListenerName(m.name), m.name)
    }
    for (const m of contract.memberNames) {
      const value = generatedFor.get(m.name)
      if (value === undefined) continue
      refusedContracts.add(contract.name)
      diagnostics.push(
        diagnostic(
          'VALUE_NAME_COLLISION',
          m.location,
          `"${m.name}" is the name the generator gives to the value "${value}" (getter "${valueGetterName(value)}", listener "${valueListenerName(value)}"); rename the member or the value`,
          { contract: contract.name, member: m.name },
        ),
      )
    }
  }

  // Rules 1 and 11: the argument, result and value structs of two members may not take one name, ignoring
  // case (`Shop.showOrder` and `ShopShow.order` both give `ShopShowOrderArguments`). After rule 2, which already
  // refuses two values of one contract that differ only by case. One refusal per member.
  // Seeded with the names derived from each contract name, so `Hybrid.x` (`HybridXResult`) and the contract
  // `XResult` (`HybridXResult`, its hybrid class) collide too.
  const structOwner = new Map<string, { contract: string; member?: string; name: string }>()
  for (const contract of contracts) {
    if (refusedContracts.has(contract.name)) continue
    for (const name of contractDerivedNames(contract.name)) if (!structOwner.has(name.toLowerCase())) structOwner.set(name.toLowerCase(), { contract: contract.name, name })
  }
  const derivedFromContract = new Set(structOwner.keys())
  for (const contract of contracts) {
    if (refusedContracts.has(contract.name)) continue
    for (const m of contract.memberNames) {
      for (const name of memberGeneratedNames(contract.name, m)) {
        const first = structOwner.get(name.toLowerCase())
        if (first === undefined) {
          structOwner.set(name.toLowerCase(), { contract: contract.name, member: m.name, name })
          continue
        }
        if (first.contract === contract.name && first.member === m.name) continue
        if (refusedContracts.has(contract.name)) break
        refusedContracts.add(contract.name)
        diagnostics.push(
          diagnostic(
            'GENERATED_NAME_CONFLICT',
            m.location,
            `the member "${m.name}" of "${contract.name}" makes the generator declare "${name}", which ${first.member === undefined ? `the contract "${first.contract}"` : `the member "${first.member}" of "${first.contract}"`} makes it declare too ("${first.name}"); rename one`,
            { contract: contract.name, member: m.name },
          ),
        )
      }
    }
  }

  // Rule 1: one declaration per name per module, ignoring case; not the name of a contract, of a generated
  // class or of the vocabulary.
  const reserved = new Map([...FIXED_GENERATED_NAMES, ...generated.values()].map((n) => [n.toLowerCase(), n]))
  const vocabulary = new Map(VOCABULARY_NAMES.map((n) => [n.toLowerCase(), n]))
  const typeByKey = new Map<string, ReadType>()
  for (const read of types) {
    const { type, subject } = read
    const key = type.name.toLowerCase()
    const first = typeByKey.get(key)
    if (first !== undefined) {
      if (first.type.name === type.name && namedShape(first.type) === namedShape(type)) continue
      refusedTypes.add(type.name)
      refusedTypes.add(first.type.name)
      const how = first.type.name === type.name ? 'with a different shape' : 'with a name that differs only by case'
      diagnostics.push(
        diagnostic(
          'TYPE_NAME_CONFLICT',
          type.location,
          `another type "${first.type.name}" is declared ${how} at ${showLocation(first.type.location)}; one declaration per name per module: rename one`,
          subject,
        ),
      )
      continue
    }
    typeByKey.set(key, read)
    const generatedClash = reserved.get(key)
    if (generatedClash !== undefined) {
      refusedTypes.add(type.name)
      diagnostics.push(
        diagnostic('GENERATED_NAME_CONFLICT', type.location, `the type "${type.name}" takes the name "${generatedClash}", which the generator declares itself; rename the type`, subject),
      )
      continue
    }
    const contract = contractByKey.get(key)
    const vocabularyClash = vocabulary.get(key)
    if (contract !== undefined || vocabularyClash !== undefined) {
      refusedTypes.add(type.name)
      const other = contract !== undefined ? `the contract "${contract.name}" at ${showLocation(contract.location)}` : `the vocabulary type "${vocabularyClash}"`
      diagnostics.push(diagnostic('TYPE_NAME_CONFLICT', type.location, `the type "${type.name}" has the name of ${other}; rename one`, subject))
    }
  }

  // Names the emitters write unqualified. A contract or a type may not take a platform type
  // name, a prefix nitrogen uses for its own types, or `J` + another name (nitrogen's JNI class of that type).
  const declared = new Map<string, string>()
  for (const c of contracts) if (!refusedContracts.has(c.name)) declared.set(c.name.toLowerCase(), c.name)
  for (const { type } of types) if (!refusedTypes.has(type.name)) declared.set(type.name.toLowerCase(), type.name)
  for (const [key, s] of structOwner) if (!derivedFromContract.has(key) && !declared.has(key)) declared.set(key, s.name)
  const nameRule = (name: string): { code: 'PLATFORM_TYPE_NAME' | 'GENERATED_NAME_CONFLICT'; message: string } | undefined => {
    const languages = platformTypeIn(name)
    if (languages.length > 0) {
      return { code: 'PLATFORM_TYPE_NAME', message: `"${name}" is a type name that generated ${languages.join(', ')} code uses unqualified; rename it` }
    }
    const prefix = NITROGEN_PREFIXES.find((p) => name.startsWith(p))
    if (prefix !== undefined) {
      return { code: 'GENERATED_NAME_CONFLICT', message: `"${name}" starts with "${prefix}", which nitrogen uses for the names of its own types; rename it` }
    }
    const jni = /^J[A-Z]/.test(name) ? declared.get(name.slice(1).toLowerCase()) : undefined
    if (jni !== undefined) {
      return { code: 'GENERATED_NAME_CONFLICT', message: `"${name}" is the name nitrogen gives the JNI class of "${jni}"; rename it` }
    }
    return undefined
  }
  for (const contract of contracts) {
    if (refusedContracts.has(contract.name)) continue
    const hit = nameRule(contract.name)
    if (hit === undefined) continue
    refusedContracts.add(contract.name)
    diagnostics.push(diagnostic(hit.code, contract.location, `the contract ${hit.message}`, { contract: contract.name }))
  }
  const seen = new Set<string>()
  for (const { type, subject } of types) {
    if (refusedTypes.has(type.name) || seen.has(type.name)) continue
    seen.add(type.name)
    const hit = nameRule(type.name)
    if (hit !== undefined) {
      refusedTypes.add(type.name)
      diagnostics.push(diagnostic(hit.code, type.location, `the type ${hit.message}`, subject))
      continue
    }
    // Enum values become Swift cases and Kotlin entries (nitrogen's transform, used by the
    // app-facing enums too); two values that give one name collide, and some Swift names cannot be cases.
    const values = type.kind === 'stringEnum' ? type.values : type.kind === 'numericEnum' ? type.members.map((m) => m.name) : []
    const byEntry = new Map<string, string>()
    const bySwift = new Map<string, string>()
    // The emitters write string values into single-quoted TypeScript and Swift string literals, which
    // a control character breaks; refuse them here rather than rely on nitrogen or the compilers.
    const controlled = type.kind === 'stringEnum' ? type.values.find((v) => CONTROL_CHARACTER.test(v)) : undefined
    if (controlled !== undefined) {
      const char = controlled.match(CONTROL_CHARACTER)![0]
      const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`
      refusedTypes.add(type.name)
      diagnostics.push(
        diagnostic(
          'ENUM_VALUE_CHARACTER',
          type.location,
          `${JSON.stringify(controlled)} of "${type.name}" contains the control character ${code}; string-literal values may not contain U+0000 to U+001F, U+007F, U+2028 or U+2029`,
          subject,
        ),
      )
      continue
    }
    for (const value of values) {
      const entry = enumEntryName(value)
      const swift = swiftEnumCaseName(value)
      // Two values may differ as Kotlin entries yet give one Swift case ('café' and 'caf', 'ab_' and 'ab').
      const other = byEntry.get(entry) ?? bySwift.get(swift)
      if (other !== undefined) {
        refusedTypes.add(type.name)
        diagnostics.push(
          diagnostic(
            'ENUM_CASE_COLLISION',
            type.location,
            byEntry.has(entry)
              ? `"${other}" and "${value}" of "${type.name}" both become the Kotlin entry ${entry} and the Swift case ${swift}; make them differ by more than case and punctuation`
              : `"${other}" and "${value}" of "${type.name}" both become the Swift case ${swift}; make them differ by more than case, punctuation and non-ASCII letters`,
            subject,
          ),
        )
        break
      }
      byEntry.set(entry, value)
      bySwift.set(swift, value)
      if (SWIFT_UNUSABLE_CASES.includes(swift)) {
        refusedTypes.add(type.name)
        diagnostics.push(
          diagnostic('ENUM_CASE_NAME', type.location, `"${value}" of "${type.name}" becomes the Swift case "${swift}", which Swift cannot use as an enum case; choose another value`, subject),
        )
        break
      }
    }
  }

  return { diagnostics, refusedContracts, refusedTypes }
}
