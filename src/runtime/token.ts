/**
 * What the generated code and native give the JS runtime, as small interfaces. The runtime imports neither Nitro nor
 * a framework: the generated token brings the one, the entry of each framework the other, and tests bring fakes.
 */

/** How a member of a contract is called; one entry per member of a generated token. */
export type MemberDescriptor = { kind: 'sync' | 'promise' | 'void' } | { kind: 'value'; get: string; listen: string }

/** The handle native returns for a provider registered from JS (a hybrid object). */
export interface Registration {
  setEnabled(enabled: boolean): void
  withdraw(): void
}

/** Returned by a value listener registration on the wire. */
export interface WireSubscription {
  remove(): void
}

/**
 * The generated token of a contract. `Shape` is the contract interface, `Hybrid` the host-provided hybrid object
 * `consume` returns, `Functions` the struct of functions JS hands to `provide`, keyed by member name (value members
 * by their `get` and `listen` names). For a member that crosses in a generated struct, the token's own `provide`
 * packs and unpacks, so the runtime always passes the contract's own parameter list.
 *
 * `consume` and `provide` carry the hash the bundle was built with. Native compares it with the binary's.
 */
export interface ContractToken<Shape, Hybrid, Functions> {
  readonly name: string
  readonly hash: string
  readonly members: { readonly [K in keyof Shape]: MemberDescriptor }
  /** Whether the binary has this contract's statics. */
  known(): boolean
  /**
   * Says hello to native, once per JavaScript runtime. Native calls `drain` when it wants something from a JavaScript
   * thread of its own, and `surfaceChanged` when the user starts or stops seeing a surface.
   */
  connect(drain: () => void, surfaceChanged: (id: string, isActive: boolean) => void): void
  /** Runs what native asked for, on this thread. */
  drain(): void
  consume(hash: string): Hybrid
  provide(hash: string, functions: Functions, scope: string | undefined, enabled: boolean): Registration
}
