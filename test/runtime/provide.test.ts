import { afterEach, describe, expect, test } from 'bun:test'
import { createElement as h, StrictMode, useEffect, useState } from 'react'
import { ContractError, consume, provide, providedValue, useProvide, type ProviderOf } from '../../src/index'
import { createTestRoot, settle } from './support/renderer'
import { Boundary, ORDERS, setup, type OrdersShape } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

function orders(overrides: Partial<ProviderOf<OrdersShape>> = {}): ProviderOf<OrdersShape> {
  return {
    showOrder: () => true,
    loadOrder: async (id) => `order ${id}`,
    logOrder: () => {},
    status: 'idle',
    ...overrides,
  }
}

describe('component-scoped provide', () => {
  test('useProvide registers once per mount in a layout effect, visible before useEffect callbacks run', () => {
    const { native, integration, orders: token } = setup()
    const seenInEffect: number[] = []
    let rerender: () => void = () => {}
    function Screen() {
      const [n, setN] = useState(0)
      rerender = () => setN((x) => x + 1)
      useProvide(token, orders())
      useEffect(() => {
        seenInEffect.push(native.lines.filter((l) => !l.withdrawn).length)
      })
      return h('text', null, String(n))
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen)))
    root.render(integration.inside('s1', h(Screen)))
    rerender()
    root.render(integration.inside('s1', h(Screen)))
    expect(native.log.filter((l) => l.startsWith('provide '))).toEqual(['provide Orders bbbb s1 true'])
    expect(seenInEffect[0]).toBe(1)
  })

  test('useProvide calls the latest implementation without re-registering', () => {
    const { native, integration, orders: token } = setup()
    function Screen({ label }: { label: string }) {
      useProvide(token, orders({ showOrder: (id) => id === label }))
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen, { label: 'a' })))
    expect(native.callReact('Orders', 'showOrder', 'a')).toBe(true)
    root.render(integration.inside('s1', h(Screen, { label: 'b' })))
    expect(native.callReact('Orders', 'showOrder', 'a')).toBe(false)
    expect(native.callReact('Orders', 'showOrder', 'b')).toBe(true)
    expect(native.log.filter((l) => l.startsWith('provide '))).toHaveLength(1)
  })

  test('useProvide withdraws on unmount, once', () => {
    const { native, integration, orders: token } = setup()
    function Screen() {
      useProvide(token, orders())
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen)))
    root.unmount()
    expect(native.log.filter((l) => l.startsWith('withdraw '))).toEqual(['withdraw Orders'])
    expect(() => native.callReact('Orders', 'showOrder', 'a')).toThrow()
  })

  test('in StrictMode, which mounts everything twice, one line answers and none is left at the end', () => {
    const { native, integration, orders: token } = setup()
    const heard: unknown[] = []
    function Screen({ status }: { status: string }) {
      useProvide(token, orders({ status }))
      return null
    }
    const open = () => native.lines.filter((line) => !line.withdrawn)
    const root = createTestRoot()
    root.render(h(StrictMode, null, integration.inside('s1', h(Screen, { status: 'idle' }))))
    expect(native.log.filter((l) => l.startsWith('provide '))).toHaveLength(2) // or StrictMode is not on
    expect(open()).toHaveLength(1)
    expect(native.callReact('Orders', 'showOrder', 'a')).toBe(true)
    native.callReact('Orders', 'addOnStatusChangedListener', (value: unknown) => heard.push(value))
    root.render(h(StrictMode, null, integration.inside('s1', h(Screen, { status: 'busy' }))))
    expect(heard).toEqual(['busy'])
    root.unmount()
    expect(open()).toHaveLength(0)
  })

  test('useProvide enabled toggles without re-registering', () => {
    const { native, integration, orders: token } = setup()
    function Screen({ enabled }: { enabled: boolean }) {
      useProvide(token, orders(), { enabled })
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen, { enabled: true })))
    root.render(integration.inside('s1', h(Screen, { enabled: false })))
    root.render(integration.inside('s1', h(Screen, { enabled: false })))
    root.render(integration.inside('s1', h(Screen, { enabled: true })))
    expect(native.log.filter((l) => !l.startsWith('consume'))).toEqual(['provide Orders bbbb s1 true', 'setEnabled Orders false', 'setEnabled Orders true'])
  })

  test('useProvide registers disabled when it mounts with enabled false', () => {
    const { native, integration, orders: token } = setup()
    function Screen() {
      useProvide(token, orders(), { enabled: false })
      return null
    }
    createTestRoot().render(integration.inside('s1', h(Screen)))
    expect(native.log).toEqual(['provide Orders bbbb s1 false'])
  })

  test('useProvide passes the surface id of the calling component without the developer writing it', () => {
    const { native, integration, orders: token } = setup()
    function Screen() {
      useProvide(token, orders())
      return null
    }
    createTestRoot().render(integration.inside('checkout-7', h(Screen)))
    expect(native.lines[0]!.scope).toBe('checkout-7')
  })

  test('useProvide hash mismatch throws ContractError from the layout effect to an error boundary', () => {
    const { native, integration } = setup()
    const stale = native.token<OrdersShape>({ ...ORDERS, members: { ...ORDERS.members } }, 'ffff')
    const errors: unknown[] = []
    function Screen() {
      useProvide(stale, orders())
      return h('text', null, 'rendered')
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Boundary, { onError: (e) => errors.push(e) }, h(Screen))))
    expect(root.text()).toBe('failed')
    expect((errors[0] as ContractError).reason).toBe('contract-mismatch')
    expect((errors[0] as ContractError).bundleHash).toBe('ffff')
  })

  test('a JS consumer reaches a React provider through native (JS to native to JS)', async () => {
    const { integration, orders: token } = setup()
    function Screen() {
      useProvide(token, orders({ showOrder: (id) => id === 'A-42' }))
      return null
    }
    createTestRoot().render(integration.inside('s1', h(Screen)))
    expect(consume(token).showOrder('A-42')).toBe(true)
    expect(await consume(token).loadOrder('7')).toBe('order 7')
  })

  test('a React provider that throws reaches the caller as ContractError provider-failed with the message', async () => {
    const { native, integration, orders: token } = setup()
    function Screen() {
      useProvide(
        token,
        orders({
          showOrder: () => {
            throw new Error('no such order')
          },
          loadOrder: async () => {
            throw new Error('offline')
          },
        }),
      )
      return null
    }
    createTestRoot().render(integration.inside('s1', h(Screen)))
    let thrown: unknown
    try {
      native.callReact('Orders', 'showOrder', 'x')
    } catch (e) {
      thrown = e
    }
    expect((thrown as ContractError).reason).toBe('provider-failed')
    expect((thrown as Error).message).toContain('no such order')
    const rejected = await (native.callReact('Orders', 'loadOrder', 'x') as Promise<string>).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect((rejected as Error).message).toContain('offline')
    expect((rejected as ContractError).member).toBe('loadOrder')
  })
})

describe('React-provided values', () => {
  test('React-provided value pushes to native listeners after commit; an unchanged value does not', () => {
    const { native, integration, orders: token } = setup()
    function Screen({ status }: { status: string }) {
      useProvide(token, orders({ status }))
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen, { status: 'idle' })))
    expect(native.callReact('Orders', 'getStatus')).toBe('idle')
    const a: unknown[] = []
    const b: unknown[] = []
    native.callReact('Orders', 'addOnStatusChangedListener', (v: unknown) => a.push(v))
    native.callReact('Orders', 'addOnStatusChangedListener', (v: unknown) => b.push(v))
    root.render(integration.inside('s1', h(Screen, { status: 'loading' })))
    expect(a).toEqual(['loading'])
    expect(b).toEqual(['loading'])
    root.render(integration.inside('s1', h(Screen, { status: 'loading' })))
    expect(a).toEqual(['loading'])
    expect(native.callReact('Orders', 'getStatus')).toBe('loading')
  })

  test('a removed native listener is not called again', () => {
    const { native, integration, orders: token } = setup()
    function Screen({ status }: { status: string }) {
      useProvide(token, orders({ status }))
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen, { status: 'idle' })))
    const seen: unknown[] = []
    const sub = native.callReact('Orders', 'addOnStatusChangedListener', (v: unknown) => seen.push(v)) as { remove(): void }
    sub.remove()
    root.render(integration.inside('s1', h(Screen, { status: 'done' })))
    expect(seen).toEqual([])
  })

  test('module-level providedValue set notifies native listeners at once; the same value again does not', () => {
    const { native, orders: token } = setup()
    const status = providedValue('silver')
    provide(token, orders({ status }))
    const seen: unknown[] = []
    native.callReact('Orders', 'addOnStatusChangedListener', (v: unknown) => seen.push(v))
    status.set('gold')
    expect(seen).toEqual(['gold'])
    status.set('gold')
    expect(seen).toEqual(['gold'])
    expect(status.get()).toBe('gold')
    expect(native.callReact('Orders', 'getStatus')).toBe('gold')
  })

  test('a plain value at module level is constant', () => {
    const { native, orders: token } = setup()
    provide(token, orders({ status: 'fixed' }))
    expect(native.callReact('Orders', 'getStatus')).toBe('fixed')
  })

  test('a JS value listener on a React-provided value follows a provider change', async () => {
    const { integration, orders: token } = setup()
    provide(token, orders({ status: 'module' }))
    const seen: unknown[] = []
    consume(token).status.addListener((v) => seen.push(v))
    function Screen() {
      useProvide(token, orders({ status: 'screen' }))
      return null
    }
    const root = createTestRoot()
    root.render(integration.inside('s1', h(Screen)))
    root.unmount()
    await settle()
    expect(seen).toEqual(['screen', 'module'])
  })
})

describe('module-level provide', () => {
  test('module-level provide replaces its earlier line of the same contract (hot update)', () => {
    const { native, orders: token } = setup()
    provide(token, orders({ showOrder: () => false }))
    // A hot update re-evaluates the generated module: a new token object with the same name.
    const again = native.token<OrdersShape>({ ...ORDERS, members: { ...ORDERS.members } })
    provide(again, orders({ showOrder: () => true }))
    expect(native.log.filter((l) => l.startsWith('withdraw '))).toEqual(['withdraw Orders'])
    expect(native.lines.filter((l) => !l.withdrawn)).toHaveLength(1)
    expect(native.callReact('Orders', 'showOrder', 'x')).toBe(true)
  })

  test('module-level provide passes no scope and is enabled', () => {
    const { native, orders: token } = setup()
    provide(token, orders())
    expect(native.log).toEqual(['provide Orders bbbb - true'])
  })

  test('provide handle withdraw is idempotent', () => {
    const { native, orders: token } = setup()
    const provision = provide(token, orders())
    provision.withdraw()
    provision.withdraw()
    expect(native.log.filter((l) => l.startsWith('withdraw '))).toEqual(['withdraw Orders'])
  })

  test('a withdrawn handle does not withdraw the line that replaced it', () => {
    const { native, orders: token } = setup()
    const first = provide(token, orders())
    provide(token, orders())
    first.withdraw()
    expect(native.log.filter((l) => l.startsWith('withdraw '))).toEqual(['withdraw Orders'])
    expect(native.lines.filter((l) => !l.withdrawn)).toHaveLength(1)
  })

  test('provide handle setEnabled reaches native', () => {
    const { native, orders: token } = setup()
    provide(token, orders()).setEnabled(false)
    expect(native.log.at(-1)).toBe('setEnabled Orders false')
  })

  test('module-level provide of a contract the binary does not know throws unknown-contract, no native call', () => {
    const { native } = setup()
    const ghost = native.token<OrdersShape>({ ...ORDERS, name: 'Ghost', missingStatic: true, members: { ...ORDERS.members } })
    expect(ghost.known()).toBe(false)
    let error: unknown
    try {
      provide(ghost, orders())
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ContractError)
    expect((error as ContractError).reason).toBe('unknown-contract')
    expect((error as ContractError).contract).toBe('Ghost')
    expect(native.log).toEqual([])
  })

  test('module-level provide with a hash mismatch throws ContractError', () => {
    const { native } = setup()
    const stale = native.token<OrdersShape>({ ...ORDERS, members: { ...ORDERS.members } }, 'ffff')
    expect(() => provide(stale, orders())).toThrow(ContractError)
  })
})
