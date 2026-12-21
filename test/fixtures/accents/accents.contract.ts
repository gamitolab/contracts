// Non-ASCII string-literal values. Nitrogen accepts them; the Swift cases are `caf`, `ok`, `ber` and the
// Kotlin entries `CAF_`, `OK`, `_BER` (the validator predicts the same names). Values that would share a Swift case
// or a Kotlin entry are refused (`ENUM_CASE_COLLISION`).
import type { Contract } from '@gamitolab/contracts'

export type Mode = 'café' | 'ok' | 'über'

export interface Accents extends Contract {
  pick(mode: Mode): Mode
  later(mode: Mode): Promise<Mode>
}
