# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow
[Semantic Versioning](https://semver.org).

## 0.1.0 - 2026-12-22

The first version.

- Contracts as TypeScript interfaces, with four kinds of member: an answer in the same call, a `Promise`, no answer,
  and a `Value` that changes. All of them work from native code to React and from React to native code.
- `contracts generate`: typed Swift, Kotlin and TypeScript in a module of the app, for Nitro 1.0 and Nitro 0.37.
- Types that Nitro 0.37 cannot build are refused when you generate, with what to write instead.
- `contracts frameworks`: the Swift interface a native app needs when it gets React Native as a binary.
- Nitro UI, React Native, Expo Brownfield and React Native Brownfield, on iOS and Android.
- The documentation, with a guide for each environment and six animated boards.
