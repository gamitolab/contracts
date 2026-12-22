import { afterEach, describe, expect, test } from 'bun:test'
import { createElement as h } from 'react'
import { ContractError, consume, useContract } from '../../src/index'
import { createTestRoot, settle } from './support/renderer'
import { Boundary, hostShop, setup, SHOP, type ShopShape } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

describe('consume', () => {
  test('useContract returns the same object across renders and components', () => {
    const { integration, shop } = setup()
    const seen: unknown[] = []
    function A() {
      seen.push(useContract(shop))
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h('view', null, h(A), h(A))))
    root.render(integration.inside('s1', h('view', null, h(A), h(A))))
    expect(seen.length).toBe(4)
    expect(new Set(seen).size).toBe(1)
    expect(consume(shop)).toBe(seen[0] as never)
  })

  test('the bundle hash is sent with the lookup', () => {
    const { native, shop } = setup()
    consume(shop)
    expect(native.log).toEqual(['consume Shop aaaa'])
  })

  test('a token with the same name but a new hash (a hot update) is looked up again', () => {
    const { native, shop } = setup()
    const first = consume(shop)
    const again = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } })
    expect(consume(again)).toBe(first)
    const other = native.token<ShopShape>({ ...SHOP, binaryHash: 'cccc', members: { ...SHOP.members } })
    expect(consume(other)).not.toBe(first)
  })

  test('useContract throws ContractError on hash mismatch, during render', () => {
    const { native, integration } = setup()
    const stale = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } }, 'ffff')
    const errors: unknown[] = []
    function A() {
      useContract(stale)
      return h('text', null, 'rendered')
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Boundary, { onError: (e) => errors.push(e) }, h(A))))
    expect(root.text()).toBe('failed')
    const e = errors[0] as ContractError
    expect(e).toBeInstanceOf(ContractError)
    expect(e.reason).toBe('contract-mismatch')
    expect(e.bundleHash).toBe('ffff')
    expect(e.binaryHash).toBe('aaaa')
  })

  test('useContract reports unknown-contract when the static is missing, and no call is made', () => {
    const { native } = setup()
    const unknown = native.token<ShopShape>({ ...SHOP, name: 'Ghost', missingStatic: true, members: { ...SHOP.members } })
    let error: unknown
    try {
      consume(unknown)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ContractError)
    expect((error as ContractError).reason).toBe('unknown-contract')
    expect((error as ContractError).contract).toBe('Ghost')
    expect(native.log).toEqual([])
  })

  test('the generated guard reports unknown-contract before any static is called', () => {
    const { native } = setup()
    const shop = native.token<ShopShape>({ ...SHOP, name: 'Unknown', members: { ...SHOP.members } })
    let calls = 0
    const guarded = { ...shop, known: () => false, consume: (hash: string) => (calls++, shop.consume(hash)) }
    let error: unknown
    try {
      consume(guarded)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ContractError)
    expect((error as ContractError).reason).toBe('unknown-contract')
    expect((error as ContractError).contract).toBe('Unknown')
    expect(calls).toBe(0)
    expect(native.log).toEqual([])
  })

  test('useContract does not fail when nobody provides yet; a later sync call throws no-provider', () => {
    const { native, shop } = setup()
    const s = consume(shop)
    expect(() => s.translate('k')).toThrow(ContractError)
    try {
      s.translate('k')
    } catch (e) {
      expect((e as ContractError).reason).toBe('no-provider')
      expect((e as ContractError).contract).toBe('Shop')
      expect((e as ContractError).member).toBe('translate')
    }
    native.provideHost('Shop', hostShop())
    expect(s.translate('k')).toBe('t:k')
  })

  test('the void member throws the typed error too', () => {
    const { shop } = setup()
    expect(() => consume(shop).trackEvent('x')).toThrow(ContractError)
  })

  test('Promise member with no provider rejects, never throws', async () => {
    const { shop } = setup()
    const s = consume(shop)
    let thrown = false
    let p: Promise<string> | undefined
    try {
      p = s.getAccessToken()
    } catch {
      thrown = true
    }
    expect(thrown).toBe(false)
    expect(p).toBeInstanceOf(Promise)
    const e = await p!.then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(e).toBeInstanceOf(ContractError)
    expect((e as ContractError).reason).toBe('no-provider')
  })

  test('a Promise member resolves with the host result, and a host rejection becomes ContractError', async () => {
    const { native, shop } = setup()
    native.provideHost('Shop', hostShop({ getAccessToken: () => Promise.reject(new Error('getAccessToken: offline')) }))
    const e = await consume(shop)
      .getAccessToken()
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect((e as ContractError).reason).toBe('provider-failed')
    expect((e as ContractError).raw).toBe('getAccessToken: offline')
    native.provideHost('Shop', hostShop())
    expect(await consume(shop).getAccessToken()).toBe('token')
  })

  test('a reference held across a provider change follows the new provider', () => {
    const { native, shop } = setup()
    const s = consume(shop)
    native.provideHost('Shop', hostShop({ translate: () => 'first' }))
    expect(s.translate('k')).toBe('first')
    native.provideHost('Shop', hostShop({ translate: () => 'second' }))
    expect(s.translate('k')).toBe('second')
    native.withdrawHost('Shop')
    expect(() => s.translate('k')).toThrow(ContractError)
  })

  test('the value reference reads and listens through the hybrid, and its listener follows a provider change', () => {
    const { native, shop } = setup()
    const s = consume(shop)
    const first = hostShop()
    native.provideHost('Shop', first)
    expect(s.session.get()).toEqual({ userId: 'u1', signedIn: true })
    const seen: unknown[] = []
    const sub = s.session.addListener((v) => seen.push(v))
    first.session.set({ userId: 'u2', signedIn: true })
    native.provideHost('Shop', hostShop({ session: new (first.session.constructor as typeof import('./support/fakes').HostValue)({ userId: 'u3', signedIn: false }) }))
    expect(seen).toEqual([
      { userId: 'u2', signedIn: true },
      { userId: 'u3', signedIn: false },
    ])
    sub.remove()
    sub.remove()
    expect(native.log.filter((l) => l.startsWith('remove listener'))).toEqual(['remove listener Shop.session'])
  })

  test('a listener that was removed does not hear a change that was already on its way', async () => {
    const { native, shop } = setup()
    const host = hostShop()
    native.provideHost('Shop', host)
    // With a JavaScript thread of its own, native's call of a listener waits in JavaScript's queue.
    const queued = {
      ...shop,
      consume: (hash: string) => {
        const hybrid = shop.consume(hash) as Record<string, (...args: unknown[]) => unknown>
        const listen = (listener: (value: unknown) => void) => hybrid.addOnSessionChangedListener!((value: unknown) => setTimeout(() => listener(value), 0))
        return { ...hybrid, addOnSessionChangedListener: listen } as never
      },
    }
    const seen: unknown[] = []
    const sub = consume(queued).session.addListener((value) => seen.push(value))
    host.session.set({ userId: 'u2', signedIn: true })
    sub.remove()
    await settle()
    expect(seen).toEqual([])
  })

  test('the value reference throws no-provider from get() while nobody provides', () => {
    const { shop } = setup()
    expect(() => consume(shop).session.get()).toThrow(ContractError)
  })
})
