# @gamitolab/contracts

Typed two-way contracts between native code and React. Write a TypeScript interface once; Swift, Kotlin and React call
each other through it, with no event names, no JSON and no casts.

```ts
// src/shop.contract.ts
import type { Contract, Value } from '@gamitolab/contracts'

export type Order = { id: string; total: number }
export type Outcome = 'paid' | 'cancelled'
export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string                // answers at once
  openCheckout(order: Order): Promise<Outcome>  // answers later
  trackEvent(name: string): void                // no answer
  session: Value<Session>                       // changes over time
}

export interface Orders extends Contract {
  showOrder(id: string): boolean
  cartCount: Value<number>
}
```

Either side can answer a contract, and either side can call it:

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
const session = useValue(shop.session)                      // renders again when it changes
const outcome = await shop.openCheckout(order)              // React asks the app
useProvide(Orders, { showOrder, cartCount: items.length })  // React answers the app
```

> **Status: 0.1, not published yet.**

## Documentation

**[contracts.gamitolab.com](https://contracts.gamitolab.com)**, with its source in [`website/`](website).

- [What a contract is](https://contracts.gamitolab.com/start/introduction/), and when you do not need one.
- [Set up your project](https://contracts.gamitolab.com/setup/overview/): one guide for each environment.
- [Your first contract](https://contracts.gamitolab.com/start/first-contract/), in both directions.
- [Six animated boards](https://contracts.gamitolab.com/learn/generate/) that show how it works.
- Reference: [Swift](https://contracts.gamitolab.com/reference/swift/),
  [Kotlin](https://contracts.gamitolab.com/reference/kotlin/), [React](https://contracts.gamitolab.com/reference/react/),
  [the contract language](https://contracts.gamitolab.com/reference/contract-language/).

## What you get

- **Three compilers check it.** Rename a member, and Swift, Kotlin and TypeScript stop at the code that used it.
- **A call has an answer.** On the same line, or later with a `Promise`. There is no event to listen to.
- **A value that changes.** The app sets it and React renders, or the other way round.
- **The right screen answers.** With several React screens open, the one that the user sees.
- **A failure says why.** One typed error, with a reason that your code can act on.
- **Your native code stays on the main thread,** wherever JavaScript runs.

## Where it works

Built on [Nitro](https://nitro.margelo.com). The library needs no brownfield framework and prefers none.

| Environment | Tried with | Nitro |
| --- | --- | --- |
| Nitro UI | Nitro UI 0.7.0 | 1.0 |
| React Native, with Swift Package Manager | React Native 0.89.1 | 1.0 |
| React Native, with CocoaPods | React Native 0.87.1 | 0.37 |
| Expo Brownfield | `expo-brownfield` 58.0.20, Expo 58, React Native 0.88.2 | 0.37 |
| React Native Brownfield (Callstack) | `@callstack/react-native-brownfield` 6.2.0, React Native 0.87.1 | 0.37 |

Every row passes the same checks in both directions, on an iOS simulator and on an Android emulator, in Release and in
development. They are the apps in [`examples/`](examples). In the last two rows, the Release checks run in a native
app that knows React Native only as a binary.

iOS 16 with Nitro 1.0 and iOS 15.1 with Nitro 0.37, Android 7 (API 24), React 19.

## In short

```sh
npm install @gamitolab/contracts   # and Nitro: see the guide of your environment
npx contracts generate             # writes the Swift, the Kotlin and the TypeScript in contracts/
npm install ./contracts            # once: it is a module of your app. With Nitro 0.37, add ./contracts/swift/facade
```

Then build the app. `npx contracts generate` again after each change of a contract.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [changes](CHANGELOG.md). For a security problem, [SECURITY.md](SECURITY.md).

## License

MIT. An independent library: not made, sponsored or endorsed by Margelo, Meta, Expo or Callstack.
