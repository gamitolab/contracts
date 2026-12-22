// Unions of types. Nitrogen puts the cases in an order of its own, so they are declared here in both orders. It also
// names an optional one after what it read before, so `Analytics` only takes one as a parameter and `Unions` has them
// everywhere. And `Id`, `Price` and `Label` have the same types, so they are one type in C++.
import type { Contract, Int64, Value } from '@gamitolab/contracts'

export type Property = string | number | boolean
export type Id = string | number
export type TextOrFlag = string | boolean
export type FlagOrText = boolean | string
export type NumberOrText = number | string
export type Key = number | Int64
export type Price = string | number
export type Label = string | number
export type Content = string | ArrayBuffer
export type Anything = ArrayBuffer | string | Int64 | number | boolean

export type Setting = { value: Anything; previous?: Anything; next: Anything | undefined; key: Key }

export type Product = { id: Id; price?: Price; labels: Label[] }

export interface Analytics extends Contract {
  track(event: string, property: Property | undefined): void
  screen: Value<Id>
}

export interface Unions extends Contract {
  both(value: Anything, previous?: Anything): Anything
  find(value: Anything | undefined): Anything | undefined
  later(value: Anything): Promise<Anything>
  maybeLater(value?: Anything): Promise<Anything | undefined>
  tell(value: Anything): void
  exchange(setting: Setting): Setting
  lists(values: Property[], byName: Record<string, Property>): Property[]
  flag(value: TextOrFlag): FlagOrText
  text(value: NumberOrText | undefined): NumberOrText
  load(name: string): Promise<Content>
  current: Value<Anything>
  maybe: Value<Anything | undefined>
  price(of: Id, was?: Price): Promise<Price>
  product(id: Id | undefined): Product
  label: Value<Label>
  lastPrice: Value<Price | undefined>
}
