#!/usr/bin/env bash
# Installs the packed library in an empty project and generates a contract with each line of Nitro, as a user does.
#
#   npm pack && bash scripts/check-package.sh "$PWD"/gamitolab-contracts-*.tgz
set -euo pipefail
package="$1"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT

try() {
  local nitro="$1" generated="$2"
  mkdir -p "$root/$nitro/src" && cd "$root/$nitro"
  cat > package.json <<'JSON'
{ "name": "app", "version": "1.0.0", "private": true, "dependencies": { "react-native": "*" } }
JSON
  cat > src/shop.contract.ts <<'TS'
import type { Contract, Value } from '@gamitolab/contracts'
export type Session = { userId: string; signedIn: boolean }
export interface Shop extends Contract {
  translate(key: string): string
  session: Value<Session>
}
TS
  # Only what the command needs: React Native itself is not installed.
  npm pkg delete dependencies.react-native
  npm install --no-audit --no-fund --ignore-scripts --legacy-peer-deps "$package" "nitrogen@$nitro" "react-native-nitro-modules@$nitro" react@19 typescript@6 > /dev/null
  npm pkg set dependencies.react-native='*'
  npx --no-install contracts generate
  test -f "contracts/$generated"
  npx --no-install contracts generate --check
  node --input-type=module -e "
    const { readContracts } = await import('@gamitolab/contracts/generator')
    if (typeof readContracts !== 'function') throw new Error('the generator has no readContracts')"
  echo "import { consume } from '@gamitolab/contracts'; consume satisfies Function" > src/app.ts
  npx --no-install tsc --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler src/app.ts
  echo "ok with nitrogen $nitro"
}

try 0.37.2 swift/facade/Shop.swift
try 1.0.0-nightly.145.g8bde43445887 swift/facade/Shop.swift
