import { afterEach, describe, expect, test } from 'bun:test'
import { createElement as h, memo, StrictMode, useLayoutEffect, useState } from 'react'
import { ContractSurface, useContract, useValue } from '../../src/index'
import { createTestRoot, settle } from './support/renderer'
import { markedMessage } from './support/fakes'
import { HostValue, hostShop, setup, type Session } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

/** The value hook and the gate for covered surfaces. */
describe('useValue', () => {
  function mountReader(surface = 's1') {
    const env = setup()
    const session = new HostValue<Session>({ userId: 'u0', signedIn: true })
    env.native.provideHost('Shop', hostShop({ session }))
    const renders: (string | undefined)[] = []
    let poke: () => void = () => {}
    function Reader() {
      const [, set] = useState(0)
      poke = () => set((n) => n + 1)
      const shop = useContract(env.shop)
      const value = useValue(shop.session)
      renders.push(value?.userId)
      return h('text', null, value?.userId ?? 'none')
    }
    const root = createTestRoot()
    root.render(env.integration.inside(surface, h(Reader)))
    return { ...env, session, renders, root, poke: () => poke() }
  }

  test('useValue renders on change while active', async () => {
    const { session, renders, root } = mountReader()
    for (const id of ['u1', 'u2', 'u3']) {
      session.set({ userId: id, signedIn: true })
      await settle()
    }
    expect(renders).toEqual(['u0', 'u1', 'u2', 'u3'])
    expect(root.text()).toBe('u3')
  })

  test('in StrictMode, useValue keeps one listener and leaves none at the end', async () => {
    const env = setup()
    const session = new HostValue<Session>({ userId: 'u0', signedIn: true })
    env.native.provideHost('Shop', hostShop({ session }))
    function Reader() {
      return h('text', null, useValue(useContract(env.shop).session)?.userId ?? 'none')
    }
    const root = createTestRoot()
    root.render(h(StrictMode, null, env.integration.inside('s1', h(Reader))))
    session.set({ userId: 'u1', signedIn: true })
    await settle()
    expect(root.text()).toBe('u1')
    expect(session.listenerCount).toBe(1)
    root.unmount()
    expect(session.listenerCount).toBe(0)
  })

  test('useValue does not render while covered', async () => {
    const { integration, session, renders, root } = mountReader()
    integration.setActive('s1', false)
    for (let i = 1; i <= 100; i++) session.set({ userId: `u${i}`, signedIn: true })
    await settle()
    expect(renders).toEqual(['u0'])
    expect(root.text()).toBe('u0')
  })

  test('useValue renders once with the latest value when the surface becomes active', async () => {
    const { integration, session, renders, root } = mountReader()
    integration.setActive('s1', false)
    for (let i = 1; i <= 100; i++) session.set({ userId: `u${i}`, signedIn: true })
    await settle()
    integration.setActive('s1', true)
    await settle()
    expect(renders).toEqual(['u0', 'u100'])
    expect(root.text()).toBe('u100')
  })

  test('useValue getSnapshot stays stable while covered: an unrelated re-render shows the old value', async () => {
    const { integration, session, renders, poke } = mountReader()
    integration.setActive('s1', false)
    session.set({ userId: 'u9', signedIn: true })
    poke()
    await settle()
    expect(renders).toEqual(['u0', 'u0'])
  })

  test('a render of what is around a surface does not render the components inside it', async () => {
    const env = setup()
    env.native.provideHost('Shop', hostShop({ session: new HostValue<Session>({ userId: 'u0', signedIn: true }) }))
    let renders = 0
    const Reader = memo(function Reader() {
      renders += 1
      useValue(useContract(env.shop).session)
      return null
    })
    let renderAround: () => void = () => {}
    function Around() {
      const [, set] = useState(0)
      renderAround = () => set((n) => n + 1)
      return h(ContractSurface, { id: 's1' }, h(Reader))
    }
    createTestRoot().render(h(Around))
    renderAround()
    await settle()
    expect(renders).toBe(1)
  })

  test('useValue with no change while covered does not render on return', async () => {
    const { integration, renders } = mountReader()
    integration.setActive('s1', false)
    await settle()
    integration.setActive('s1', true)
    await settle()
    expect(renders).toEqual(['u0'])
  })

  test('a change back to the shown value while covered does not render on return', async () => {
    const { integration, session, renders } = mountReader()
    integration.setActive('s1', false)
    session.set({ userId: 'u5', signedIn: true })
    session.set({ userId: 'u0', signedIn: true })
    integration.setActive('s1', true)
    await settle()
    expect(renders).toEqual(['u0'])
  })

  test('the gate follows the surface of the calling component only', async () => {
    const { integration, session, renders } = mountReader('s1')
    integration.setActive('other', false)
    session.set({ userId: 'u1', signedIn: true })
    await settle()
    expect(renders).toEqual(['u0', 'u1'])
  })

  test('useValue removes its listener on unmount', () => {
    const { native, root } = mountReader()
    root.unmount()
    expect(native.log.filter((l) => l.startsWith('remove listener'))).toEqual(['remove listener Shop.session'])
  })

  test('useValue returns undefined while nobody provides, then the value', async () => {
    const env = setup()
    const renders: (string | undefined)[] = []
    function Reader() {
      const value = useValue(useContract(env.shop).session)
      renders.push(value?.userId)
      return null
    }
    const root = createTestRoot()
    root.render(env.integration.inside('s1', h(Reader)))
    expect(root.uncaught).toEqual([])
    expect(renders).toEqual([undefined])
    env.native.provideHost('Shop', hostShop())
    await settle()
    expect(renders).toEqual([undefined, 'u1'])
  })

  /** React of a runtime that ended can still render once while it is taken down. */
  test('useValue returns undefined in a runtime that has ended, instead of failing the render', () => {
    const env = setup()
    const gone = () => {
      throw new Error(markedMessage('ios', 'getSession', { reason: 'runtime-gone', contract: 'Shop', member: 'session' }))
    }
    const ended = { ...env.shop, consume: () => ({ getSession: gone, addOnSessionChangedListener: () => ({ remove() {} }) }) as never }
    function Reader() {
      return h('text', null, useValue(useContract(ended).session)?.userId ?? 'none')
    }
    const root = createTestRoot()
    root.render(env.integration.inside('s1', h(Reader)))
    expect(root.text()).toBe('none')
  })

  test('useValue follows a provider change', async () => {
    const { native, renders } = mountReader()
    native.provideHost('Shop', hostShop({ session: new HostValue<Session>({ userId: 'other', signedIn: false }) }))
    await settle()
    expect(renders).toEqual(['u0', 'other'])
    native.withdrawHost('Shop')
    await settle()
    expect(renders).toEqual(['u0', 'other'])
  })

  test('useValue does not lose a change between render and subscribe', async () => {
    const env = setup()
    const session = new HostValue<Session>({ userId: 'u0', signedIn: true })
    env.native.provideHost('Shop', hostShop({ session }))
    const renders: (string | undefined)[] = []
    function Reader() {
      const value = useValue(useContract(env.shop).session)
      renders.push(value?.userId)
      return null
    }
    // Runs after Reader rendered and before its subscription exists (layout effects run before passive ones).
    function Changer() {
      useLayoutEffect(() => {
        session.set({ userId: 'late', signedIn: true })
      }, [])
      return null
    }
    createTestRoot().render(env.integration.inside('s1', h('view', null, h(Reader), h(Changer))))
    await settle()
    expect(renders).toEqual(['u0', 'late'])
  })

  test('unknown surface activity reads as active', async () => {
    const { session, renders } = mountReader('never-reported')
    session.set({ userId: 'u1', signedIn: true })
    await settle()
    expect(renders).toEqual(['u0', 'u1'])
  })

  test('two components on two surfaces: only the covered one is held', async () => {
    const env = setup()
    const session = new HostValue<Session>({ userId: 'u0', signedIn: true })
    env.native.provideHost('Shop', hostShop({ session }))
    const renders: string[] = []
    function Reader({ tag }: { tag: string }) {
      const value = useValue(useContract(env.shop).session)
      renders.push(`${tag}:${value?.userId}`)
      return null
    }
    createTestRoot().render(env.integration.inside('a', h(Reader, { tag: 'a' })))
    createTestRoot().render(env.integration.inside('b', h(Reader, { tag: 'b' })))
    env.integration.setActive('a', false)
    session.set({ userId: 'u1', signedIn: true })
    await settle()
    expect(renders).toEqual(['a:u0', 'b:u0', 'b:u1'])
  })
})
