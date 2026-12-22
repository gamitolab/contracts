import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dir, '..', '..')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__snapshots__') return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const sources = [...['src', 'test', 'website/src', 'website/samples', 'website/scripts'].flatMap((folder) => files(join(root, folder))), ...['package.json', 'tsconfig.json', 'README.md', 'CONTRIBUTING.md', 'CHANGELOG.md'].map((name) => join(root, name))]

// Built from parts so that this file does not match itself.
const oldNames = [['react', 'nitro'].join('-'), ['React', 'Nitro'].join(''), ['r', 'nb'].join('')]

test('no source, test or doc of the package uses an old name', () => {
  const hits = sources.flatMap((path) => {
    const text = readFileSync(path, 'utf8')
    return oldNames.filter((name) => text.includes(name)).map((name) => `${relative(root, path)}: ${name}`)
  })
  expect(hits).toEqual([])
})

test('the library depends on no framework: they are optional peers, and only the entry of one names it', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  expect(Object.keys(manifest.dependencies)).toEqual(['@ts-morph/common'])
  expect(Object.keys(manifest.peerDependencies)).toEqual(['react', 'react-native', 'react-native-nitro-modules', 'nitro-core', 'nitrogen'])
  expect(Object.keys(manifest.peerDependenciesMeta)).toEqual(['react-native', 'react-native-nitro-modules', 'nitro-core', 'nitrogen'])
  const importers = files(join(root, 'src')).filter((path) => /^import .*'(react-native|nitro-core|nitro-ui)[^']*'/m.test(readFileSync(path, 'utf8')))
  expect(importers.map((path) => relative(root, path))).toEqual(['src/react-native.ts'])
})

test('nothing names the library this one started from', () => {
  const former = ['nitro-ui', 'brownfield'].join('-')
  expect(sources.filter((path) => readFileSync(path, 'utf8').includes(former)).map((path) => relative(root, path))).toEqual([])
})

test('the root entry is the vocabulary types and the React runtime, never the compiler', async () => {
  const entry = await import('../../src/index')
  expect(Object.keys(entry).sort()).toEqual(['ContractError', 'ContractSurface', 'consume', 'provide', 'providedValue', 'useContract', 'useProvide', 'useValue'])
  const text = readFileSync(join(root, 'src', 'index.ts'), 'utf8')
  expect(text).not.toMatch(/from '\.\/generator/)
  expect(text).toContain("export type { Contract, Int64, UInt64, Value } from './contract'")
})

test('the vocabulary file holds types only, so a contract file pulls in no runtime code', async () => {
  expect(Object.keys(await import('../../src/contract'))).toEqual([])
})

test('the generator front half is the ./generator entry', async () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  expect(manifest.exports['./generator']).toEqual({ types: './dist/generator/index.d.ts', default: './dist/generator/index.js' })
  const entry = await import('../../src/generator/index')
  expect(Object.keys(entry)).toEqual(
    expect.arrayContaining(['CANONICAL_FORM', 'DIAGNOSTICS', 'canonicalForm', 'formatDiagnostic', 'hashContract', 'readContracts', 'VOCABULARY_MODULE', 'KEYWORDS']),
  )
})
