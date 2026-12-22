/**
 * Consume. A consumer never stores a provider: every call goes through
 * the hybrid object native returns, whose calls resolve at call time, so a reference follows the current provider.
 * One consumer per contract per runtime, cached by contract name (a hot update re-creates the token object).
 */
import { ContractError, toContractError } from './errors'
import { REASONS } from './names'
import { runtimeState } from './state'
import type { ContractToken, WireSubscription } from './token'
import type { Consumer, ValueRef } from './types'

// biome-ignore lint: tokens are generic over the generated hybrid and functions types, which the runtime never reads.
type AnyToken<Shape> = ContractToken<Shape, any, any>
type Hybrid = Record<string, (...args: unknown[]) => unknown>

/** The typed reference to whoever provides `token`'s contract now, for code outside components. */
export function consume<Shape>(token: AnyToken<Shape>): Consumer<Shape> {
  const state = runtimeState
  const cached = state.consumers.get(token.name)
  if (cached !== undefined && cached.hash === token.hash) return cached.consumer as Consumer<Shape>
  const consumer = buildConsumer(token, lookUp(token))
  state.consumers.set(token.name, { hash: token.hash, consumer })
  return consumer
}

/** The same reference as `consume`, for components: identical on every render and in every component. */
export function useContract<Shape>(token: AnyToken<Shape>): Consumer<Shape> {
  return consume(token)
}

function lookUp<Shape>(token: AnyToken<Shape>): Hybrid {
  if (typeof token.consume !== 'function' || !token.known()) throw unknownContract(token.name, undefined)
  try {
    runtimeState.connect(token)
    return token.consume(token.hash) as Hybrid
  } catch (error) {
    // The generated token calls the registry's static; when the binary has no such static the call is a
    // TypeError, never a marked failure (it is reported as `unknown-contract`).
    if (error instanceof TypeError) throw unknownContract(token.name, error.message)
    throw toContractError(error, token.name, undefined)
  }
}

export function unknownContract(contract: string, raw: string | undefined) {
  return new ContractError({ reason: REASONS.unknownContract, contract, raw })
}

function buildConsumer<Shape>(token: AnyToken<Shape>, hybrid: Hybrid): Consumer<Shape> {
  const contract = token.name
  const consumer: Record<string, unknown> = {}
  for (const [member, d] of Object.entries(token.members) as [string, (typeof token.members)[keyof Shape]][]) {
    const call = <T>(fn: () => T): T => {
      try {
        return fn()
      } catch (error) {
        throw toContractError(error, contract, member)
      }
    }
    switch (d.kind) {
      case 'sync':
      case 'void':
        consumer[member] = (...args: unknown[]) => call(() => hybrid[member]!(...args))
        break
      case 'promise':
        // A Promise member never throws synchronously; every failure is a rejection with ContractError.
        consumer[member] = (...args: unknown[]) => {
          try {
            return Promise.resolve(call(() => hybrid[member]!(...args))).catch((error: unknown) => {
              throw toContractError(error, contract, member)
            })
          } catch (error) {
            return Promise.reject(error)
          }
        }
        break
      case 'value': {
        const ref: ValueRef<unknown> = {
          get: () => call(() => hybrid[d.get]!()),
          addListener: (listener) => {
            let removed = false
            // A change can already be on its way, in JavaScript's queue, when the listener is removed.
            const sub = call(() => hybrid[d.listen]!((value: unknown) => void (removed || listener(value)))) as WireSubscription
            return {
              remove: () => {
                if (removed) return
                removed = true
                sub.remove()
              },
            }
          },
        }
        consumer[member] = Object.freeze(ref)
        break
      }
    }
  }
  return Object.freeze(consumer) as Consumer<Shape>
}
