/** What an app's tools read from the package itself. The suite builds `dist/` first. */
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const PKG = join(import.meta.dir, '..')

function output(command: string, ...args: string[]): string {
  const { stdout, stderr, status } = spawnSync(command, args, { cwd: PKG, encoding: 'utf8' })
  expect([status, stderr]).toEqual([0, ''])
  return stdout
}

test('autolinking finds the Android half: Expo and React Native’s CLI both read this file, as CommonJS', () => {
  const config = JSON.parse(output('node', '-e', "console.log(JSON.stringify(require('./react-native.config.js')))"))
  expect(config.dependency.platforms.android.sourceDir).toBe('./android/react-native')
})

test('Node imports both entries of the package as ES modules', () => {
  const code = "import { ContractError } from '@gamitolab/contracts'; import { CONTRACT_RULES } from '@gamitolab/contracts/generator'; console.log(ContractError.name, CONTRACT_RULES.length)"
  expect(output('node', '--input-type=module', '-e', code)).toBe('ContractError 11\n')
})

test('npm packs what the builds of every framework need, and none of the tests', () => {
  const [{ files }] = JSON.parse(output('npm', 'pack', '--dry-run', '--json', '--ignore-scripts')) as [{ files: { path: string }[] }]
  const paths = files.map((file) => file.path)
  expect(paths).toContain('NitroContracts.podspec') // CocoaPods
  expect(paths).toContain('Package.swift') // Swift Package Manager
  expect(paths).toContain('android/react-native/build.gradle') // React Native
  expect(paths).toContain('android/nitro-ui.gradle') // Nitro UI
  expect(paths).toContain('dist/package.json')
  expect(paths.filter((path) => /test|\.build|\/build\/|examples/i.test(path))).toEqual([])
})
