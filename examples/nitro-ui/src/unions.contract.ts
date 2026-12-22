import type { Contract, Value } from '@gamitolab/contracts'

export type Payment = 'card' | 'cash'
export type Id = string | number
export type Label = string | number

/** The app provides it. `Id` and `Label` have the same types: in C++ they are one, and each language keeps both. */
export interface Unions extends Contract {
  change(payment: Payment): Payment
  labelOf(id: Id): Label
  /** Answers the id of a label, and nothing without one. */
  idOf(label: Label | undefined): Promise<Id | undefined>
  payment: Value<Payment>
  lastId: Value<Id | undefined>
  lastLabel: Value<Label | undefined>
}
