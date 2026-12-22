/**
 * Rule 9: names that a member, a parameter or a struct field may not take, one list per target.
 * The generator refuses them with a message; it never renames.
 *
 * Evidence: nitrogen accepted and the target compiler rejected `signed`, `unsigned` and
 * `delete` (C++), `val` (Kotlin), `func` (Swift) as members, and `default`, `in`, `class`, `object`, `fun`, `val`,
 * `is` as struct fields; nitrogen itself refused `equals`, `dispose` and `toString`; TypeScript refused `default` as
 * a parameter. Every other entry is taken from the language's published keyword list and was not compiled.
 */
export type KeywordTarget = 'C++' | 'Swift' | 'Kotlin' | 'TypeScript' | 'Nitro'

export const KEYWORDS: Readonly<Record<KeywordTarget, readonly string[]>> = {
  'C++': [
    'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor', 'bool', 'break', 'case', 'catch',
    'char', 'char8_t', 'char16_t', 'char32_t', 'class', 'compl', 'concept', 'const', 'consteval', 'constexpr',
    'constinit', 'const_cast', 'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete',
    'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for',
    'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq',
    'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public', 'register', 'reinterpret_cast',
    'requires', 'return', 'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct',
    'switch', 'template', 'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename',
    'union', 'unsigned', 'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq', 'NULL',
  ],
  Swift: [
    'associatedtype', 'borrowing', 'class', 'consuming', 'deinit', 'enum', 'extension', 'fileprivate', 'func',
    'import', 'init', 'inout', 'internal', 'let', 'nonisolated', 'open', 'operator', 'private', 'precedencegroup',
    'protocol', 'public', 'rethrows', 'static', 'struct', 'subscript', 'typealias', 'var', 'break', 'case',
    'catch', 'continue', 'default', 'defer', 'do', 'else', 'fallthrough', 'for', 'guard', 'if', 'in', 'repeat',
    'return', 'throw', 'switch', 'where', 'while', 'Any', 'as', 'await', 'false', 'is', 'nil', 'self', 'Self',
    'super', 'throws', 'true', 'try', '_',
  ],
  Kotlin: [
    'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is',
    'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val',
    'var', 'when', 'while',
  ],
  TypeScript: [
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
    'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null',
    'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with',
    'implements', 'interface', 'let', 'package', 'private', 'protected', 'public', 'static', 'yield', 'await',
    'arguments', 'eval',
  ],
  Nitro: [
    // Members of every hybrid object; a spec member with one of these names is refused by nitrogen or by tsc.
    'equals', 'dispose', 'toString',
    // What the C++ header Swift writes for Nitro's bridge calls its own variables, next to the names of the contract: on
    // iOS a parameter or a field with one of these does not compile.
    'result', 'returnValue', 'storage', 'storageObjectPtr',
  ],
}

/** The targets in which `name` is reserved, in a fixed order; empty when the name is free. */
export function reservedIn(name: string): KeywordTarget[] {
  return (Object.keys(KEYWORDS) as KeywordTarget[]).filter((target) => KEYWORDS[target].includes(name))
}
