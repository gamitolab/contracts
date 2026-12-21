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
    createTestRoot().render(env.base.inside(surface, h(Screen)))
    return env
  }

  test('stored sync function is wrapped in its surface flush: once per host call, return value passes through', () => {
    const { native, base } = mount({ showOrder: (id) => id === 'A' }, 'cart-3')
    expect(native.callReact('Orders', 'showOrder', 'A')).toBe(true)
    expect(base.flushes).toEqual(['cart-3'])
    expect(native.callReact('Orders', 'showOrder', 'B')).toBe(false)
    expect(base.flushes).toEqual(['cart-3', 'cart-3'])
  })

  test('stored function exception propagates through the flush', () => {
    const { native, base } = mount({
      showOrder: () => {
        throw new Error('nope')
      },
    })
    expect(() => native.callReact('Orders', 'showOrder', 'A')).toThrow('nope')
    expect(base.flushes).toEqual(['s1'])
  })

  test('stored void function is wrapped', () => {
    const calls: string[] = []
    const { native, base } = mount({ logOrder: (id) => void calls.push(id) })
    expect(native.callReact('Orders', 'logOrder', 'A')).toBeUndefined()
    expect(calls).toEqual(['A'])
    expect(base.flushes).toEqual(['s1'])
  })

  test('stored Promise function flushes only its synchronous part', async () => {
    const order: string[] = []
    const env = mount({
      loadOrder: async (id) => {
        order.push(`sync part, flushes ${env.base.flushes.length}`)
        await Promise.resolve()
        order.push('after await')
        return id
      },
    })
    const base = env.base
    const p = env.native.callReact('Orders', 'loadOrder', 'A') as Promise<string>
    expect(order).toEqual(['sync part, flushes 1'])
    expect(base.flushes).toEqual(['s1'])
    expect(await p).toBe('A')
    expect(order).toEqual(['sync part, flushes 1', 'after await'])
    expect(base.flushes).toEqual(['s1'])
  })

  test('value getter and listener registration are not wrapped', () => {
    const { native, base } = mount({ status: 'idle' })
    expect(native.callReact('Orders', 'getStatus')).toBe('idle')
    native.callReact('Orders', 'addOnStatusChangedListener', () => {})
    expect(base.flushes).toEqual([])
  })

  test('module-level provider is not flushed', () => {
    const { native, base, orders } = setup()
    provide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
    expect(native.callReact('Orders', 'showOrder', 'A')).toBe(true)
    native.callReact('Orders', 'logOrder', 'A')
    expect(base.flushes).toEqual([])
  })

  test('flush falls back to a plain call: the implementation runs once, no throw', () => {
    // The fake flushSurface runs `fn` plainly unless realFlush is set: the base's fallback path.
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
    env.base.realFlush = true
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
    root.render(env.base.inside('s1', h(Screen)))
    expect(root.text()).toBe('none')
    env.native.callReact('Orders', 'showOrder', 'A-42')
    expect(root.text()).toBe('A-42')
  })

  test('a JS consumer calling a React provider through native flushes the provider surface once', () => {
    const { base, orders } = mount({ showOrder: () => true }, 'detail-1')
    expect(consume(orders).showOrder('A')).toBe(true)
    expect(base.flushes).toEqual(['detail-1'])
  })
})
