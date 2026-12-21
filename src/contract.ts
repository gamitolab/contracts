/**
 * The contract vocabulary: the only names a `*.contract.ts` file imports from this package.
 *
 * A contract is a plain TypeScript interface that extends `Contract`. The return type of each member decides its
 * kind: a value (sync call), a `Promise` (async call), `void` (call without an answer), or a property typed
 * `Value<T>` (a value that can change). Nothing here is a Nitro type.
 *
 * Every public name of the
 * vocabulary lives in this file; the generator recognises them through `VOCABULARY` in `generator/names.ts`.
 */

/** Marks an interface as a contract. It carries no scope, no side and no props. */
export interface Contract {}

declare const valueBrand: unique symbol

/** A changing value: `session: Value<Session>` is a member of kind "value". */
export type Value<T> = { readonly [valueBrand]: T }

declare const int64Brand: unique symbol
declare const uint64Brand: unique symbol

/** A signed 64-bit integer. A plain `number` is a double; a bare `bigint` does not say its signedness. */
export type Int64 = bigint & { readonly [int64Brand]: true }

/** An unsigned 64-bit integer. */
export type UInt64 = bigint & { readonly [uint64Brand]: true }
