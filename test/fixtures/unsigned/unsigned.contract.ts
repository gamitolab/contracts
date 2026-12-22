// `UInt64` in every position that both lines of Nitro build. Nitro 0.37 keeps it as a `Long` in a Kotlin struct, and
// as a `ULong` everywhere else.
import type { Contract, UInt64, Value } from '@gamitolab/contracts'

export type Ticket = { id: UInt64; previous?: UInt64; next: UInt64 | undefined }

export interface Unsigned extends Contract {
  both(id: UInt64, previous?: UInt64): UInt64
  find(id: UInt64 | undefined): UInt64 | undefined
  later(id: UInt64): Promise<UInt64>
  maybeLater(): Promise<UInt64 | undefined>
  tell(id: UInt64): void
  exchange(ticket: Ticket): Ticket
  last: Value<UInt64>
  current: Value<UInt64 | undefined>
}
