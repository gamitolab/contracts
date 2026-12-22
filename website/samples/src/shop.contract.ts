import type { Contract, Value } from '@gamitolab/contracts'

export type Order = { id: string; total: number }
export type Outcome = 'paid' | 'cancelled'
export type Session = { userId: string; signedIn: boolean }

/** The app provides it. React calls it. */
export interface Shop extends Contract {
  translate(key: string): string                 // answers in the same call
  openCheckout(order: Order): Promise<Outcome>   // answers later
  trackEvent(name: string): void                 // no answer
  session: Value<Session>                        // changes over time
}

/** React provides it. The app calls it. */
export interface Orders extends Contract {
  showOrder(id: string): boolean
  cartCount: Value<number>
}
