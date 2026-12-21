import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ts } from '@ts-morph/common'
import { diagnostic, type Diagnostic, type DiagnosticCode } from './diagnostics'
import type { ContractModel, ContractModule, Field, Member, NamedType, Parameter, SourceLocation, TypeRef } from './model'
import { VOCABULARY, VOCABULARY_MODULE, VOCABULARY_NAMES } from './names'
import { fileNameRefusals } from './limits'
import { checkName, validateModule, type ReadContract, type ReadType, type Subject } from './validator'

/**
 * Reads `*.contract.ts` files into the model and refuses, with a typed diagnostic, every shape the generator does
 * not support (`DIAGNOSTICS`). Classification works on the syntax tree, because resolved types lose what the
 * rules need (inline against named unions, `a?: T` against `T | undefined`, alias names). The TypeScript checker is
 * used only to resolve a type name to its declaration, across files and renamed imports.
 *
 * TypeScript 7 ships no compiler API; the compiler here is TypeScript 6 from `@ts-morph/common`, the one nitrogen
 * uses. Standard library files are not loaded, so `Promise`, `Record`, `Date` and the like are recognised by name
 * when nothing in the contract files declares them.
 */

/** A path on disk, or an in-memory file (tests, editors). */
export type ContractSourceInput = string | { path: string; text: string }

export interface ReadResult {
  /** Holds only the contracts that read without a diagnostic. Emit nothing unless `diagnostics` is empty. */
  model: ContractModule
  diagnostics: Diagnostic[]
}

const OPTIONS: ts.CompilerOptions = {
  noLib: true,
  noEmit: true,
  types: [],
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
}

/** Names of the standard library a contract may meet; anything else unresolved is an unknown type. */
const PROMISE = 'Promise'
/** Checker codes the reader refuses: 1016 required parameter after an optional one, 2300 duplicate identifier,
 * 2717 a property declared twice with two types. */
const TYPESCRIPT_ERRORS = new Set([1016, 2300, 2717])
const BUILTIN_ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'AggregateError'])
const BUILTIN_MAPS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'ReadonlyMap', 'ReadonlySet'])
const BUILTIN_ARRAYS = new Set(['Array', 'ReadonlyArray'])

/** Where a type may appear decides whether `T | undefined` is allowed there. */
type Position = 'parameter' | 'result' | 'field' | 'value' | 'element'

type Target =
  | { kind: 'vocabulary'; name: string }
  | { kind: 'builtin'; name: string }
  | { kind: 'declaration'; declaration: ts.Declaration; importedName?: string }
  | { kind: 'unknown'; name: string; importedName?: string }
  | { kind: 'unsupported' }

interface NamedEntry {
  state: 'reading' | 'done'
  type?: NamedType
}

function createHost(memory: Map<string, string>): ts.CompilerHost {
  const host = ts.createCompilerHost(OPTIONS, true)
  const fileExists = host.fileExists.bind(host)
  const readFile = host.readFile.bind(host)
  const getSourceFile = host.getSourceFile.bind(host)
  const directoryExists = host.directoryExists?.bind(host)
  host.fileExists = (file) => memory.has(file) || fileExists(file)
  host.readFile = (file) => memory.get(file) ?? readFile(file)
  host.directoryExists = (dir) => [...memory.keys()].some((file) => file.startsWith(`${dir}/`)) || (directoryExists?.(dir) ?? false)
  host.getSourceFile = (file, language, onError, create) => {
    const text = memory.get(file)
    return text === undefined ? getSourceFile(file, language, onError, create) : ts.createSourceFile(file, text, language, true)
  }
  return host
}

const unwrap = (node: ts.TypeNode): ts.TypeNode => (ts.isParenthesizedTypeNode(node) ? unwrap(node.type) : node)

const isUndefined = (node: ts.TypeNode) => node.kind === ts.SyntaxKind.UndefinedKeyword
const isNull = (node: ts.TypeNode) => ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword
const isStringLiteral = (node: ts.TypeNode) => ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)
const isNumberLiteral = (node: ts.TypeNode) =>
  ts.isLiteralTypeNode(node) &&
  (ts.isNumericLiteral(node.literal) ||
    (ts.isPrefixUnaryExpression(node.literal) && node.literal.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.literal.operand)))

function flattenUnion(node: ts.UnionTypeNode): ts.TypeNode[] {
  return node.types.flatMap((part) => {
    const inner = unwrap(part)
    return ts.isUnionTypeNode(inner) ? flattenUnion(inner) : [inner]
  })
}

const optional = (type: TypeRef): TypeRef => (type.kind === 'optional' ? type : { kind: 'optional', type })

const UNION_CASE_KINDS = new Set<string>(['string', 'number', 'boolean', 'int64', 'uint64', 'arrayBuffer'])

class Reader {
  readonly diagnostics: Diagnostic[] = []
  readonly contracts: { read: ReadContract; model?: Omit<ContractModel, 'types'> }[] = []
  readonly types: ReadType[] = []
  private readonly named = new Map<ts.Declaration, NamedEntry>()
  private readonly checker: ts.TypeChecker

  constructor(
    private readonly program: ts.Program,
    private readonly display: Map<string, string>,
  ) {
    this.checker = program.getTypeChecker()
  }

  location(node: ts.Node): SourceLocation {
    const file = node.getSourceFile()
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file))
    return { file: this.display.get(file.fileName) ?? file.fileName, line: line + 1, column: character + 1 }
  }

  refuse(code: DiagnosticCode, node: ts.Node, message: string, subject: Subject): undefined {
    this.diagnostics.push(diagnostic(code, this.location(node), message, subject))
    return undefined
  }

  readFile(file: ts.SourceFile): void {
    const syntax = this.program.getSyntacticDiagnostics(file)
    const first = syntax[0]
    if (first !== undefined) {
      const { line, character } = file.getLineAndCharacterOfPosition(first.start ?? 0)
      const message = ts.flattenDiagnosticMessageText(first.messageText, ' ')
      this.diagnostics.push(
        diagnostic('SYNTAX_ERROR', { file: this.display.get(file.fileName) ?? file.fileName, line: line + 1, column: character + 1 }, `the file is not valid TypeScript: ${message}`),
      )
      return
    }
    // Checker errors that the syntax tree alone does not show and that would make the model wrong.
    const semantic = this.program.getSemanticDiagnostics(file).find((d) => TYPESCRIPT_ERRORS.has(d.code))
    if (semantic !== undefined) {
      const { line, character } = file.getLineAndCharacterOfPosition(semantic.start ?? 0)
      const message = ts.flattenDiagnosticMessageText(semantic.messageText, ' ')
      this.diagnostics.push(
        diagnostic('TYPESCRIPT_ERROR', { file: this.display.get(file.fileName) ?? file.fileName, line: line + 1, column: character + 1 }, `the file is not valid TypeScript: ${message}`),
      )
      return
    }
    const before = { contracts: this.contracts.length, diagnostics: this.diagnostics.length }
    for (const statement of file.statements) {
      if (ts.isInterfaceDeclaration(statement)) this.readInterface(statement)
    }
    const quiet = this.contracts.length === before.contracts && this.diagnostics.length === before.diagnostics
    if (quiet && file.fileName.endsWith('.contract.ts')) {
      this.diagnostics.push(
        diagnostic(
          'NO_CONTRACT',
          { file: this.display.get(file.fileName) ?? file.fileName, line: 1, column: 1 },
          `this contract file declares no contract; write \`import type { Contract } from '${VOCABULARY_MODULE}'\` and \`export interface Name extends Contract { ... }\``,
        ),
      )
    }
  }

  /** Resolves a type name to the vocabulary, a standard library name, or a declaration of the contract files. */
  resolve(name: ts.EntityName | ts.Expression): Target {
    if (!ts.isIdentifier(name)) return { kind: 'unsupported' }
    const symbol = this.checker.getSymbolAtLocation(name)
    if (symbol === undefined) return { kind: 'builtin', name: name.text }
    let target = symbol
    let importedName: string | undefined
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const declaration = symbol.declarations?.[0]
      if (declaration === undefined || !ts.isImportSpecifier(declaration)) return { kind: 'unsupported' }
      importedName = (declaration.propertyName ?? declaration.name).text
      const module = declaration.parent.parent.parent.moduleSpecifier
      if (ts.isStringLiteral(module) && module.text === VOCABULARY_MODULE) {
        return VOCABULARY_NAMES.includes(importedName) ? { kind: 'vocabulary', name: importedName } : { kind: 'unknown', name: name.text, importedName }
      }
      target = this.checker.getAliasedSymbol(symbol)
    }
    const declarations = target.declarations ?? []
    const declaration = declarations[0]
    // Without the standard library, an undeclared global name gives a symbol with no declaration.
    if (declaration === undefined) return importedName === undefined ? { kind: 'builtin', name: name.text } : { kind: 'unknown', name: name.text, importedName }
    if (declarations.length > 1) return { kind: 'unsupported' }
    return { kind: 'declaration', declaration, importedName }
  }

  isContractInterface(node: ts.InterfaceDeclaration): boolean {
    return (node.heritageClauses ?? []).some((clause) => clause.types.some((base) => {
      const target = this.resolve(base.expression)
      return target.kind === 'vocabulary' && target.name === VOCABULARY.contract
    }))
  }

  readInterface(node: ts.InterfaceDeclaration): void {
    const bases = (node.heritageClauses ?? []).flatMap((clause) => clause.types.map((base) => ({ base, target: this.resolve(base.expression) })))
    const isContract = bases.some(({ target }) => target.kind === 'vocabulary' && target.name === VOCABULARY.contract)
    if (!isContract) {
      for (const { base, target } of bases) {
        const name =
          target.kind === 'declaration' || target.kind === 'unknown'
            ? (target.importedName ?? (target.kind === 'declaration' ? (target.declaration as ts.NamedDeclaration).name?.getText() : target.name))
            : undefined
        const qualified = ts.isPropertyAccessExpression(base.expression) && base.expression.name.text === VOCABULARY.contract
        if (name === VOCABULARY.contract || qualified) {
          this.refuse(
            'VOCABULARY_IMPORT',
            base,
            `"${node.name.text}" extends a "Contract" that is not the vocabulary one; write \`import type { Contract } from '${VOCABULARY_MODULE}'\``,
            { contract: node.name.text },
          )
        }
      }
      return
    }

    const contract = node.name.text
    const subject: Subject = { contract }
    let valid = true
    if (node.typeParameters !== undefined) {
      valid = !!this.refuse('GENERIC_TYPE', node.name, `the contract "${contract}" is generic; contracts and their types cannot be generic (only Value<T> is); declare one contract per use`, subject)
    }
    if (bases.length !== 1 || (node.heritageClauses ?? []).length !== 1) {
      valid = !!this.refuse('CONTRACT_EXTENDS', node.name, `the contract "${contract}" must extend Contract and nothing else; copy the members it should share`, subject)
    }
    if (node.members.length === 0) {
      valid = !!this.refuse('EMPTY_CONTRACT', node.name, `the contract "${contract}" has no member; add at least one call or value`, subject)
    }

    const members: Member[] = []
    const memberNames: ReadContract['memberNames'] = []
    const seen = new Set<string>()
    for (const member of node.members) {
      const read = this.readMember(member, contract, seen, memberNames)
      if (read === undefined) valid = false
      else members.push(read)
    }
    const read: ReadContract = { name: contract, location: this.location(node.name), memberNames }
    this.contracts.push({ read, model: valid ? { name: contract, location: read.location, members } : undefined })
  }

  readMember(member: ts.TypeElement, contract: string, seen: Set<string>, names: ReadContract['memberNames']): Member | undefined {
    if (!ts.isMethodSignature(member) && !ts.isPropertySignature(member)) {
      return this.refuse('UNSUPPORTED_MEMBER', member, 'a contract holds only methods (calls) and `name: Value<T>` properties (values); remove this signature', { contract })
    }
    const nameText = member.name.getText()
    if (!ts.isIdentifier(member.name)) {
      return this.refuse('INVALID_NAME', member.name, `the member name ${nameText} must be a plain identifier (no quotes, no computed names)`, { contract, member: nameText })
    }
    const name = member.name.text
    const subject: Subject = { contract, member: name }
    const location = this.location(member.name)
    if (seen.has(name)) {
      return this.refuse('DUPLICATE_MEMBER', member.name, `"${name}" is declared more than once; overloads are not supported, give each call a distinct name`, subject)
    }
    seen.add(name)
    const isValueProperty = ts.isPropertySignature(member) && member.type !== undefined && this.isValueReference(member.type)
    names.push({ name, location, isValue: isValueProperty })
    const nameProblem = checkName(name, 'member', location, subject)
    if (nameProblem !== undefined) {
      this.diagnostics.push(nameProblem)
      return undefined
    }
    if (member.questionToken !== undefined) {
      return this.refuse('OPTIONAL_MEMBER', member.name, `"${name}" is optional; a contract member cannot be optional, every provider implements all of them`, subject)
    }
    return ts.isMethodSignature(member) ? this.readMethod(member, name, location, subject) : this.readProperty(member, name, location, subject)
  }

  isValueReference(node: ts.TypeNode): boolean {
    const type = unwrap(node)
    if (!ts.isTypeReferenceNode(type)) return false
    const target = this.resolve(type.typeName)
    return target.kind === 'vocabulary' && target.name === VOCABULARY.value
  }

  readProperty(member: ts.PropertySignature, name: string, location: SourceLocation, subject: Subject): Member | undefined {
    if (member.type === undefined) return this.refuse('MISSING_TYPE', member, `the property "${name}" has no type; write \`${name}: Value<T>\``, subject)
    const type = unwrap(member.type)
    if (ts.isTypeReferenceNode(type)) {
      const target = this.resolve(type.typeName)
      if (target.kind === 'vocabulary' && target.name === VOCABULARY.value) {
        const argument = type.typeArguments?.[0]
        if (argument === undefined || type.typeArguments!.length !== 1) {
          return this.refuse('MISSING_TYPE', type, `"${name}": Value takes exactly one type, \`Value<T>\``, subject)
        }
        const valueType = this.type(argument, 'value', subject)
        return valueType === undefined ? undefined : { kind: 'value', name, location, type: valueType }
      }
      if (type.typeArguments !== undefined) {
        return this.refuse(
          'GENERIC_TYPE',
          type,
          `"${type.typeName.getText()}" is generic; the only generic a contract may use is Value<T>, imported from '${VOCABULARY_MODULE}'`,
          subject,
        )
      }
    }
    if (ts.isFunctionTypeNode(type)) {
      return this.refuse('PROPERTY_NOT_VALUE', member.name, `"${name}" is a function-typed property; write it as a method: \`${name}(...): R\``, subject)
    }
    return this.refuse(
      'PROPERTY_NOT_VALUE',
      member.name,
      `the property "${name}" must be a value that can change, \`${name}: Value<T>\`; for a call, write a method`,
      subject,
    )
  }

  readMethod(member: ts.MethodSignature, name: string, location: SourceLocation, subject: Subject): Member | undefined {
    if (member.typeParameters !== undefined) {
      return this.refuse('GENERIC_TYPE', member.name, `the call "${name}" is generic; calls cannot be generic, declare one call per type`, subject)
    }
    const parameters: Parameter[] = []
    let valid = true
    for (const parameter of member.parameters) {
      const read = this.readParameter(parameter, subject)
      if (read === undefined) valid = false
      else parameters.push(read)
    }
    if (member.type === undefined) {
      return this.refuse('MISSING_TYPE', member.name, `the call "${name}" has no return type; write \`: void\`, \`: T\` or \`: Promise<T>\``, subject)
    }
    const returned = unwrap(member.type)
    if (returned.kind === ts.SyntaxKind.VoidKeyword) return valid ? { kind: 'voidCall', name, location, parameters } : undefined
    if (ts.isTypeReferenceNode(returned)) {
      const target = this.resolve(returned.typeName)
      if (target.kind === 'builtin' && target.name === PROMISE) {
        const argument = returned.typeArguments?.[0]
        if (argument === undefined) return this.refuse('MISSING_TYPE', returned, `write the Promise's type: \`Promise<T>\` or \`Promise<void>\``, subject)
        if (unwrap(argument).kind === ts.SyntaxKind.VoidKeyword) {
          return valid ? { kind: 'promiseCall', name, location, parameters, result: { kind: 'void' } } : undefined
        }
        const result = this.type(argument, 'result', subject)
        return valid && result !== undefined ? { kind: 'promiseCall', name, location, parameters, result } : undefined
      }
    }
    const result = this.type(returned, 'result', subject)
    return valid && result !== undefined ? { kind: 'syncCall', name, location, parameters, result } : undefined
  }

  readParameter(parameter: ts.ParameterDeclaration, subject: Subject): Parameter | undefined {
    if (!ts.isIdentifier(parameter.name)) {
      return this.refuse('INVALID_NAME', parameter.name, 'a parameter must be a plain name; destructuring is not supported', subject)
    }
    const name = parameter.name.text
    if (parameter.dotDotDotToken !== undefined) {
      return this.refuse('REST_PARAMETER', parameter, `"...${name}" is a rest parameter; declare one array parameter instead: \`${name}: T[]\``, subject)
    }
    const location = this.location(parameter.name)
    const nameProblem = checkName(name, 'parameter', location, subject)
    if (nameProblem !== undefined) {
      this.diagnostics.push(nameProblem)
      return undefined
    }
    if (parameter.type === undefined) return this.refuse('MISSING_TYPE', parameter, `the parameter "${name}" has no type; give it one`, subject)
    const type = this.type(parameter.type, 'parameter', subject)
    if (type === undefined) return undefined
    const questionToken = parameter.questionToken !== undefined
    return { name, type: questionToken ? optional(type) : type, questionToken, location }
  }

  /** Classifies a type node. Returns undefined after a refusal, or when a named type it uses was refused. */
  type(node: ts.TypeNode, position: Position, subject: Subject): TypeRef | undefined {
    node = unwrap(node)
    switch (node.kind) {
      case ts.SyntaxKind.StringKeyword:
        return { kind: 'string' }
      case ts.SyntaxKind.NumberKeyword:
        return { kind: 'number' }
      case ts.SyntaxKind.BooleanKeyword:
        return { kind: 'boolean' }
      case ts.SyntaxKind.BigIntKeyword:
        return this.refuse('BARE_BIGINT', node, `a bare bigint does not say its signedness; write Int64 or UInt64, imported from '${VOCABULARY_MODULE}' (a plain number is a double)`, subject)
      case ts.SyntaxKind.AnyKeyword:
      case ts.SyntaxKind.UnknownKeyword:
        return this.refuse('ANY_UNKNOWN', node, `"${node.getText()}" cannot cross the bridge; declare a named struct, or a named union of primitives`, subject)
      case ts.SyntaxKind.VoidKeyword:
        return this.refuse('VOID_POSITION', node, 'void is only a return type: `name(): void` or `name(): Promise<void>`', subject)
    }
    if (ts.isLiteralTypeNode(node)) {
      if (isNull(node)) return this.refuse('NULL_TYPE', node, 'null is not allowed in a contract; write `T | undefined` or `name?: T`', subject)
      if (isNumberLiteral(node)) return this.refuse('NUMBER_LITERAL_UNION', node, 'a number literal type becomes a double and loses its value; use number, or a numeric enum', subject)
      return this.refuse('LITERAL_TYPE', node, `the literal type ${node.getText()} cannot cross the bridge; use string or boolean, or a named union of at least two strings: \`type Kind = 'a' | 'b'\``, subject)
    }
    if (ts.isUnionTypeNode(node)) return this.union(node, position, subject)
    if (ts.isArrayTypeNode(node)) {
      const element = this.type(node.elementType, 'element', subject)
      return element === undefined ? undefined : { kind: 'array', element }
    }
    if (ts.isTupleTypeNode(node)) {
      return this.refuse('TUPLE', node, 'tuples are not supported; declare a named struct with one field per item, for example `type Pair = { first: number; second: string }`', subject)
    }
    if (ts.isFunctionTypeNode(node) || ts.isConstructorTypeNode(node)) {
      return this.refuse(
        'CALLBACK',
        node,
        'a contract cannot take or return a function; return a Promise for a late result, or use a `Value<T>` member for something that changes',
        subject,
      )
    }
    if (ts.isTypeLiteralNode(node)) {
      return this.refuse('ANONYMOUS_OBJECT', node, 'an anonymous object type cannot cross the bridge; declare it as a named type, for example `type Point = { x: number; y: number }`', subject)
    }
    if (ts.isTypeReferenceNode(node)) return this.reference(node, subject)
    return this.refuse('UNSUPPORTED_TYPE', node, `the type "${node.getText()}" is not supported in a contract`, subject)
  }

  union(node: ts.UnionTypeNode, position: Position, subject: Subject): TypeRef | undefined {
    const parts = flattenUnion(node)
    if (parts.some(isNull)) return this.refuse('NULL_TYPE', node, 'null is not allowed in a contract; write `T | undefined` or `name?: T`', subject)
    const rest = parts.filter((part) => !isUndefined(part))
    if (rest.length === 1 && rest.length < parts.length) {
      if (position === 'element') {
        return this.refuse('OPTIONAL_POSITION', node, 'an optional is allowed in a parameter, a result, a struct field or a value, not inside an array, a record or a union', subject)
      }
      const inner = this.type(rest[0]!, 'element', subject)
      return inner === undefined ? undefined : optional(inner)
    }
    if (rest.length > 0 && rest.every(isNumberLiteral)) {
      return this.refuse('NUMBER_LITERAL_UNION', node, 'a union of number literals becomes a double and loses its values; use a numeric enum', subject)
    }
    return this.refuse('INLINE_UNION', node, `inline unions are not supported; declare a named type, for example \`type Status = 'a' | 'b'\`, and use its name here`, subject)
  }

  reference(node: ts.TypeReferenceNode, subject: Subject): TypeRef | undefined {
    const target = this.resolve(node.typeName)
    const name = node.typeName.getText()
    const args = node.typeArguments ?? []
    switch (target.kind) {
      case 'unsupported':
        return this.refuse('UNSUPPORTED_TYPE', node, `the type "${name}" cannot be read: write a plain name declared once, or imported by name`, subject)
      case 'unknown':
        return this.refuse('UNKNOWN_TYPE', node, `the type "${name}" is not declared in the contract files and is not part of the vocabulary of '${VOCABULARY_MODULE}'; declare it or import it`, subject)
      case 'vocabulary':
        if (target.name === VOCABULARY.int64) return { kind: 'int64' }
        if (target.name === VOCABULARY.uint64) return { kind: 'uint64' }
        if (target.name === VOCABULARY.value) return this.refuse('VALUE_POSITION', node, 'Value<T> is only the type of a contract property, `name: Value<T>`; here write T', subject)
        return this.refuse('UNSUPPORTED_TYPE', node, 'Contract is only the base of a contract interface, not a type to pass', subject)
      case 'builtin':
        return this.builtin(node, target.name, args, subject)
      case 'declaration':
        break
    }
    const declaration = target.declaration
    if (args.length > 0 || ((ts.isTypeAliasDeclaration(declaration) || ts.isInterfaceDeclaration(declaration)) && declaration.typeParameters !== undefined)) {
      return this.refuse('GENERIC_TYPE', node, `"${name}" is generic; the only generic a contract may use is Value<T>; declare a named type for each use`, subject)
    }
    if (ts.isTypeParameterDeclaration(declaration)) {
      return this.refuse('GENERIC_TYPE', node, `"${name}" is a type parameter; contracts cannot be generic (only Value<T> is)`, subject)
    }
    if (ts.isInterfaceDeclaration(declaration) && this.isContractInterface(declaration)) {
      return this.refuse('UNSUPPORTED_TYPE', node, `"${name}" is a contract; a contract cannot be passed as a value, declare a struct`, subject)
    }
    if (!ts.isInterfaceDeclaration(declaration) && !ts.isTypeAliasDeclaration(declaration) && !ts.isEnumDeclaration(declaration)) {
      return this.refuse('UNSUPPORTED_TYPE', node, `"${name}" is not a type alias, an interface or an enum`, subject)
    }
    const named = this.named_(declaration, subject)
    return named === undefined ? undefined : { kind: 'named', name: named.name }
  }

  builtin(node: ts.TypeReferenceNode, name: string, args: readonly ts.TypeNode[], subject: Subject): TypeRef | undefined {
    if (name === PROMISE) return this.refuse('PROMISE_POSITION', node, 'Promise<T> is only the return type of a call: `name(...): Promise<T>`', subject)
    if (name === 'ArrayBuffer') return { kind: 'arrayBuffer' }
    if (name === 'Record') {
      const [key, value] = args
      if (key === undefined || value === undefined) return this.refuse('UNSUPPORTED_TYPE', node, 'write Record<string, T>', subject)
      if (unwrap(key).kind !== ts.SyntaxKind.StringKeyword) {
        return this.refuse('RECORD_KEY', node, `record keys must be string (Kotlin records require string keys); write Record<string, ${value.getText()}>`, subject)
      }
      const read = this.type(value, 'element', subject)
      return read === undefined ? undefined : { kind: 'record', value: read }
    }
    if (name === 'Date') return this.refuse('DATE_TYPE', node, 'Date cannot cross the bridge; write number (epoch milliseconds) or an ISO string', subject)
    if (BUILTIN_MAPS.has(name)) return this.refuse('MAP_SET_TYPE', node, `${name} cannot cross the bridge; write Record<string, T> for a map, or T[] for a set`, subject)
    if (BUILTIN_ERRORS.has(name)) {
      return this.refuse('ERROR_TYPE', node, `${name} cannot be a value in a contract; a failure rejects the Promise or throws the library's typed error`, subject)
    }
    if (BUILTIN_ARRAYS.has(name)) {
      const element = args[0]?.getText() ?? 'T'
      return this.refuse('UNSUPPORTED_TYPE', node, `write ${element}[] instead of ${name}<${element}>`, subject)
    }
    if (name === 'Function') return this.refuse('CALLBACK', node, 'a contract cannot take or return a function; return a Promise for a late result, or use a `Value<T>` member', subject)
    return this.refuse('UNKNOWN_TYPE', node, `the type "${name}" is not declared in the contract files and is not part of the vocabulary of '${VOCABULARY_MODULE}'; declare it or import it`, subject)
  }

  /** Reads a named type once; a second reference reuses it. A reference back into a type being read is recursion. */
  named_(declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration, subject: Subject): NamedType | undefined {
    const entry = this.named.get(declaration)
    if (entry !== undefined) {
      if (entry.state === 'reading') {
        this.refuse(
          'RECURSIVE_TYPE',
          declaration.name,
          `"${declaration.name.text}" refers to itself; a recursive type cannot cross the bridge, flatten it (for example a list of items with a parentId)`,
          subject,
        )
        entry.state = 'done'
      }
      return entry.type
    }
    const reading: NamedEntry = { state: 'reading' }
    this.named.set(declaration, reading)
    const index = this.types.length
    const type = this.namedBody(declaration, subject)
    // A recursion found inside the body leaves the entry done without a type.
    if (reading.state === 'done') {
      reading.type = undefined
      return undefined
    }
    reading.state = 'done'
    reading.type = type
    if (type !== undefined) this.types.splice(index, 0, { type, subject })
    return type
  }

  namedBody(declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration, subject: Subject): NamedType | undefined {
    const name = declaration.name.text
    const location = this.location(declaration.name)
    if (ts.isEnumDeclaration(declaration)) return this.enumType(declaration, name, location, subject)
    if (ts.isInterfaceDeclaration(declaration)) {
      if (declaration.heritageClauses !== undefined) {
        return this.refuse('STRUCT_SHAPE', declaration.name, `the struct "${name}" extends another type; a struct cannot extend, copy the fields into it`, subject)
      }
      return this.struct(declaration.members, declaration.name, name, location, subject)
    }
    const body = unwrap(declaration.type)
    if (ts.isTypeLiteralNode(body)) return this.struct(body.members, declaration.name, name, location, subject)
    if (ts.isUnionTypeNode(body)) return this.namedUnion(body, name, location, subject)
    if (isStringLiteral(body)) {
      return this.refuse('LITERAL_TYPE', body, `"${name}" is a single string literal; a named union needs at least two strings, \`type ${name} = 'a' | 'b'\`, or use string`, subject)
    }
    if (isNumberLiteral(body)) return this.refuse('NUMBER_LITERAL_UNION', body, `"${name}" is a number literal; it becomes a double and loses its value, use number or a numeric enum`, subject)
    if (isNull(body)) return this.refuse('NULL_TYPE', body, 'null is not allowed in a contract; write `T | undefined` where the type is used', subject)
    // Run the type through the classifier first, so that `type X = bigint` gives the specific refusal.
    const inner = this.type(body, 'element', subject)
    if (inner === undefined) return undefined
    return this.refuse('ALIAS_NOT_SUPPORTED', declaration.name, `"${name}" is only another name for ${body.getText()}; write ${body.getText()} where it is used`, subject)
  }

  struct(members: ts.NodeArray<ts.TypeElement>, nameNode: ts.Node, name: string, location: SourceLocation, subject: Subject): NamedType | undefined {
    if (members.length === 0) return this.refuse('EMPTY_STRUCT', nameNode, `the struct "${name}" has no field; add at least one`, subject)
    const fields: Field[] = []
    let valid = true
    for (const member of members) {
      if (!ts.isPropertySignature(member)) {
        valid = !!this.refuse('STRUCT_SHAPE', member, `the struct "${name}" may only have fields; methods, index and call signatures are not supported`, subject)
        continue
      }
      if (!ts.isIdentifier(member.name)) {
        valid = !!this.refuse('INVALID_NAME', member.name, `the field name ${member.name.getText()} must be a plain identifier`, subject)
        continue
      }
      const fieldName = member.name.text
      const fieldLocation = this.location(member.name)
      const nameProblem = checkName(fieldName, 'field', fieldLocation, subject)
      if (nameProblem !== undefined) {
        this.diagnostics.push(nameProblem)
        valid = false
        continue
      }
      if (member.type === undefined) {
        valid = !!this.refuse('MISSING_TYPE', member, `the field "${name}.${fieldName}" has no type`, subject)
        continue
      }
      const type = this.type(member.type, 'field', subject)
      if (type === undefined) {
        valid = false
        continue
      }
      const questionToken = member.questionToken !== undefined
      fields.push({ name: fieldName, type: questionToken ? optional(type) : type, questionToken, location: fieldLocation })
    }
    return valid ? { kind: 'struct', name, fields, location } : undefined
  }

  namedUnion(node: ts.UnionTypeNode, name: string, location: SourceLocation, subject: Subject): NamedType | undefined {
    const parts = flattenUnion(node)
    if (parts.some(isNull)) return this.refuse('NULL_TYPE', node, 'null is not allowed in a contract; write `T | undefined` where the type is used', subject)
    if (parts.some(isUndefined)) {
      return this.refuse('OPTIONAL_POSITION', node, `a named type cannot be optional; remove undefined here and write \`${name} | undefined\` where it is used`, subject)
    }
    if (parts.every(isStringLiteral)) {
      const values = parts.map((part) => ((part as ts.LiteralTypeNode).literal as ts.StringLiteral).text)
      if (new Set(values).size !== values.length) return this.refuse('ENUM_SHAPE', node, `"${name}" repeats a value; list each string once`, subject)
      return { kind: 'stringEnum', name, values, location }
    }
    if (parts.every(isNumberLiteral)) return this.refuse('NUMBER_LITERAL_UNION', node, `"${name}" is a union of number literals; they become a double and lose their values, use a numeric enum`, subject)
    if (parts.some((part) => ts.isLiteralTypeNode(part))) {
      return this.refuse('UNION_CASE', node, `"${name}" mixes literals and types; use either a union of string literals or a union of primitive types`, subject)
    }
    const cases: TypeRef[] = []
    for (const part of parts) {
      const read = this.type(part, 'element', subject)
      if (read === undefined) return undefined
      cases.push(read)
    }
    if (cases.some((c) => c.kind === 'named' && this.typeNamed(c.name)?.kind === 'struct')) {
      return this.refuse(
        'UNION_OF_STRUCTS',
        node,
        `"${name}" is a union that holds a struct; unions of structs are not supported in v1, use one struct with an enum field for the kind and optional fields for the rest`,
        subject,
      )
    }
    const kinds = cases.map((c) => c.kind)
    const bigints = kinds.filter((k) => k === 'int64' || k === 'uint64').length
    if (kinds.some((k) => !UNION_CASE_KINDS.has(k)) || new Set(kinds).size !== kinds.length || bigints > 1) {
      return this.refuse(
        'UNION_CASE',
        node,
        `"${name}" may only hold distinct primitive types that JavaScript can tell apart: string, number, boolean, one of Int64 or UInt64, ArrayBuffer`,
        subject,
      )
    }
    return { kind: 'union', name, cases, location }
  }

  typeNamed(name: string): NamedType | undefined {
    for (const entry of this.named.values()) if (entry.type?.name === name) return entry.type
    return undefined
  }

  enumType(declaration: ts.EnumDeclaration, name: string, location: SourceLocation, subject: Subject): NamedType | undefined {
    const isConst = declaration.modifiers?.some((m) => m.kind === ts.SyntaxKind.ConstKeyword) ?? false
    if (isConst) return this.refuse('ENUM_SHAPE', declaration.name, `"${name}" is a const enum; write a plain \`enum ${name} { ... }\``, subject)
    const strings: string[] = []
    const members: { name: string; value: number }[] = []
    let next = 0
    for (const member of declaration.members) {
      if (!ts.isIdentifier(member.name)) return this.refuse('ENUM_SHAPE', member.name, `the enum member ${member.name.getText()} must be a plain identifier`, subject)
      const initializer = member.initializer
      if (initializer !== undefined && ts.isStringLiteral(initializer)) {
        strings.push(initializer.text)
        continue
      }
      let value = next
      if (initializer !== undefined) {
        if (ts.isNumericLiteral(initializer)) value = Number(initializer.text)
        else if (ts.isPrefixUnaryExpression(initializer) && initializer.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(initializer.operand)) {
          value = -Number(initializer.operand.text)
        } else return this.refuse('ENUM_SHAPE', initializer, `the value of ${name}.${member.name.text} must be a number literal`, subject)
      }
      members.push({ name: member.name.text, value })
      next = value + 1
    }
    if (strings.length > 0) {
      const union = (strings.length > 0 ? strings : ['a', 'b']).map((s) => `'${s}'`).join(' | ')
      return this.refuse('ENUM_SHAPE', declaration.name, `"${name}" is a string enum; write a named union of strings instead: \`type ${name} = ${union}\``, subject)
    }
    if (members.length < 2) return this.refuse('ENUM_SHAPE', declaration.name, `the enum "${name}" needs at least two members`, subject)
    if (new Set(members.map((m) => m.value)).size !== members.length) {
      return this.refuse('ENUM_SHAPE', declaration.name, `the enum "${name}" gives two members the same value; give each its own`, subject)
    }
    return { kind: 'numericEnum', name, members, location }
  }
}

/** Every named type a contract reaches, in order of first use. */
function closure(members: readonly Member[], table: Map<string, NamedType>): NamedType[] {
  const out: NamedType[] = []
  const seen = new Set<string>()
  const visit = (type: TypeRef | { kind: 'void' }): void => {
    switch (type.kind) {
      case 'optional':
        return visit(type.type)
      case 'array':
        return visit(type.element)
      case 'record':
        return visit(type.value)
      case 'named': {
        if (seen.has(type.name)) return
        seen.add(type.name)
        const named = table.get(type.name)!
        out.push(named)
        if (named.kind === 'struct') named.fields.forEach((f) => visit(f.type))
        if (named.kind === 'union') named.cases.forEach(visit)
        return
      }
    }
  }
  for (const member of members) {
    if (member.kind === 'value') visit(member.type)
    else {
      member.parameters.forEach((p) => visit(p.type))
      if (member.kind !== 'voidCall') visit(member.result)
    }
  }
  return out
}

/**
 * Reads contract files. Every interface that extends the vocabulary's `Contract` in these files is a contract;
 * types are read only when a contract reaches them, from these files or from files they import.
 */
export function readContracts(files: readonly ContractSourceInput[]): ReadResult {
  const memory = new Map<string, string>()
  const display = new Map<string, string>()
  const roots: string[] = []
  for (const file of files) {
    const path = typeof file === 'string' ? file : file.path
    const absolute = resolve(path)
    memory.set(absolute, typeof file === 'string' ? readFileSync(absolute, 'utf8') : file.text)
    display.set(absolute, path)
    roots.push(absolute)
  }
  const program = ts.createProgram({ rootNames: roots, options: OPTIONS, host: createHost(memory) })
  const reader = new Reader(program, display)
  for (const root of roots) {
    const source = program.getSourceFile(root)
    if (source !== undefined) reader.readFile(source)
  }

  const verdict = validateModule(
    reader.contracts.map((c) => c.read),
    reader.types,
  )
  const diagnostics = [...reader.diagnostics, ...verdict.diagnostics]
  const order = new Map(roots.map((root, index) => [display.get(root)!, index]))
  const sort = () => diagnostics.sort((a, b) => (order.get(a.file) ?? roots.length) - (order.get(b.file) ?? roots.length) || a.line - b.line || a.column - b.column)
  sort()

  const table = new Map<string, NamedType>()
  for (const { type } of reader.types) if (!table.has(type.name)) table.set(type.name, type)
  const contracts: ContractModel[] = []
  for (const { model } of reader.contracts) {
    if (model === undefined || verdict.refusedContracts.has(model.name)) continue
    if (diagnostics.some((d) => d.contract === model.name)) continue
    const types = closure(model.members, table)
    if (types.some((t) => verdict.refusedTypes.has(t.name))) continue
    contracts.push({ ...model, types })
  }
  // The file-name backstop: refuse a contract nitrogen would fail on with a too-long file name.
  const tooLong = fileNameRefusals(contracts, [...table.values()])
  if (tooLong.length > 0) {
    diagnostics.push(...tooLong)
    sort()
    const refused = new Set(tooLong.map((d) => d.contract))
    contracts.splice(0, contracts.length, ...contracts.filter((c) => !refused.has(c.name)))
  }
  const types: NamedType[] = []
  const used = new Set(contracts.flatMap((c) => c.types.map((t) => t.name)))
  for (const [name, type] of table) if (used.has(name)) types.push(type)
  return { model: { contracts, types }, diagnostics }
}
