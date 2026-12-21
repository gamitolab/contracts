# Unit tests of the fixed runtime

The fixed runtime needs neither Nitro nor the base, so both cores are tested on the development machine, with fake
ports in place of the base's signals and of JavaScript.

```sh
swift test                      # in ios/: the Swift core, on macOS
./gradlew --no-daemon test      # in android/: the Kotlin core, on the JVM (JDK 17 or later)
```

- Swift: `NitroContractsTests/`, built by `../Package.swift` (the pure package; the package root's
  `Package.swift` is the one an app builds). `Support.swift` holds the fakes and a hand-written contract.
- Kotlin: `../../android/src/test/kotlin`, built by `../../android/build.gradle.kts`. The tests use the contracts of
  the generator's golden files (`test/fixtures/golden/samples`), and the build also compiles the other golden sets
  against the runtime.

The two suites cover the same behaviour, and a Kotlin test keeps the name of its Swift counterpart where one exists
(`test_rule2_latestActivatedActiveSurfaceWins`). In a test name, `ruleN` is resolution rule N: 1, the provider of the
named id; 2, the provider of the scope that became active last; 3, a module-level provider; 4, nobody.

Both cores write a failure as the same text: a marker, a flat JSON object and a sentence. `ErrorTests.swift`
(`test_wire_producer_matchesJSShape`) and `WireTest.kt` pin the exact strings, which must also equal what the
JavaScript runtime writes (`src/runtime/names.ts`, `WIRE`).

The base-linked parts (`ios/Base`, `android/nitro/kotlin`) need UIKit or Android and are compiled by an app's build;
`bun scripts/compile-fixture.ts` (package root) does that build without a device.
