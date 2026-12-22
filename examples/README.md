# Examples

One app per environment. All of them have the same contracts and run the same checks when they start; each prints one
line per check and then `DONE failed=0` (see [Contributing](../CONTRIBUTING.md#examples) to read them).

First, in the folder of the example: `npm run setup` (`bun run setup` for Nitro UI). It needs Bun, and Node 22.13 or later.

| Example | Then |
| --- | --- |
| [`nitro-ui`](nitro-ui) | `bun run ios`, `bun run android` |
| [`react-native`](react-native) | `npm run ios`, `npm run android` |
| [`react-native-brownfield`](react-native-brownfield) | iOS: `(cd ios && pod install)`, `npm run package:ios`, then open `host/ios/Host.xcodeproj`. Android: `npm run package:android`, then open `host/android`. |
| [`expo-brownfield`](expo-brownfield) | `npx expo prebuild`, then as above. |

In the last two, the native app in `host/` gets React Native as a binary, as a team that does not build React Native
would: an XCFramework in a Swift package, or an AAR in a Maven repository.
