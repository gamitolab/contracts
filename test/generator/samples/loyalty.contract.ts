import type { Contract, Value } from '@gamitolab/contracts'

export interface Loyalty extends Contract {
  points: Value<number>
  redeem(code: string): Promise<void>
}
