import type { Contract, Value } from '@gamitolab/contracts'
import type { Order } from './shop.contract'
import type { Id, Label } from './unions.contract'

export type Summary = { id: string; lines: number }

/** React provides it, from each screen and from outside any; the app calls it. */
export interface Orders extends Contract {
  whoAnswers(): string
  summarize(order: Order): Promise<Summary>
  /** The label, or the id when there is none. */
  describe(id: Id, label?: Label): Promise<Label>
  note(text: string): void
  /** The notes so far: shows that `note` keeps its order with later calls. */
  notes(): string[]
  /** Calls the app back before it answers. */
  greet(key: string): string
  fail(reason: string): string
  /** Makes React Native itself block the JavaScript thread on the main thread, while the app waits for this answer. */
  hopToMain(): string
  /** How often the screen has rendered. */
  renders(): number
  /** The bytes 0, 1, 2, … in a buffer of JavaScript. */
  receipt(size: number): Promise<ArrayBuffer>
  reversed(bytes: ArrayBuffer): ArrayBuffer
  /** Tells the app about an event, then answers: the event comes first. */
  announce(event: string): string
  /** Never answers: the app waits for it when React Native reloads. */
  never(): Promise<string>
  /** Asks the app for `slow` and does not wait. */
  askSlow(): void
  cartCount: Value<number>
}
