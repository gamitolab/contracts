import { describe, expect, test } from 'bun:test'
import { Component, createElement as h, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createTestRoot, flushSync, settle } from './support/renderer'

/** The harness itself: what the runtime tests rely on from it. */
describe('test renderer harness', () => {
  test('renders, re-renders with state and unmounts with cleanups', async () => {
    const log: string[] = []
    let set: (n: number) => void = () => {}
    function Counter() {
      const [n, setN] = useState(0)
      set = setN
      useLayoutEffect(() => {
        log.push(`layout ${n}`)
        return () => void log.push(`layout cleanup ${n}`)
      })
      useEffect(() => {
        log.push(`passive ${n}`)
        return () => void log.push(`passive cleanup ${n}`)
      })
      return h('text', null, `n=${n}`)
    }
    const root = createTestRoot()
    root.render(h(Counter))
    expect(root.text()).toBe('n=0')
    expect(log[0]).toBe('layout 0')
    set(1)
    await settle()
    expect(root.text()).toBe('n=1')
    root.unmount()
    expect(root.text()).toBe('')
    expect(log).toContain('passive cleanup 1')
    expect(log.indexOf('layout 0')).toBeLessThan(log.indexOf('passive 0'))
  })

  test('flushSync commits a state update before it returns', () => {
    let set: (n: number) => void = () => {}
    function Value() {
      const [n, setN] = useState(0)
      set = setN
      return h('text', null, String(n))
    }
    const root = createTestRoot()
    root.render(h(Value))
    flushSync(() => set(7))
    expect(root.text()).toBe('7')
  })

  test('an error boundary catches an error thrown in a layout effect', () => {
    class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
      override state = { error: undefined as unknown }
      static getDerivedStateFromError(error: unknown) {
        return { error }
      }
      override render() {
        return this.state.error === undefined ? this.props.children : h('text', null, `caught: ${(this.state.error as Error).message}`)
      }
    }
    function Thrower() {
      useLayoutEffect(() => {
        throw new Error('boom')
      }, [])
      return null
    }
    const root = createTestRoot()
    root.render(h(Boundary, null, h(Thrower)))
    expect(root.text()).toBe('caught: boom')
    expect(root.uncaught).toEqual([])
  })

  test('useSyncExternalStore re-renders on a store notification', async () => {
    let value = 1
    const listeners = new Set<() => void>()
    function Reader() {
      const v = useSyncExternalStore(
        (l) => (listeners.add(l), () => listeners.delete(l)),
        () => value,
      )
      return h('text', null, String(v))
    }
    const root = createTestRoot()
    root.render(h(Reader))
    value = 2
    for (const l of listeners) l()
    await settle()
    expect(root.text()).toBe('2')
  })
})
