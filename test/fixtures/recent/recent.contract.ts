// The types that Nitro 1.0 builds and Nitro 0.37 does not (`src/generator/emit/limits037.ts`).
import type { Contract, UInt64, Value } from '@gamitolab/contracts'

export type Mode = 'flat' | '3d'
export type Key = string | UInt64
export type Board = {
  mode: Mode
  key: Key
  flags: boolean[]
  ids: UInt64[]
  scores: Record<string, number[]>
}

export interface Recent extends Contract {
  exchange(board: Board): Board
  flags(on: boolean[]): boolean[]
  ids(ids: UInt64[], byName: Record<string, UInt64>): UInt64[]
  scores(scores: Record<string, number[]>): Record<string, string[]>
  find(key: Key, other?: Key): Key | undefined
  grid(): Promise<string[][][]>
  groups(): Promise<Record<string, Record<string, string>>>
  current: Value<boolean[]>
  last: Value<Key>
}
