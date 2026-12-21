# @gamitolab/contracts

Typed two-way contracts between native code and React. Write a TypeScript interface once; Swift, Kotlin and JavaScript
call each other through it, with no strings, no JSON and no event names.

```ts
// shop.contract.ts
import type { Contract, Value } from '@gamitolab/contracts'

export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string        // answers in the same call
  getAccessToken(): Promise<string>     // answers later
  trackEvent(name: string): void        // no answer
  session: Value<Session>               // changes over time
}
```

Either side can provide a contract, and either side can call it:

```swift
Contracts.provide(Shop.self, AppShop())                 // the app answers React
let shown = try Contracts.consume(Orders.self).showOrder(id: "A-42")   // the app asks React
```

```kotlin
Contracts.provide(Shop, AppShop())
val shown = Contracts.consume(Orders).showOrder("A-42")
```

```tsx
const shop = useContract(Shop)
const session = useValue(shop.session)
useProvide(Orders, { showOrder: (id) => openOrder(id) })
```

> **Status: in development, not published.** See [Where it works](#where-it-works) for what has run on a device.

## Where it works

The library needs no host framework. It is built on [Nitro](https://nitro.margelo.com) and picks its behaviour from the
thread JavaScript calls from.

| Environment | Nitro | State |
| --- | --- | --- |
| React Native 0.89, Swift Package Manager | 1.0 | in development |
| Nitro UI 0.7 | 1.0 | in development |
| React Native Brownfield (Callstack) | 0.37 | planned |
| Expo Brownfield | 0.37 | planned |

## Using it from React

- `useContract(C)` and `consume(C)` return one reference per contract. Each call goes to whoever provides `C` at that
  moment. A `Promise` member rejects when nobody does; the others throw `ContractError`.
- `useValue(ref)` re-renders when the value changes. While its surface is covered it does not, and it renders once with
  the latest value when the surface is shown again.
- `useProvide(C, implementation, { enabled })` provides `C` while the component is mounted. Native always calls the
  latest `implementation`.
- `provide(C, implementation)` provides `C` outside components, until `withdraw()`. A value is a constant or a
  `providedValue(initial)`, whose `set` reaches native.
- `ContractError` has `reason` (`'no-provider'`, `'not-provided-here'`, `'contract-mismatch'`, `'runtime-gone'`,
  `'wrong-thread'`, `'timed-out'`, `'provider-failed'` or `'unknown-contract'`), `contract` and `member`.

## Who answers

1. The surface you name: `Contracts.consume(Orders.self, surface: "cart")`.
2. Of the surfaces the user sees, the one that became active last.
3. A provider outside any surface: the host's, or a module-level `provide`.
4. Nobody: `no-provider`.

A surface is one place where React renders. On React Native each root view is one, and the library follows it by itself.
Anything else reports its surfaces through `ContractIntegration` on the native side and `<ContractSurface id>` in React.
With neither, there is one surface that is always active.

## Threads

Host providers always run on the main thread. What a call costs depends on where JavaScript runs:

| Call | JavaScript on the main thread (Nitro UI) | JavaScript on its own thread (React Native) |
| --- | --- | --- |
| React → host, with an answer | direct | JavaScript waits for the main thread |
| React → host, `void` | direct; a failure throws | sent in order; a failure is logged |
| React reads a host value | direct | read from a mirror, without waiting after the first time |
| host → React, with an answer | direct | the main thread waits, 2 seconds at most, then `timed-out` |
| host → React, `void` | direct; a failure throws | sent in order; a failure is logged |
| `Promise`, both ways | never blocks | never blocks |

While one thread waits for the other, it serves the calls the other makes, so nested calls work and two calls started
at the same time do not block each other. On React Native, prefer `Promise` or `void` for what the host asks React:
a sync call makes the main thread wait for JavaScript.

## Supported types

`string`, `number` (a double), `boolean`, `Int64`, `UInt64`, `ArrayBuffer`, `T[]`, `Record<string, T>`,
`T | undefined`, `name?: T`, and named types: structs, unions of string literals, numeric `enum`s and unions of distinct
primitives. Everything else is refused with a diagnostic that names the file, the line and what to write instead.

## Contract rules

The numbered rules that refuse a contract. A number is stable once published. A diagnostic that applies one prints its number and this text. The list is `CONTRACT_RULES` in `src/generator/rules.ts` (exported from `@gamitolab/contracts/generator`), and `test/generator/rules.test.ts` fails when the two differ.

- Rule 1: A type name has one shape, differs from every other type name by more than case, and is not the name of a contract or of a vocabulary type; no contract, call or type is generic except the vocabulary's `Value<T>`
- Rule 2: A value `x` generates the names `getX` and `addOnXChangedListener`; no member of the contract may have one of them, and no two values may generate the same ones
- Rule 3: `null` is not a type of the contract language, alone or in a union
- Rule 4: No bare `bigint`, and no number literal type or union of number literals
- Rule 5: `Error` and the other built-in error classes are not value types
- Rule 6: A named union may not have a struct among its cases
- Rule 7: A union is a named type; the only union written inline is `T | undefined`
- Rule 8: No tuple types
- Rule 9: A member, a parameter or a struct field may not take a name that is reserved in C++, Swift, Kotlin, TypeScript or Nitro
- Rule 10: No function type, constructor type or `Function` as a type
- Rule 11: Contract names differ by more than case; no contract or type may take a name the generated code declares, a prefix nitrogen uses for its own types, or `J` followed by another declared name; no member may generate a struct name that another member or a contract also generates

The other diagnostics have no numbered rule: a shape nitrogen rejects, or one the contract language does not have.

## Canonical form

Each contract has one exact hash. The hash is the SHA-256 of the canonical form, UTF-8 encoded, written as 64 lower-case hexadecimal characters with no truncation.

The canonical form is built from the model, never from the source text. It has these lines, joined by `\n`:

1. `@gamitolab/contracts canonical form <version>`
2. `contract <ContractName>`
3. One line per member, in declaration order:
   - a call: `name(p1:T1,p2?:T2):R`. Parameter names are kept, and `?` marks a parameter written `p?: T`. `R` is the type, `void`, or `Promise<T>` (`Promise<void>` for a Promise with no value).
   - a value: `name:Value<T>`

Types are written as follows:

| Model | Written |
| --- | --- |
| primitives | `string`, `number`, `boolean`, `Int64`, `UInt64`, `ArrayBuffer` |
| optional | `T\|undefined` |
| array, record | `T[]`, `Record<string,T>` |
| struct | `Name=struct{f1:T1,f2?:T2\|undefined}`, with fields in declaration order |
| string union | `Name=enum("a"\|"b")`, with values in declaration order, JSON-quoted |
| numeric enum | `Name=enum{A=0,B=5}`, with members in declaration order |
| union of primitives | `Name=union(string\|number)`, with cases in declaration order |

Each named type is written out in full wherever it is used, so a change to a struct changes the hash of every contract that reaches it.

These edits change the hash:

- a parameter, result or value type
- sync call to Promise call
- an added, removed or renamed member
- members reordered
- a renamed parameter
- a parameter made optional, and `p?: T` against `p: T | undefined`
- a struct field added, renamed, retyped, reordered or made optional
- a struct or enum renamed
- an enum value added or reordered
- the contract renamed

These edits do not change the hash:

- comments, whitespace, line breaks and line endings
- separators (`;` or `,`) and parentheses
- quote style
- `readonly`
- `interface` against `type` for a struct
- where in the file, or in which file, a type is declared
- unused types
- the path of the contract file

All of this is pinned by `test/generator/hash.test.ts`.

**Why this form.** Member order, parameter names, field order and case order are all part of the generated Swift and Kotlin API: argument labels, memberwise initialisers, and positional variant cases. Two contracts that differ in any of them give a different binary API, so the hash tells them apart. Formatting does not reach the model, so it cannot reach the hash.


## License

MIT. An independent library: not made, sponsored or endorsed by Margelo, Meta, Expo or Callstack.
