/**
 * Fakes of everything the JS runtime reaches outside itself (`src/runtime/token.ts`):
 *
 * - `FakeNative`: the generated statics and hybrid objects, with a small model of the native list
 *   (reduced: the latest enabled React line wins, else the host provider) and of value relays, so that
 *   provider changes can be followed end to end. Failures cross as the marked-JSON message, in the iOS or
 *   the Android shape.
 * - `FakeIntegration`: what places React in surfaces and reports which ones the user sees.
 */
import { createElement, type ReactNode } from 'react'
import { ContractSurface } from '../../../src/runtime/surface'
import type { ContractToken, MemberDescriptor, Registration } from '../../../src/runtime/token'
import { WIRE } from '../../../src/runtime/names'
import { flushSync } from './renderer'

export type MessageShape = 'ios' | 'android'

/** A native error message carrying the marked JSON payload, in the shape each platform's bridge gives it. */
export function markedMessage(shape: MessageShape, member: string, payload: Record<string, string | number | null>, human = 'contract failure'): string {
  const json = JSON.stringify({ v: WIRE.version, ...payload })
  if (shape === 'ios') return `${member}: ${WIRE.marker}${json} ${human}`
  return [
    `${member}: com.margelo.nitro.contracts.ContractFailureWire: ${WIRE.marker}${json} ${human}`,
    '\tat com.margelo.nitro.contracts.HybridContracts$Companion.consumeShop(HybridShop.kt:103)',
    '\tat com.margelo.nitro.core.HybridObject.call(HybridObject.kt:41)',
    '\tat java.lang.reflect.Method.invoke(Native Method)',
  ].join('\n')
}

type Functions = Record<string, (...args: never[]) => unknown>

interface Line {
  id: number
  contract: string
  functions: Functions
  scope: string | undefined
  enabled: boolean
  withdrawn: boolean
}

/** A value the host provides (the fake of `ProvidedValue` on the native side). */
export class HostValue<T> {
  private listeners = new Set<(value: T) => void>()
  constructor(private value: T) {}
  get = () => this.value
  get listenerCount() {
    return this.listeners.size
  }
  set(value: T) {
    this.value = value
    for (const l of [...this.listeners]) l(value)
  }
  listen(listener: (value: T) => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

type HostProvider = Record<string, unknown>

type Provider = { kind: 'host'; impl: HostProvider } | { kind: 'react'; line: Line }

interface Relay {
  contract: string
  member: string
  descriptor: Extract<MemberDescriptor, { kind: 'value' }>
  listeners: Set<(value: unknown) => void>
  current: Provider | undefined
  off: (() => void) | undefined
  last: { value: unknown } | undefined
}

export interface FakeContract {
  name: string
  members: Record<string, MemberDescriptor>
  /** The hash the binary was built with; a token whose hash differs is refused. */
  binaryHash: string
  /** The binary has no static for this contract. */
  missingStatic?: boolean
}

export class FakeNative {
  readonly log: string[] = []
  readonly lines: Line[] = []
  private contracts = new Map<string, FakeContract>()
  private hosts = new Map<string, HostProvider>()
  private relays: Relay[] = []
  private nextId = 1
  messageShape: MessageShape = 'ios'
  connects = 0
  /** What `connect` handed over; undefined until JavaScript says hello. */
  connection: { drain: () => void; surfaceChanged: (id: string, isActive: boolean) => void } | undefined
  /** The registry object the generated token calls, like `Contracts` of the generated spec. */
  readonly registry: Record<string, (...args: never[]) => unknown> = {}

  /** Declares a contract the binary knows, and returns a token shaped exactly like the generated TypeScript half. */
  token<Shape = Record<string, unknown>>(contract: FakeContract, bundleHash = contract.binaryHash): ContractToken<Shape, Record<string, (...args: never[]) => unknown>, Functions> {
    this.contracts.set(contract.name, contract)
    const registry = this.registry as Record<string, (...args: unknown[]) => unknown>
    if (!contract.missingStatic) {
      registry[`consume${contract.name}`] = (hash) => this.consumeStatic(contract.name, hash as string)
      registry[`provide${contract.name}`] = (hash, functions, scope, enabled) => this.provideStatic(contract.name, hash as string, functions as Functions, scope as string | undefined, enabled as boolean)
    }
    registry.connect = (drain, surfaceChanged) => {
      this.connects++
      this.connection = { drain: drain as () => void, surfaceChanged: surfaceChanged as (id: string, isActive: boolean) => void }
    }
    registry.drain = () => void this.log.push('drain')
    const name = contract.name
    return {
      name,
      hash: bundleHash,
      members: contract.members as ContractToken<Shape, never, never>['members'],
      // Exactly the generated form: the guard and closures over the registry's statics.
      known: () => typeof registry[`consume${name}`] === 'function' && typeof registry[`provide${name}`] === 'function',
      connect: (drain, surfaceChanged) => registry.connect!(drain, surfaceChanged),
      drain: () => registry.drain!(),
      consume: (hash) => registry[`consume${name}`]!(hash) as Record<string, (...args: never[]) => unknown>,
      provide: (hash, functions, scope, enabled) => registry[`provide${name}`]!(hash, functions, scope, enabled) as Registration,
    }
  }

  /** The host provides `contract` (replaces its previous host provider). Values are `HostValue`s under the member name. */
  provideHost(contract: string, impl: HostProvider) {
    this.hosts.set(contract, impl)
    this.log.push(`host ${contract}`)
    this.reattach(contract)
  }

  withdrawHost(contract: string) {
    this.hosts.delete(contract)
    this.reattach(contract)
  }

  /** What native would call: resolve `contract` now (rule 1 when `scope` is given, else the reduced rules 2-4). */
  resolve(contract: string, scope?: string): Provider | undefined {
    const live = this.lines.filter((l) => l.contract === contract && !l.withdrawn && l.enabled && (scope === undefined || l.scope === scope))
    const line = live.at(-1)
    if (line !== undefined) return { kind: 'react', line }
    if (scope !== undefined) return undefined
    const host = this.hosts.get(contract)
    return host === undefined ? undefined : { kind: 'host', impl: host }
  }

  /** Native calls a React line's stored function, as the core would (by member name). */
  callReact(contract: string, member: string, ...args: unknown[]): unknown {
    const p = this.resolve(contract)
    if (p?.kind !== 'react') throw new Error(`no React line for ${contract}`)
    return (p.line.functions[member] as (...a: unknown[]) => unknown)(...args)
  }

  private failure(member: string, reason: string, contract: string, extra: Record<string, string> = {}, human = `${reason} for contract ${contract}`): Error {
    return new Error(markedMessage(this.messageShape, member, { reason, contract, member, ...extra }, human))
  }

  private consumeStatic(contract: string, hash: string) {
    this.log.push(`consume ${contract} ${hash}`)
    const c = this.contracts.get(contract)!
    if (hash !== c.binaryHash) throw this.failure(`consume${contract}`, 'contract-mismatch', contract, { bundleHash: hash, binaryHash: c.binaryHash })
    return this.hybrid(c)
  }

  private provideStatic(contract: string, hash: string, functions: Functions, scope: string | undefined, enabled: boolean): Registration {
    this.log.push(`provide ${contract} ${hash} ${scope ?? '-'} ${enabled}`)
    const c = this.contracts.get(contract)!
    if (hash !== c.binaryHash) throw this.failure(`provide${contract}`, 'contract-mismatch', contract, { bundleHash: hash, binaryHash: c.binaryHash })
    const line: Line = { id: this.nextId++, contract, functions, scope, enabled, withdrawn: false }
    this.lines.push(line)
    this.reattach(contract)
    return {
      setEnabled: (value: boolean) => {
        this.log.push(`setEnabled ${contract} ${value}`)
        line.enabled = value
        this.reattach(contract)
      },
      withdraw: () => {
        this.log.push(`withdraw ${contract}`)
        line.withdrawn = true
        this.reattach(contract)
      },
    }
  }

  /** The hybrid object `consume<C>` returns: every call resolves at call time (live binding). */
  private hybrid(c: FakeContract) {
    const object: Record<string, (...args: unknown[]) => unknown> = {}
    for (const [member, d] of Object.entries(c.members)) {
      if (d.kind === 'value') {
        object[d.get] = () => {
          const p = this.resolve(c.name)
          if (p === undefined) throw this.failure(d.get, 'no-provider', c.name)
          return this.read(p, member, d)
        }
        object[d.listen] = (listener) => this.addRelayListener(c.name, member, d, listener as (value: unknown) => void)
        continue
      }
      object[member] = (...args) => {
        this.log.push(`call ${c.name}.${member}`)
        const p = this.resolve(c.name)
        // A synchronous throw for every kind, Promise members included: the JS half must turn it into a rejection.
        if (p === undefined) throw this.failure(member, 'no-provider', c.name)
        if (p.kind === 'host') return (p.impl[member] as (...a: unknown[]) => unknown)(...args)
        return (p.line.functions[member] as (...a: unknown[]) => unknown)(...args)
      }
    }
    return object
  }

  private read(p: Provider, member: string, d: Extract<MemberDescriptor, { kind: 'value' }>): unknown {
    if (p.kind === 'host') return (p.impl[member] as HostValue<unknown>).get()
    return (p.line.functions[d.get] as () => unknown)()
  }

  private subscribe(p: Provider, member: string, d: Extract<MemberDescriptor, { kind: 'value' }>, deliver: (value: unknown) => void): () => void {
    if (p.kind === 'host') return (p.impl[member] as HostValue<unknown>).listen(deliver)
    const sub = (p.line.functions[d.listen] as (l: (value: unknown) => void) => { remove(): void })(deliver)
    return () => sub.remove()
  }

  private addRelayListener(contract: string, member: string, descriptor: Extract<MemberDescriptor, { kind: 'value' }>, listener: (value: unknown) => void) {
    let relay = this.relays.find((r) => r.contract === contract && r.member === member)
    if (relay === undefined) {
      relay = { contract, member, descriptor, listeners: new Set(), current: undefined, off: undefined, last: undefined }
      this.relays.push(relay)
      this.attach(relay, false)
    }
    relay.listeners.add(listener)
    const r = relay
    return {
      remove: () => {
        this.log.push(`remove listener ${contract}.${member}`)
        r.listeners.delete(listener)
        if (r.listeners.size === 0) {
          r.off?.()
          this.relays = this.relays.filter((x) => x !== r)
        }
      },
    }
  }

  private reattach(contract: string) {
    for (const relay of this.relays.filter((r) => r.contract === contract)) this.attach(relay, true)
  }

  private attach(relay: Relay, deliverNow: boolean) {
    const p = this.resolve(relay.contract)
    const same = p !== undefined && relay.current !== undefined && (p.kind === 'host' ? relay.current.kind === 'host' && relay.current.impl === p.impl : relay.current.kind === 'react' && relay.current.line === p.line)
    if (same || (p === undefined && relay.current === undefined)) return
    relay.off?.()
    relay.off = undefined
    relay.current = p
    if (p === undefined) return
    const deliver = (value: unknown) => {
      if (relay.last !== undefined && JSON.stringify(relay.last.value) === JSON.stringify(value)) return
      relay.last = { value }
      for (const l of [...relay.listeners]) l(value)
    }
    relay.off = this.subscribe(p, relay.member, relay.descriptor, deliver)
    const value = this.read(p, relay.member, relay.descriptor)
    if (deliverNow) deliver(value)
    else relay.last = { value }
  }
}

/** What an integration does around React: it places a tree in a surface and reports which surfaces the user sees. */
export class FakeIntegration {
  readonly flushes: string[] = []
  /** When true, a surface's `flush` is the test renderer's real `flushSync`; otherwise it runs the update plainly. */
  realFlush = false

  constructor(private native: FakeNative) {}

  inside(id: string, node: ReactNode) {
    const flush = (this.flushOf[id] ??= <T,>(update: () => T): T => {
      this.flushes.push(id)
      return this.realFlush ? flushSync(update) : update()
    })
    return createElement(ContractSurface, { id, flush }, node)
  }
  private readonly flushOf: Record<string, <T>(update: () => T) => T> = {}

  setActive(id: string, isActive: boolean) {
    this.native.connection?.surfaceChanged(id, isActive)
  }
}
