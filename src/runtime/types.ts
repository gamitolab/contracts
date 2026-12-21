/**
 * The public types of the React side. Names are in `names.ts`.
 */
import type { Value } from '../contract'

/** A changing value read from whoever provides it now (`shop.session`). */
export interface ValueRef<T> {
  /** The current value. Throws `ContractError` (`no-provider`) while nobody provides it. */
  get(): T
  /** Calls `listener` with each new value, following the provider when it changes. */
  addListener(listener: (value: T) => void): { remove(): void }
}

/** What consuming a contract gives: its calls, and a `ValueRef` for each `Value<T>` member. */
export type Consumer<Shape> = {
  readonly [K in keyof Shape]: Shape[K] extends Value<infer T> ? ValueRef<T> : Shape[K]
}

/** A value a module-level (or component) provider owns and changes; native listeners hear `set` at once. */
export interface ProvidedValue<T> {
  get(): T
  set(value: T): void
}

/**
 * What a React provider writes: the contract's calls, and for each `Value<T>` member either a plain value (read
 * after each commit in a component) or a `ProvidedValue<T>`.
 */
export type ProviderOf<Shape> = {
  [K in keyof Shape]: Shape[K] extends Value<infer T> ? T | ProvidedValue<T> : Shape[K]
}

export interface ProvideOptions {
  /** `false` stops answering without unmounting. Default `true`. */
  enabled?: boolean
}

/** The handle of a module-level `provide`. */
export interface Provision {
  /** Stops providing. Calling it again does nothing. */
  withdraw(): void
  setEnabled(enabled: boolean): void
}
