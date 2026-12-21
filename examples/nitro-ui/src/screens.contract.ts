import type { Contract, Value } from '@gamitolab/contracts'

/** The app provides it: the screens that are open, the first one at the bottom. React renders each one. */
export interface Screens extends Contract {
  stack: Value<string[]>
}

/** React provides it: what the app asks Nitro UI for. */
export interface Framework extends Contract {
  reload(): void
}
