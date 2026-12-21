/**
 * Provide. A React provider is a line in the native list; JS hands
 * native one stable function per member and keeps the implementation behind them:
 *
 * - call members call the latest implementation, wrapped so a throw or rejection crosses as a marked
 *   `provider-failed` message, and, for a component provider, inside its surface's
 *   `flush` when it has one, so its React updates are committed before the host's call returns;
 * - value members are a getter (not wrapped) and a listener registration; JS pushes a changed value to native
 *   listeners after each commit (component) or at `set` (a `ProvidedValue`).
 */
import { useLayoutEffect, useRef } from 'react'
import { unknownContract } from './consume'
import { sameValue } from './equality'
import { providerFailure, toContractError } from './errors'
import { runtimeState } from './state'
import { useSurface, type Surface } from './surface'
import type { ContractToken, MemberDescriptor, Registration, WireSubscription } from './token'
import type { ProvidedValue, ProvideOptions, ProviderOf, Provision } from './types'

// biome-ignore lint: tokens are generic over the generated hybrid and functions types, which the runtime never reads.
type AnyToken<Shape> = ContractToken<Shape, any, any>
type Implementation = Record<string, unknown>
type Listener = (value: unknown) => void

const holders = new WeakMap<object, { value: unknown; listeners: Set<Listener> }>()

/** A value a provider owns and changes with `set`; native listeners hear each change at once. */
export function providedValue<T>(initial: T): ProvidedValue<T> {
  const slot = { value: initial as unknown, listeners: new Set<Listener>() }
  const holder: ProvidedValue<T> = {
    get: () => slot.value as T,
    set: (value) => {
      if (sameValue(value, slot.value)) return
      slot.value = value
      for (const listener of [...slot.listeners]) listener(value)
    },
  }
  holders.set(holder, slot)
  return Object.freeze(holder)
}

const holderOf = (value: unknown) => (typeof value === 'object' && value !== null ? holders.get(value) : undefined)

interface Line {
  setEnabled(enabled: boolean): void
  /** Pushes each value member whose value changed since the last push (after a commit). */
  pushValues(): void
  /** Withdraws from native, once. */
  close(): void
}

/**
 * Registers `token`'s contract with native and returns the line. `implementation()` is read at each call, so the
 * functions native stores never change while the implementation does.
 */
function openLine<Shape>(token: AnyToken<Shape>, implementation: () => Implementation, surface: Surface | undefined, enabled: boolean): Line {
  const contract = token.name
  let closed = false
  const values = new Map<string, { listeners: Set<Listener>; last: unknown; holder: object | undefined; stopHolder: (() => void) | undefined }>()

  const currentValue = (member: string) => {
    const raw = implementation()[member]
    const slot = holderOf(raw)
    return slot === undefined ? raw : slot.value
  }
  const push = (member: string, value: unknown) => {
    const v = values.get(member)!
    if (closed || sameValue(value, v.last)) return
    v.last = value
    for (const listener of [...v.listeners]) listener(value)
  }
  /** Follows the implementation's `ProvidedValue` for `member`, if it has one (it may change between renders). */
  const followHolder = (member: string) => {
    const v = values.get(member)!
    const raw = implementation()[member]
    const holder = holderOf(raw) === undefined ? undefined : (raw as object)
    if (holder === v.holder) return
    v.stopHolder?.()
    v.holder = holder
    v.stopHolder = undefined
    if (holder === undefined) return
    const slot = holders.get(holder)!
    const listener: Listener = (value) => push(member, value)
    slot.listeners.add(listener)
    v.stopHolder = () => void slot.listeners.delete(listener)
  }

  const call = (member: string, kind: MemberDescriptor['kind']) => {
    const invoke = (...args: unknown[]) => {
      let result: unknown
      try {
        result = (implementation()[member] as (...a: unknown[]) => unknown).apply(implementation(), args)
      } catch (error) {
        throw providerFailure(error, contract, member)
      }
      if (kind !== 'promise') return result
      return Promise.resolve(result).catch((error: unknown) => {
        throw providerFailure(error, contract, member)
      })
    }
    const flush = surface?.flush
    return flush === undefined ? invoke : (...args: unknown[]) => flush(() => invoke(...args))
  }

  const functions: Record<string, unknown> = {}
  for (const [member, d] of Object.entries(token.members) as [string, MemberDescriptor][]) {
    if (d.kind !== 'value') {
      functions[member] = call(member, d.kind)
      continue
    }
    values.set(member, { listeners: new Set(), last: currentValue(member), holder: undefined, stopHolder: undefined })
    followHolder(member)
    functions[d.get] = () => currentValue(member)
    functions[d.listen] = (listener: Listener): WireSubscription => {
      const v = values.get(member)!
      if (!closed) v.listeners.add(listener)
      return { remove: () => void v.listeners.delete(listener) }
    }
  }

  let registration: Registration
  try {
    if (!token.known()) throw unknownContract(contract, undefined)
    runtimeState.connect(token)
    registration = token.provide(token.hash, functions, surface?.id, enabled)
  } catch (error) {
    for (const v of values.values()) v.stopHolder?.()
    throw toContractError(error, contract, undefined)
  }

  let isEnabled = enabled
  const stop = () => {
    closed = true
    for (const v of values.values()) {
      v.stopHolder?.()
      v.listeners.clear()
    }
  }
  const line: Line = {
    setEnabled(next) {
      if (closed || next === isEnabled) return
      isEnabled = next
      registration.setEnabled(next)
    },
    pushValues() {
      if (closed) return
      for (const member of values.keys()) {
        followHolder(member)
        push(member, currentValue(member))
      }
    },
    close() {
      if (closed) return
      stop()
      registration.withdraw()
    },
  }
  return line
}

/**
 * Provides `token`'s contract while the calling component is mounted, in the component's own surface. Registers
 * once per mount; native always calls the latest `implementation`. `enabled: false` stops answering without
 * unmounting.
 */
export function useProvide<Shape>(token: AnyToken<Shape>, implementation: NoInfer<ProviderOf<Shape>>, options?: ProvideOptions): void {
  const { id, flush } = useSurface()
  const enabled = options?.enabled ?? true
  const latest = useRef({ implementation: implementation as Implementation, enabled })
  const line = useRef<Line | undefined>(undefined)

  // Declared first: on every commit the latest implementation is in place before anything below reads it. Never
  // assigned during render, which a concurrent root may throw away.
  useLayoutEffect(() => {
    latest.current = { implementation: implementation as Implementation, enabled }
  })
  useLayoutEffect(() => {
    const opened = openLine(token, () => latest.current.implementation, { id, flush }, latest.current.enabled)
    line.current = opened
    return () => {
      opened.close()
      if (line.current === opened) line.current = undefined
    }
  }, [token, id, flush])
  useLayoutEffect(() => {
    line.current?.setEnabled(enabled)
  }, [enabled])
  useLayoutEffect(() => {
    line.current?.pushValues()
  })
}

/**
 * Provides `token`'s contract outside any component, until `withdraw()`. A later `provide` of the same contract
 * replaces this one (this also covers a hot update that re-evaluates the module). Value members are plain
 * constants or `ProvidedValue`s.
 */
export function provide<Shape>(token: AnyToken<Shape>, implementation: NoInfer<ProviderOf<Shape>>): Provision {
  const state = runtimeState
  state.modules.get(token.name)?.withdraw()
  const line = openLine(token, () => implementation as Implementation, undefined, true)
  const entry = {
    withdraw() {
      line.close()
      if (state.modules.get(token.name) === entry) state.modules.delete(token.name)
    },
  }
  state.modules.set(token.name, entry)
  return Object.freeze({ withdraw: () => entry.withdraw(), setEnabled: (enabled: boolean) => line.setEnabled(enabled) })
}
