// The return side and the host-provided direction. A long result alone, a Promise of a long type and one long
// parameter (React provides: result and argument structs); a value and a Promise result of a long type (the
// host provides: nitrogen names a file after a callback or a Promise type there too), and deeper nesting (to
// check the file-name prediction against nitrogen).
import type { Contract, Value } from '@gamitolab/contracts'

export type Kind = 'in-store' | 'home'
export type Amount = string | number
export type Item = { label: string }

export interface Returns extends Contract {
  deep(): Record<string, Item[]> | undefined
  later(): Promise<Record<string, Item[]> | undefined>
  lonely(byKind: Record<string, Kind[]> | undefined): void
  pick(note: string): Amount | undefined
  shelf: Value<Record<string, Item[]> | undefined>
  nested(): Promise<Record<string, Record<string, Item[]>[]>>
  grid(rows: Item[][], kinds: Kind[][]): Item[][]
  sparse(): Promise<Item[][] | undefined>
}
