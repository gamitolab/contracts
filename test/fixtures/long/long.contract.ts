// React-provided members whose direct signature would make nitrogen's Swift file name pass 255 bytes
// (ENAMETOOLONG). With the generated argument struct nitrogen generates it.
import type { Contract } from '@gamitolab/contracts'

export type Kind = 'in-store' | 'home'
export type Amount = string | number
export type Item = { label: string }

export interface Lengthy extends Contract {
  options(note?: string, amount?: Amount, kind?: Kind): Kind | undefined
  everything(item: Item, items: Item[], byName: Record<string, Item>): Item
}
