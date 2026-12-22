import type { Contract, Value } from '@gamitolab/contracts'

export type Order = { id: string; total: number; items: string[] }
export type Quote = { subtotal: number; tax: number }
export type Session = { userId: string; signedIn: boolean }

/** The app provides it; React calls it. */
export interface Shop extends Contract {
  translate(key: string): string
  quote(order: Order): Quote
  getAccessToken(): Promise<string>
  trackEvent(name: string): void
  /** How many events the app has seen: shows that `trackEvent` keeps its order with later calls. */
  eventCount(): number
  failLater(reason: string): Promise<string>
  /** Takes a second: the runtime that asked has ended by the time the app answers. */
  slow(): Promise<string>
  /** The sum of the bytes. JavaScript owns the buffer, so only its thread may read it. */
  sum(bytes: ArrayBuffer): number
  /** The same without an answer. `received` is the sum of all that came. */
  upload(bytes: ArrayBuffer): void
  received(): number
  /** The bytes 0, 1, 2, … */
  file(size: number): Promise<ArrayBuffer>
  session: Value<Session>
}

/** The app provides it; React reports the checks it runs. */
export interface Results extends Contract {
  report(check: string, passed: boolean, detail: string): void
  /** React is on screen and its own checks are done. */
  ready(screen: string): void
}
