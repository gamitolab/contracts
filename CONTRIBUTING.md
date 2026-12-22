# Contributing

## Layout

| Folder | |
| --- | --- |
| `src/` | The React side (`runtime/`), the generator (`generator/`) and the `contracts` command (`cli/`). |
| `ios/Sources/`, `android/src/main/` | The Swift and Kotlin runtimes. They know neither Nitro nor any framework. |
| `ios/ReactNative/`, `android/react-native/`, `react-native/` | The React Native module that follows root views and reloads. |
| `examples/` | One app per environment, all with the same checks. |
| `test/` | JavaScript tests, and the golden files of the generator. |
| `website/` | The documentation. |

A call crosses three layers: the generated code for the app (`swift/facade`, `kotlin/facade`), the runtime, and the
generated adapters that join it to Nitro (`swift/core`, `kotlin/core`). Only the adapters know Nitro. What differs
between its two lines is in `src/generator/emit/nitro1.ts` and `nitro037.ts`.

## Tests

```sh
bun install
bun run typecheck
bun run test          # JavaScript: the React side, the generator, and nitrogen on what it generates
bun run test:swift    # the Swift runtime, on macOS
bun run test:kotlin   # the Kotlin runtime, on the JVM (JDK 17 or later)
```

The Swift and Kotlin suites cover the same behaviour, with JavaScript on the main thread and on a thread of its own.
In a test name, `ruleN` is the rule that picks who answers: 1, the surface that was named; 2, the visible surface that
became active last; 3, a provider outside any surface; 4, nobody.

The golden files are what the generator writes for `test/generator/samples`. After a change that is meant to alter
them, run `UPDATE_GOLDEN=1 bun test test/emit` and read the diff.

## Examples

Each example is an app of its own. `npm run setup` in its folder (`bun run setup` for Nitro UI) builds the library,
installs it as a user would, and generates the contracts. Then build it with its framework's tool.

The app runs its checks when it starts and prints one line for each, then `DONE failed=0`:

```sh
xcrun simctl spawn booted log stream --predicate 'eventMessage CONTAINS "[contracts]"'
adb logcat | grep '\[contracts\]'
```

`checks.ts`, `Checks.swift` and `Checks.kt` are the same file in every example, and a test keeps them so. A change of
the runtime is done when all of them pass, in a Release build and in a Debug one with the framework's server: a reload
does not end JavaScript in the same way in the two.

## Documentation

The site is in `website/`, made with Astro and Starlight:

```sh
cd website && bun install
bun run dev             # http://localhost:4321
bun run build           # no warnings
bun run check:links     # after a build: every internal link has a target
bun run check:samples   # the code of the pages compiles, in TypeScript, Swift and Kotlin
```

A change of behaviour changes the page that tells it, in the same pull request. `check:samples` compiles every block of
the pages and of the README against the library and against the contracts that the pages show, so write real code. What
belongs to the reader's app goes in `samples/prelude.*`; `nocheck` after the language is for a block that needs a
framework which is not here, and those come from the examples.

The boards of *Learn* are in `src/components/boards/`: `kit/Board.astro` is the player, and `kit/Sequence.astro` draws
what passes between two sides from a list of steps.

## Releases

1. In a pull request, set the version in `package.json` and give the changes their heading in `CHANGELOG.md`: `## 0.2.0 - 2027-01-15`.
2. After the merge, publish a GitHub release with the tag `v0.2.0` on `main`. Mark it as a prerelease for a version such
   as `0.2.0-beta.1`, which goes to the npm tag `next`.

The [Release](.github/workflows/release.yml) workflow runs the tests, installs the packed library in an empty project,
and publishes that same file to npm. It uses Trusted Publishing, so there is no token to keep. Run it by hand to try
everything but the last step.

## Commits

[Conventional Commits](https://www.conventionalcommits.org), one change each, with its tests and its docs.
