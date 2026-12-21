import { afterEach, describe, expect, test } from 'bun:test'
import { createElement as h, useState } from 'react'
import { consume, provide, useProvide, type ProviderOf } from '../../src/index'
import { createTestRoot } from './support/renderer'
import { setup, type OrdersShape } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

/** The library wraps what it stores; app code never flushes. */
describe('same-frame flush', () => {
  function mount(impl: Partial<ProviderOf<OrdersShape>>, surface = 's1') {
    const env = setup()
    function Screen() {
      useProvide(env.orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle', ...impl })
      return null
    }
    createTestRoot().render(env.integration.inside(surface, h(Screen)))
    return env
  }

  test('stored sync function is wrapped in its surface flush: once per host call, return value passes through', () => {
    const { native, integration } = mount({ showOrder: (id) => id === 'A' }, 'cart-3')
    expect(native.callReact('Orders', 'showOrder', 'A')).toBe(true)
    expect(integration.flushes).toEqual(['cart-3'])
    expect(native.callReact('Orders', 'showOrder', 'B')).toBe(false)
    expect(integration.flushes).toEqual(['cart-3', 'cart-3'])
  })

  test('stored function exception propagates through the flush', () => {
    const { native, integration } = mount({
      showOrder: () => {
        throw new Error('nope')
      },
    })
    expect(() => native.callReact('Orders', 'showOrder', 'A')).toThrow('nope')
    expect(integration.flushes).toEqual(['s1'])
  })

  test('stored void function is wrapped', () => {
    const calls: string[] = []
    const { native, integration } = mount({ logOrder: (id) => void calls.push(id) })
    expect(native.callReact('Orders', 'logOrder', 'A')).toBeUndefined()
    expect(calls).toEqual(['A'])
    expect(integration.flushes).toEqual(['s1'])
  })

  test('stored Promise function flushes only its synchronous part', async () => {
    const order: string[] = []
    const env = mount({
      loadOrder: async (id) => {
        order.push(`sync part, flushes ${env.integration.flushes.length}`)
        await Promise.resolve()
        order.push('after await')
        return id
      },
    })
    const integration = env.integration
    const p = env.native.callReact('Orders', 'loadOrder', 'A') as Promise<string>
    expect(order).toEqual(['sync part, flushes 1'])
    expect(integration.flushes).toEqual(['s1'])
    expect(await p).toBe('A')
    expect(order).toEqual(['sync part, flushes 1', 'after await'])
    expect(integration.flushes).toEqual(['s1'])
  })

  test('value getter and listener registration are not wrapped', () => {
    const { native, integration } = mount({ status: 'idle' })
    expect(native.callReact('Orders', 'getStatus')).toBe('idle')
    native.callReact('Orders', 'addOnStatusChangedListener', () => {})
    expect(integration.flushes).toEqual([])
  })

  test('module-level provider is not flushed', () => {
    const { native, integration, orders } = setup()
    provide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
    expect(native.callReact('Orders', 'showOrder', 'A')).toBe(true)
    native.callReact('Orders', 'logOrder', 'A')
    expect(integration.flushes).toEqual([])
  })

  test('flush falls back to a plain call: the implementation runs once, no throw', () => {
    // Without `realFlush` the integration runs the update plainly, as one that cannot commit on demand would.
    let runs = 0
    const { native } = mount({
      showOrder: () => {
        runs++
        return true
      },
    })
    expect(native.callReact('Orders', 'showOrder', 'A')).toBe(true)
    expect(runs).toBe(1)
  })

  test('a state update made inside a host sync call is committed before the call returns (real reconciler flush)', () => {
    const env = setup()
    env.integration.realFlush = true
    function Screen() {
      const [shown, setShown] = useState('none')
      useProvide(env.orders, {
        showOrder: (id) => {
          setShown(id)
          return true
        },
        loadOrder: async () => 'x',
        logOrder: () => {},
        status: 'idle',
      })
      return h('text', null, shown)
    }
    const root = createTestRoot()
    root.render(env.integration.inside('s1', h(Screen)))
    expect(root.text()).toBe('none')
    env.native.callReact('Orders', 'showOrder', 'A-42')
    expect(root.text()).toBe('A-42')
  })

  test('a JS consumer calling a React provider through native flushes the provider surface once', () => {
    const { integration, orders } = mount({ showOrder: () => true }, 'detail-1')
    expect(consume(orders).showOrder('A')).toBe(true)
    expect(integration.flushes).toEqual(['detail-1'])
  })
})
