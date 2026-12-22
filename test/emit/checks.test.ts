import { describe, expect, test } from 'bun:test'
import { hashContract } from '../../src/generator/canonical'
import { SWIFT } from '../../src/generator/emit/names'
import { emitSet, readSet, SETS, type SetName } from './helpers'

/**
 * The leak pattern for app-facing files, with the names of nitro-core (Swift module `NitroModules`,
 * Kotlin package `com.margelo.nitro.core`, Nitro UI modules `NitroUI…`) and the nitro-core types an adapter
 * handles (`ArrayBuffer`, `Callback`, nitrogen's `Variant_…`).
 */
const LEAK = /margelo|NitroModules|NitroUI|Nitro[A-Z][a-zA-Z]*Core|HybridObject|AnyMap|Promise<|ArrayBuffer|Callback|Variant_|com\.margelo/

test('the leak pattern catches the Nitro core module and any NitroUI name, not the facade module', () => {
  expect(LEAK.test('NitroUICore')).toBe(true)
  expect(LEAK.test('NitroUIRuntime')).toBe(true)
  expect(LEAK.test(`import ${SWIFT.runtimeModule}`)).toBe(false)
})

const sets = Object.keys(SETS) as SetName[]

describe('the app-facing Swift and Kotlin files name no Nitro or C++ type', () => {
  for (const set of sets) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-facade' || f.role === 'kotlin-facade')) {
      test(`${set}: ${f.path.split('/').slice(-1)[0]}`, () => {
        const hits = f.contents.split('\n').filter((line) => LEAK.test(line))
        expect(hits).toEqual([])
      })
    }
  }
  test('the adapters do use them (the pattern is not blind)', () => {
    const core = emitSet('samples').filter((f) => f.role === 'swift-core' || f.role === 'kotlin-core')
    expect(core.every((f) => LEAK.test(f.contents))).toBe(true)
  })
})

describe('the TS half, the Swift half and the Kotlin half carry the hash of hashContract', () => {
  for (const set of sets) {
    const files = emitSet(set)
    for (const contract of readSet(set).contracts) {
      test(`${set}: ${contract.name}`, () => {
        const hash = hashContract(contract)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        const js = files.filter((f) => f.role === 'js').map((f) => f.contents.match(new RegExp(`export const ${contract.name}: [\\s\\S]*?> = \\{\\n  name: '${contract.name}',\\n  hash: '([0-9a-f]+)'`))?.[1]).find(Boolean)
        const swift = files.find((f) => f.role === 'swift-facade' && f.path.endsWith(`/${contract.name}.swift`))!.contents.match(/public static let hash = "([0-9a-f]+)"/)?.[1]
        const kotlin = files.find((f) => f.role === 'kotlin-facade' && f.path.endsWith(`/${contract.name}.kt`))!.contents.match(/override val hash: String = "([0-9a-f]+)"/)?.[1]
        expect([js, swift, kotlin]).toEqual([hash, hash, hash])
      })
    }
  }
})

test('the manifest lists every other file with its hash, and every contract with its hash', () => {
  const files = emitSet('samples')
  const manifest = JSON.parse(files.find((f) => f.role === 'manifest')!.contents)
  expect(manifest.files.length).toBe(files.length - 1)
  expect(manifest.contracts.map((c: { name: string }) => c.name)).toEqual(['BackHandler', 'Loyalty', 'Orders', 'Shop'])
  for (const c of readSet('samples').contracts) {
    expect(manifest.contracts.find((x: { name: string }) => x.name === c.name).hash).toBe(hashContract(c))
  }
})

test('a Swift value listener forwards an update to undefined when the conversion can throw', () => {
  const adapter = emitSet('wide').find((f) => f.role === 'swift-core' && f.path.endsWith('/HybridWide.swift'))!.contents
  const start = adapter.indexOf('func addOnAttachmentChangedListener')
  const listener = adapter.slice(start, adapter.indexOf('\n  }\n', start))
  // `try?` on an optional result flattens nil into "conversion failed", so the update would be dropped.
  expect(listener).not.toContain('try?')
  expect(listener).toContain('listener.callAndForget(wire)')
})

describe('a JS consumer value listener is registered as a JS listener', () => {
  // The core drops JS listeners from its relays when the runtime will be destroyed; a listener registered through
  // the public `addListener` would stay and call a callback of a dead runtime.
  const core = (role: string, suffix: string) => emitSet('samples').find((f) => f.role === role && f.path.endsWith(suffix))!.contents

  test('Swift: addOn<X>ChangedListener registers through ContractCore, never the public addListener', () => {
    const adapter = core('swift-core', '/HybridShop.swift')
    expect(adapter).toContain('ContractCore.listenFromJS(consumer.session) { value in')
    expect(adapter).not.toContain('.addListener {')
  })

  test('Kotlin: addOn<X>ChangedListener calls addJavaScriptListener, never the public addListener', () => {
    const adapter = core('kotlin-core', '/HybridShop.kt')
    expect(adapter).toContain('ContractCore.listenFromJS(consumer.session) { value ->')
    expect(adapter).not.toContain('.addListener {')
  })
})

describe('the generated token says whether the binary knows its contract', () => {
  const token = emitSet('samples').find((f) => f.role === 'js' && f.path.endsWith('/shop.contract.generated.ts'))!.contents

  test('known() checks both statics of the registry, and a registry that cannot be loaded counts as unknown', () => {
    expect(token).toContain(
      "  known: () => {\n    try {\n      return typeof $registry().consumeShop === 'function' && typeof $registry().provideShop === 'function'\n    } catch {\n      return false\n    }\n  },\n",
    )
  })
})

describe('the wire shape leaves contract hashes alone and shows in the manifest', () => {
  const before: Record<string, string> = {
    Shop: '88b22eb763881ecffb3a0caf6df131ed6a74a2b69d1e740580a5cdf6c3547a35',
    Orders: '7d3f46596370d112a63115fc417b91136f0a498005e7b99cfdf437da217a033a',
    Loyalty: '58ffb37ef9cc22527d0010e3090d8ef347ac9a898bbd178a3528d5a13fa33575',
    BackHandler: '9d2bbf569728b263a3e7d307df7570ab7d2b786e7ec0dbd0e936fc4c4eab938a',
    Wide: '4a0c07e05d6b5d83b29d3cadcbdd75b4708c9bab598d451de17cade5c8971732',
    Extra: '75a9db3650e72e5fd18cc264b357a1aa5c7eacf69e7ac420a4fea74fe12fefd6',
    Lengthy: '9b21e9864d3718d9b5535136d65645142dc0cc8aca974eeac0127f2d4e2a8b7b',
  }

  test('the hashes are pinned: a contract keeps its hash whatever the wire shape', () => {
    for (const set of ['samples', 'wide', 'long'] as const) {
      for (const c of readSet(set).contracts) expect({ contract: c.name, hash: hashContract(c) }).toEqual({ contract: c.name, hash: before[c.name]! })
    }
  })

  test('the manifest shows the emitter version', () => {
    const manifest = emitSet('long').find((f) => f.role === 'manifest')!
    expect(JSON.parse(manifest.contents).version).toEqual({ canonicalForm: 1, emitter: 1 })
  })
})

test('a Swift adapter never assumes the main thread itself: every entry goes through ContractCore', () => {
  for (const set of Object.keys(SETS) as SetName[]) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-core')) expect(f.contents).not.toContain('assumeIsolated')
  }
})

describe('a host void call to a React provider is sent through ContractCore', () => {
  const adapter = (role: string, name: string) => emitSet('samples').find((f) => f.role === role && f.path.endsWith(name))!.contents
  const member = (text: string, start: string) => text.slice(text.indexOf(start), text.indexOf('},', text.indexOf(start)))

  test('Swift: sendToJS decides whether JavaScript runs here or on its own thread', () => {
    const body = member(adapter('swift-core', '/HybridShop.swift'), 'trackEvent: { event in')
    expect(body).toContain('try ContractCore.sendToJS(js, AppContracts.Shop.self, member: "trackEvent") { try provider.trackEvent.callSync(toWireAnalyticsEvent(event)) }')
    expect(body).not.toContain('callAndForget')
  })

  test('Kotlin: sendToJS decides whether JavaScript runs here or on its own thread', () => {
    const body = member(adapter('kotlin-core', '/HybridShop.kt'), 'trackEvent = { event ->')
    expect(body).toContain('ContractCore.sendToJS(js, appcontracts.Shop, "trackEvent") { provider.trackEvent.callSync(toWireAnalyticsEvent(event)) }')
    expect(body).not.toContain('callAndForget')
  })

  test('a value subscription is still removed without waiting (callAndForget), as before', () => {
    expect(adapter('swift-core', '/HybridShop.swift')).toContain('return { subscription.remove.callAndForget() }')
    expect(adapter('kotlin-core', '/HybridShop.kt')).toContain('val remove: () -> Unit = { subscription.remove.callAndForget() }')
  })
})

describe('every generated Swift enum is frozen', () => {
  // In a binary built with library evolution, a non-frozen public enum can gain cases, so a Swift 6 app could not
  // switch over it exhaustively. A contract change makes a new binary anyway, so the generated enums are frozen.
  for (const set of sets) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-facade')) {
      test(`${set}: ${f.path.split('/').slice(-1)[0]}`, () => {
        const lines = f.contents.split('\n')
        // The contract's own token is a caseless enum used as a name (`Shop.self`): nothing switches over it.
        const token = `: ${SWIFT.contractProtocol} {`
        const unfrozen = lines.filter((line) => /^\s*public enum /.test(line) && !line.trimEnd().endsWith(token))
        expect(unfrozen).toEqual([])
      })
    }
  }
})

describe('an argument of JavaScript is converted on its thread', () => {
  // Only the JavaScript thread may read a buffer of JavaScript: on another one Nitro 0.37 throws, and Nitro 1.0 reads
  // memory the engine may be moving. What is in the closure of `fromJS` and `sendFromJS` runs on main.
  for (const line of ['1.0', '0.37'] as const) {
    test(`Kotlin, Nitro ${line}: nothing is converted inside a call to main`, () => {
      const adapter = emitSet('wide', undefined, undefined, line).find((f) => f.role === 'kotlin-core' && f.path.endsWith('/HybridWide.kt'))!.contents
      const calls = adapter.split('\n').filter((l) => /ContractCore\.(fromJS|sendFromJS)\(/.test(l))
      expect(calls.length).toBeGreaterThan(0)
      expect(calls.filter((l) => /\{ consumer\..*(toFacade|toByteArray)/.test(l))).toEqual([])
    })
  }
})
