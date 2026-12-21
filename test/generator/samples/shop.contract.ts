// The main sample, with the structs it names. `Outcome.status` is a named union (rule 7 refuses inline unions).
import type { Contract, Value } from '@gamitolab/contracts'

export type Order = { id: string; total: number; items: string[] }
export type OutcomeStatus = 'paid' | 'cancelled'
export type Outcome = { status: OutcomeStatus; reference: string }
export type AnalyticsEvent = { name: string; value: number }
export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string                 // sync call
  getAccessToken(): Promise<string>              // async call
  openCheckout(order: Order): Promise<Outcome>   // late result = the call's own result
  trackEvent(event: AnalyticsEvent): void        // fire and forget
  session: Value<Session>                        // changing value
}
