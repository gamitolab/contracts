import type { Contract, Value } from '@gamitolab/contracts'
import type { Order } from './shop.contract'

export type Summary = { id: string; lines: number }

/** React provides it, from each screen and from outside any; the app calls it. */
export interface Orders extends Contract {
  whoAnswers(): string
  summarize(order: Order): Promise<Summary>
  note(text: string): void
  /** The notes so far: shows that `note` keeps its order with later calls. */
  notes(): string[]
  /** Calls the app back before it answers. */
  greet(key: string): string
  fail(reason: string): string
  /** Makes React Native itself block the JavaScript thread on the main thread, while the app waits for this answer. */
  hopToMain(): string
  cartCount: Value<number>
}
