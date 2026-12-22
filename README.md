# @gamitolab/contracts

Typed two-way contracts between native code and React. Write a TypeScript interface once; Swift, Kotlin and JavaScript
call each other through it, with no strings, no JSON and no event names.

```ts
// src/shop.contract.ts
import type { Contract, Value } from '@gamitolab/contracts'

export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string        // answers in the same call
  getAccessToken(): Promise<string>     // answers later
  trackEvent(name: string): void        // no answer
  session: Value<Session>               // changes over time
}

export interface Orders extends Contract {
  showOrder(id: string): boolean
  cartCount: Value<number>
}
```

Either side can provide a contract, and either side can call it:

```swift
import AppContracts

Contracts.provide(Shop.self, AppShop())                                // the app answers React
let shown = try Contracts.consume(Orders.self).showOrder(id: "A-42")   // the app asks React
```

```kotlin
import appcontracts.Orders
import appcontracts.Shop
import com.gamitolab.contracts.Contracts

Contracts.provide(Shop, AppShop())
val shown = Contracts.consume(Orders).showOrder("A-42")
```

```tsx
import { useContract, useProvide, useValue } from '@gamitolab/contracts'
import { Orders, Shop } from 'app-contracts'

const shop = useContract(Shop)
const session = useValue(shop.session)             // renders again when it changes
useProvide(Orders, { showOrder: (id) => openOrder(id), cartCount: items.length })
```

> **Status: 0.1, not published yet.**

## Where it works

Built on [Nitro](https://nitro.margelo.com). The library needs no brownfield framework and prefers none.

| Environment | Tried with | Nitro |
| --- | --- | --- |
| Nitro UI | Nitro UI 0.7.0 | 1.0 |
| React Native, with Swift Package Manager | React Native 0.89.1 | 1.0 |
| React Native, with CocoaPods | React Native 0.87.1 | 0.37 |
| Expo Brownfield | `expo-brownfield` 58.0.20, Expo 58, React Native 0.88.2 | 0.37 |
| React Native Brownfield (Callstack) | `@callstack/react-native-brownfield` 6.2.0, React Native 0.87.1 | 0.37 |

Every row passed the same checks, in both directions, in a Release build on an iOS simulator and on an Android emulator
with R8. They are the apps in [`examples/`](examples). In the last two rows the checks run in a native app that knows React
Native only as a binary, an XCFramework or an AAR; the third row is the React Native app of the last one, on its own.

The four apps passed them in development too: a Debug build with Fast Refresh, and a contract that changes meanwhile.

The app's own Nitro decides the third column. What your code imports and calls is the same on both.

It needs iOS 16 with Nitro 1.0 and iOS 15.1 with Nitro 0.37, and Android 7 (API 24). A new React Native app targets iOS
15.1: raise it for Nitro 1.0.

## Install

**1. Add the packages.** Nitro 1.0 is still a prerelease, so give its version; the table above was run with these.

```sh
# React Native with Swift Package Manager
npm install @gamitolab/contracts react-native-nitro-modules@1.0.0-nightly.145.g8bde43445887
npm install --save-dev nitrogen@1.0.0-nightly.145.g8bde43445887

# React Native with CocoaPods, Expo Brownfield, React Native Brownfield
npm install @gamitolab/contracts react-native-nitro-modules@0.37.2
npm install --save-dev nitrogen@0.37.2

# Nitro UI brings its own Nitro
bun add @gamitolab/contracts
```

**2. Write a contract** in a file that ends in `.contract.ts`, anywhere in `src/`.

**3. Generate the code**, now and after every change of a contract:

```sh
npx contracts generate
```

It checks the contracts, writes a module with their TypeScript, Swift and Kotlin in `contracts/`, and runs nitrogen on
it. The first time, it prints how to add that module to the app:

| | |
| --- | --- |
| React Native, Nitro 1.0 | `npm install ./contracts` |
| React Native, Nitro 0.37 | `npm install ./contracts ./contracts/swift/facade` |
| Nitro UI | `"workspaces": ["contracts"]` and `"app-contracts": "workspace:*"` in `package.json` |

**4. Build the app** as always (`react-native spm`, `pod install`, `nitro-ui prepare`). Autolinking finds the module.
With CocoaPods, run `pod install` again after you add or remove a contract: it keeps a list of the files.

Fast Refresh works: native code gets the new provider at once. A contract that changed fails with `contract-mismatch`
until you build the app again, and the others keep working.

If your native app gets React Native as a binary, read [Brownfield](docs/brownfield.md).

`contracts generate --check` writes nothing and fails when the generated code is out of date: run it in CI.

## Use it from native code

Implement `<Contract>Provider` and hand it over once; it outlives a reload of JavaScript.

```swift
final class AppShop: ShopProvider {
  let session = ProvidedValue(Session(userId: "u-1", signedIn: false))
  func translate(key: String) -> String { NSLocalizedString(key, comment: "") }
  func getAccessToken() async throws -> String { try await auth.token() }
  func trackEvent(name: String) { analytics.log(name) }
}

let shop = AppShop()
let provision = Contracts.provide(Shop.self, shop)
shop.session.set(Session(userId: "u-1", signedIn: true))   // React renders again
provision.withdraw()
```

A consumer never keeps a provider. Each call goes to whoever provides the contract at that moment.

```swift
let orders = Contracts.consume(Orders.self)
let shown = try orders.showOrder(id: "A-42")
let subscription = orders.cartCount.addListener { badge.count = Int($0) }   // follows whoever provides it
```

Kotlin is the same: `Promise` members are `suspend` functions, and failures are a `ContractException`. Cancelling the
task or the coroutine that waits for React ends the wait, so `withTimeout` works.

## Use it from React

- `useContract(C)`, or `consume(C)` outside a component, gives one stable reference per contract.
- `useValue(ref)` renders again when the value changes; it is `undefined` until somebody provides it. A screen the user
  does not see does not render: it catches up, once, when it is shown again.
- `useProvide(C, implementation, { enabled })` provides `C` while the component is mounted. Native always calls the
  latest `implementation`.
- `provide(C, implementation)` provides `C` outside components, until `withdraw()`. A `Value` is a constant or a
  `providedValue(initial)`, whose `set` reaches native.

## When a call fails

A failure is a typed error with the contract, the member and a reason: `ContractError` in Swift and JavaScript,
`ContractException` in Kotlin. A `Promise` member rejects; the others throw.

| Reason | |
| --- | --- |
| `no-provider` | Nobody provides the contract now. |
| `not-provided-here` | The surface you named does not provide it. |
| `provider-failed` | The provider threw or rejected; its message comes along. Or React dropped a promise that nothing can settle. |
| `runtime-gone` | JavaScript reloaded, or ended, before the answer came. |
| `timed-out` | The other thread did not answer in time. |
| `contract-mismatch` | The JavaScript and the binary were built from different versions of the contract. |
| `wrong-thread` | A sync call off the main thread, from native code. |
| `unknown-contract` | The binary does not have the contract. |

## Who answers

1. The surface you name: `Contracts.consume(Orders.self, surface: "cart")`.
2. Of the surfaces the user sees, the one that became active last.
3. A provider outside any surface: the native app's, or a module-level `provide`.
4. Nobody: `no-provider`.

A surface is one place where React renders. On React Native each root view is one and the library follows it by itself;
`view.contractSurfaceId` is its name. Anything else reports its surfaces with `ContractIntegration` in native code and
`<ContractSurface id>` in React. With neither, there is one surface that is always active.

## Threads

Native providers and consumers live on the main thread. What a call costs depends on where JavaScript runs:

| Call | JavaScript on the main thread (Nitro UI) | JavaScript on its own thread (React Native) |
| --- | --- | --- |
| React → native, with an answer | direct | JavaScript waits for the main thread, 10 seconds at most until it starts |
| React → native, `void` | direct; a failure throws | sent in order; a failure is logged |
| React reads a native value | direct | read from a copy, without waiting after the first time |
| native → React, with an answer | direct | the main thread waits, 2 seconds at most |
| native → React, `void` | direct; a failure throws | sent in order; a failure is logged |
| `Promise`, both ways | never blocks | never blocks |

A wait that ends without an answer is a `timed-out` failure. While one thread waits for the other, it serves the calls
the other makes: nested calls work, and two calls that start at the same time do not block each other. Sync and `void`
calls arrive in the order they were made, and an answer comes after what its provider sent before it; a `Promise` call
starts on its own. On React Native, prefer `Promise` or `void` for what native code asks React.

## Limits

- iOS, React Native: a screen counts as covered when it leaves its window, as navigation and tab controllers do. A view
  hidden with `isHidden` still counts as visible; call `ContractIntegration.setSurface(_:isActive:)` yourself.
- iOS, Nitro 0.37: if React answers a sync call with a value of the wrong type, which TypeScript would not let through,
  the app ends. Nitro cannot pass that error on.
- Android, React Native 0.89 with Nitro 1.0: Nitro's own module needs some compiler flags
  ([margelo/nitro#2104](https://github.com/margelo/nitro/issues/2104)). Copy them from
  [`examples/react-native/android/build.gradle`](examples/react-native/android/build.gradle).

## More

- [The contract language](docs/contract-language.md): supported types, what is refused and why, and what changes a hash.
- [Brownfield](docs/brownfield.md): Expo Brownfield, React Native Brownfield, and any native app that gets a binary.
- [Contributing](CONTRIBUTING.md) and [changes](CHANGELOG.md).

## License

MIT. An independent library: not made, sponsored or endorsed by Margelo, Meta, Expo or Callstack.
