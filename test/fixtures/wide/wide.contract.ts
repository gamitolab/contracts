// Every shape the reader accepts, in every position the emitters treat differently. Members keep few parameters:
// nitrogen names a Swift file after each React-provided signature and fails past 255 bytes.
import type { Contract, Int64, UInt64, Value } from '@gamitolab/contracts'
import type { Money } from './extra.contract'

export type Kind = 'in-store' | 'home delivery' | '3d' | 'class'
export enum Level {
  Low = 0,
  High = 5,
}
export type Amount = string | number
export type Flag = boolean | Int64
export type Blob = { bytes: ArrayBuffer; tag?: string }
export type Item = {
  label: string
  count: number
  big: Int64
  ubig: UInt64
  flags: boolean[]
  bigs: Int64[]
  ubigs: UInt64[]
  scores: Record<string, number[]>
  kind: Kind
  level: Level
  amount: Amount
  maybeAmount?: Amount
  maybeKind: Kind | undefined
  amountOrNothing: Amount | undefined
  blob: Blob
  price: Money
  nested: Blob[]
}

export interface Wide extends Contract {
  everything(item: Item, items: Item[]): Item
  byName(items: Record<string, Item>): Record<string, Item>
  options(note?: string, amount?: Amount): boolean
  optionalKindParameter(kind?: Kind): void
  optionalResult(): Amount | undefined
  optionalKind(): Kind | undefined
  bytes(data: ArrayBuffer): ArrayBuffer
  numbers(a: number[], b: Int64[], c: UInt64[]): Record<string, boolean>
  later(level: Level): Promise<Amount | undefined>
  laterItems(): Promise<Item[]>
  nothing(): Promise<void>
  fire(flag: Flag, amount: Amount | undefined): void
  current: Value<Item>
  maybe: Value<Amount | undefined>
  count: Value<number>
  attachment: Value<Blob | undefined>
}
