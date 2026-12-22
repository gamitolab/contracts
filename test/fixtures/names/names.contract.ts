import type { Contract, Value } from '@gamitolab/contracts'

export type Slip = { id: string }

/** The generated code has things of its own with these names. A contract can use them too. */
export interface Names extends Contract {
  ask(target: string, consumer: string, provider: string, js: string, answer: Slip, it: Slip, value: string, promise: string, answerArg: string): Slip
  askLater(target: string, consumer: string, provider: string, js: string, answer: Slip, it: Slip, value: string, promise: string, answerArg: string): Promise<Slip>
  tell(target: string, consumer: string, provider: string, js: string, answer: Slip, it: Slip, value: string, promise: string, answerArg: string): void
  target: Value<Slip>
  consumer: Value<Slip>
}
