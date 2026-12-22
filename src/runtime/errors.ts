/**
 * Failures: the typed `ContractError`, the parser of the marked-JSON payload native puts
 * in its error messages, and the marked message produced for errors thrown by React providers.
 */
import { ERROR_FIELDS, PUBLIC_API, REASONS, WIRE, type ContractFailureReason } from './names'

const F = ERROR_FIELDS

export interface ContractErrorInit {
  reason: ContractFailureReason
  contract: string
  member?: string | undefined
  bundleHash?: string | undefined
  binaryHash?: string | undefined
  raw?: string | undefined
}

/**
 * The library's typed error. Thrown by consumer calls (rejected for Promise members), by the hooks and by
 * `provide`. The cause is `reason`, never the standard `Error.cause`, which the library leaves alone.
 */
export class ContractError extends Error {
  declare readonly [F.reason]: ContractFailureReason
  declare readonly [F.contract]: string
  declare readonly [F.member]: string | undefined
  /** The hash the bundle was built with (`contract-mismatch` only). */
  declare readonly [F.bundleHash]: string | undefined
  /** The hash the binary was built with (`contract-mismatch` only). */
  declare readonly [F.binaryHash]: string | undefined
  /** The message as it crossed the bridge, when the failure came from native. */
  declare readonly [F.raw]: string | undefined

  constructor(init: ContractErrorInit, message?: string, options?: { cause?: unknown }) {
    super(message ?? describe(init), options)
    this.name = PUBLIC_API.error
    const fields: Record<string, unknown> = {
      [F.reason]: init.reason,
      [F.contract]: init.contract,
      [F.member]: init.member,
      [F.bundleHash]: init.bundleHash,
      [F.binaryHash]: init.binaryHash,
      [F.raw]: init.raw,
    }
    for (const [key, value] of Object.entries(fields)) Object.defineProperty(this, key, { value, enumerable: true })
  }
}

function describe(init: ContractErrorInit): string {
  const where = init.member === undefined ? init.contract : `${init.contract}.${init.member}`
  switch (init.reason) {
    case REASONS.noProvider:
      return `Nobody provides ${where}.`
    case REASONS.notProvidedHere:
      return `The addressed screen does not provide ${where}.`
    case REASONS.contractMismatch:
      return `Contract ${init.contract} does not match: bundle ${init.bundleHash ?? '?'}, binary ${init.binaryHash ?? '?'}. Rebuild the one that is out of date.`
    case REASONS.runtimeGone:
      return `The runtime that served ${where} is gone.`
    case REASONS.wrongThread:
      return `${where} was called synchronously off the main thread.`
    case REASONS.timedOut:
      return `${where} was not answered in time by the other thread.`
    case REASONS.unknownContract:
      return `The binary does not know contract ${init.contract}: regenerate and rebuild the native side.`
    default:
      return `The provider of ${where} failed${init.raw === undefined ? '.' : `: ${init.raw}`}`
  }
}

const REASON_VALUES: readonly string[] = Object.values(REASONS)
const MARKED = new RegExp(`${WIRE.marker.replace(/[-]/g, '\\-')}(\\{[^{}]*\\})`)

export interface NativeFailure {
  reason: ContractFailureReason
  contract: string | undefined
  member: string | undefined
  bundleHash: string | undefined
  binaryHash: string | undefined
  message: string | undefined
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

/**
 * Finds the marker and the flat JSON object after it anywhere in `raw`, whatever surrounds it (the member name
 * Nitro prefixes on iOS, the exception class and stack trace Android adds). `undefined` when there is none or it
 * does not parse. An unknown reason reads as `provider-failed`.
 */
export function parseNativeFailure(raw: string): NativeFailure | undefined {
  const match = MARKED.exec(raw)
  if (match === null) return undefined
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(match[1]!) as Record<string, unknown>
  } catch {
    return undefined
  }
  const K = WIRE.keys
  const reason = text(payload[K.reason])
  return {
    reason: reason !== undefined && REASON_VALUES.includes(reason) ? (reason as ContractFailureReason) : REASONS.providerFailed,
    contract: text(payload[K.contract]),
    member: text(payload[K.member]),
    bundleHash: text(payload[K.bundleHash]),
    binaryHash: text(payload[K.binaryHash]),
    message: text(payload[K.message]),
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Any error that crossed from native (or was thrown on the way) as a `ContractError`. */
export function toContractError(error: unknown, contract: string, member: string | undefined): ContractError {
  if (error instanceof ContractError) return error
  const raw = messageOf(error)
  const parsed = parseNativeFailure(raw)
  if (parsed === undefined) return new ContractError({ reason: REASONS.providerFailed, contract, member, raw })
  const init: ContractErrorInit = {
    reason: parsed.reason,
    contract: parsed.contract ?? contract,
    member: parsed.member ?? member,
    bundleHash: parsed.bundleHash,
    binaryHash: parsed.binaryHash,
    raw,
  }
  // What the provider said, in its own words, as Swift and Kotlin have it. Only this reason comes with a message.
  return new ContractError(init, parsed.message)
}

/** A flat JSON object whose string values cannot contain a brace, so `\{[^{}]*\}` finds all of it. */
function encodePayload(payload: Record<string, string | number | null>): string {
  const json = JSON.stringify(payload)
  return `{${json.slice(1, -1).replace(/[{}]/g, (c) => (c === '{' ? '\\u007b' : '\\u007d'))}}`
}

/**
 * What a React provider's throw (or rejection) becomes before it crosses to native: a `ContractError`
 * `provider-failed` whose message carries the marked payload with the original message, then that message in
 * plain words. Native that does not parse still has the words (`providerFailed(message:)`); the
 * original error stays reachable as the standard `cause`.
 */
export function providerFailure(error: unknown, contract: string, member: string): ContractError {
  if (error instanceof ContractError && error.reason === REASONS.providerFailed) {
    if (error.message.includes(WIRE.marker)) return error
    // A failure of the app that the provider let through: it keeps saying where it began.
    contract = error.contract
    member = error.member ?? member
  }
  const original = messageOf(error)
  const K = WIRE.keys
  const payload = encodePayload({ [K.version]: WIRE.version, [K.reason]: REASONS.providerFailed, [K.contract]: contract, [K.member]: member, [K.message]: original })
  return new ContractError({ reason: REASONS.providerFailed, contract, member, raw: original }, `${WIRE.marker}${payload} ${original}`, { cause: error })
}
