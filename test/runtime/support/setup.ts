import { Component, createElement as h, type ReactNode } from 'react'
import { resetRuntimeState } from '../../../src/runtime/state'
import { FakeIntegration, FakeNative, HostValue } from './fakes'

export { HostValue }

export type Session = { userId: string; signedIn: boolean }

/** Host provides, React consumes (the `Shop` sample, reduced). */
export interface ShopShape {
  translate(key: string): string
  getAccessToken(): Promise<string>
  trackEvent(name: string): void
  session: import('../../../src/contract').Value<Session>
}

/** React provides, the host consumes (the `Orders` sample with a value added). */
export interface OrdersShape {
  showOrder(id: string): boolean
  loadOrder(id: string): Promise<string>
  logOrder(id: string): void
  status: import('../../../src/contract').Value<string>
}

export const SHOP = {
  name: 'Shop',
  binaryHash: 'aaaa',
  members: {
    translate: { kind: 'sync' },
    getAccessToken: { kind: 'promise' },
    trackEvent: { kind: 'void' },
    session: { kind: 'value', get: 'getSession', listen: 'addOnSessionChangedListener' },
  },
} as const

export const ORDERS = {
  name: 'Orders',
  binaryHash: 'bbbb',
  members: {
    showOrder: { kind: 'sync' },
    loadOrder: { kind: 'promise' },
    logOrder: { kind: 'void' },
    status: { kind: 'value', get: 'getStatus', listen: 'addOnStatusChangedListener' },
  },
} as const

/** Each test file registers it with its own `afterEach` (a shared module's hooks would only attach to the first file that loads it). */
export function teardown() {
  resetRuntimeState()
}

/** Fresh fakes and a fresh JavaScript runtime. */
export function setup() {
  resetRuntimeState()
  const native = new FakeNative()
  const integration = new FakeIntegration(native)
  const shop = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } })
  const orders = native.token<OrdersShape>({ ...ORDERS, members: { ...ORDERS.members } })
  return { native, integration, shop, orders }
}

/** A host implementation of `Shop` in wire shape (what the fake hybrid calls). */
export function hostShop(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    translate: (key: string) => `t:${key}`,
    getAccessToken: async () => 'token',
    trackEvent: () => {},
    session: new HostValue<Session>({ userId: 'u1', signedIn: true }),
    ...overrides,
  }
}

/** Catches what a child throws during render or in a layout effect, and shows it. */
export class Boundary extends Component<{ children: ReactNode; onError?: (error: unknown) => void }, { error: unknown }> {
  override state = { error: undefined as unknown }
  static getDerivedStateFromError(error: unknown) {
    return { error }
  }
  override componentDidCatch(error: unknown) {
    this.props.onError?.(error)
  }
  override render() {
    return this.state.error === undefined ? this.props.children : h('text', null, 'failed')
  }
}
