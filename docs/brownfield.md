# Brownfield

A native app that gets React Native as a binary uses the same contracts as one that builds it: it imports
`AppContracts` (Swift) or `appcontracts` (Kotlin), provides its contracts, and calls React's. It needs no JavaScript, no
CocoaPods and no Node.

The React Native project keeps the contracts. It generates their code before it builds the binary:

```sh
npx contracts generate
```

## iOS

A brownfield tool links the code of every pod into the one framework it ships, contracts included, but not the Swift
interface your app compiles against. `contracts frameworks` writes that interface, as a Swift package:

```sh
# React Native Brownfield (Callstack)
npx brownfield package:ios --add-spm-package
npx contracts frameworks

# Expo Brownfield
npx expo-brownfield build:ios --release --package MyApp
npx contracts frameworks
```

Then add two local Swift packages to the native app: the tool's own, and `build/contracts`, whose product is
`AppContracts`. Ship and version the two together: they come from the same build. The frameworks in `build/contracts`
have no code of their own, so they add nothing to the size of the app.

`contracts frameworks` finds the build of both tools by itself. For another one, give the folder of its Xcode build
products with `--products`, and the configuration with `--configuration` when it is not `Release`.

## Android

There is nothing to add. The library the tools publish (`npx brownfield publish:android`,
`npx expo-brownfield build:android --release`) already has the contracts in it.

## In the native app

```swift
// Start React Native as its tool says, then:
Contracts.provide(Shop.self, AppShop())
```

- **React starts later than the app.** A call to React before it provides the contract fails at once with `no-provider`.
  Let React tell the app: give a contract of the app a `ready(): void` member and call it from an effect.
- **Screens.** The library follows each React Native root view. With several on screen or in a stack, the one the user
  sees answers. To reach one in particular, use `view.contractSurfaceId` as the `surface`.
- **Reload.** What the app provides survives a new JavaScript runtime. Calls that waited for the old one fail with
  `runtime-gone`; those without an answer that it had not run yet are dropped.
- **Updates over the air.** Every contract has a hash in the binary and in the JavaScript. When an update changes a
  contract the binary does not know, only the calls of that contract fail, with `contract-mismatch`.

## Examples

[`examples/react-native-brownfield`](../examples/react-native-brownfield) and
[`examples/expo-brownfield`](../examples/expo-brownfield) are the React Native projects. The native apps that use what
they build are in their `host/ios` and `host/android` folders.
