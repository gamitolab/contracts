import { describe, expect, test } from 'bun:test'
import { ContractError } from '../../src/index'
import { parseNativeFailure, providerFailure, toContractError } from '../../src/runtime/errors'
import { ERROR_FIELDS, REASONS, WIRE } from '../../src/runtime/names'
import { markedMessage } from './support/fakes'

const mismatch = { reason: 'contract-mismatch', contract: 'Shop', member: null, bundleHash: '436bfe5817728fdf', binaryHash: '74fafb975ec57331' }

describe('failures', () => {
  test('sync call failure parses the marked JSON: iOS and Android message shapes give the same fields', () => {
    const ios = toContractError(new Error(markedMessage('ios', 'consumeShop', mismatch, 'Contract Shop does not match.')), 'Shop', undefined)
    const android = toContractError(new Error(markedMessage('android', 'consumeShop', mismatch, 'Contract Shop does not match.')), 'Shop', undefined)
    for (const e of [ios, android]) {
      expect(e).toBeInstanceOf(ContractError)
      expect(e).toBeInstanceOf(Error)
      expect(e.reason).toBe('contract-mismatch')
      expect(e.contract).toBe('Shop')
      expect(e.member).toBeUndefined()
      expect(e.bundleHash).toBe('436bfe5817728fdf')
      expect(e.binaryHash).toBe('74fafb975ec57331')
    }
    expect(android.raw).toContain('\tat com.margelo')
    expect(ios.raw).toStartWith('consumeShop: ')
  })

  test('the Android message with a class name and a stack trace around the marker parses', () => {
    const text = markedMessage('android', 'showOrder', { reason: 'no-provider', contract: 'Orders', member: 'showOrder' })
    expect(parseNativeFailure(text)).toEqual({ reason: 'no-provider', contract: 'Orders', member: 'showOrder', bundleHash: undefined, binaryHash: undefined, message: undefined })
  })

  test('unmarked native error becomes provider-failed and raw keeps the text', () => {
    const e = toContractError(new Error('getAccessToken: Keychain locked'), 'Shop', 'getAccessToken')
    expect(e.reason).toBe('provider-failed')
    expect(e.raw).toBe('getAccessToken: Keychain locked')
    expect(e.contract).toBe('Shop')
    expect(e.member).toBe('getAccessToken')
  })

  test('an error of the app reaches React with its own words as the message, and the whole text in raw', () => {
    const failure = { reason: 'provider-failed', contract: 'Shop', member: 'openCheckout', message: 'The card was declined.' }
    for (const platform of ['ios', 'android'] as const) {
      const e = toContractError(new Error(markedMessage(platform, 'openCheckout', failure, 'The card was declined.')), 'Shop', 'openCheckout')
      expect(e.reason).toBe('provider-failed')
      expect(e.message).toBe('The card was declined.')
      expect(e.raw).toContain(WIRE.marker)
    }
  })

  test('an error of the app that a React provider lets through still says where it began', () => {
    const failure = { reason: 'provider-failed', contract: 'Shop', member: 'openCheckout', message: 'The card was declined.' }
    const fromApp = toContractError(new Error(markedMessage('ios', 'openCheckout', failure, 'The card was declined.')), 'Shop', 'openCheckout')
    expect(parseNativeFailure(providerFailure(fromApp, 'Orders', 'showOrder').message)).toMatchObject(failure)
  })

  test('a non-Error thrown value becomes provider-failed with its text', () => {
    expect(toContractError('plain', 'Shop', 'translate').raw).toBe('plain')
  })

  test('a marker with an unknown reason becomes provider-failed', () => {
    const e = toContractError(new Error(`${WIRE.marker}{"v":1,"reason":"tea-time","contract":"Shop"} x`), 'Shop', 'translate')
    expect(e.reason).toBe('provider-failed')
  })

  test('an existing ContractError passes through unchanged', () => {
    const original = new ContractError({ reason: 'no-provider', contract: 'Shop' })
    expect(toContractError(original, 'Other', 'x')).toBe(original)
  })

  test('ContractError fields follow the names module', () => {
    const e = new ContractError({ reason: 'contract-mismatch', contract: 'Shop', member: 'translate', bundleHash: 'b', binaryHash: 'n', raw: 'r' })
    const fields = e as unknown as Record<string, unknown>
    expect(fields[ERROR_FIELDS.reason]).toBe('contract-mismatch')
    expect(fields[ERROR_FIELDS.contract]).toBe('Shop')
    expect(fields[ERROR_FIELDS.member]).toBe('translate')
    expect(fields[ERROR_FIELDS.bundleHash]).toBe('b')
    expect(fields[ERROR_FIELDS.binaryHash]).toBe('n')
    expect(fields[ERROR_FIELDS.raw]).toBe('r')
    expect(e.name).toBe('ContractError')
    expect(Object.values(REASONS)).toContain(e.reason)
  })

  test('ContractError does not shadow Error.cause', () => {
    const e = toContractError(new Error(markedMessage('ios', 'consumeShop', mismatch)), 'Shop', undefined)
    expect(e.reason).toBe('contract-mismatch')
    expect(e.cause).toBeUndefined()
    expect(Object.keys(e)).not.toContain('cause')
  })

  test('an error thrown by a React provider is produced as a marked message native can parse, braces included', () => {
    const thrown = new Error('bad {json} here } {')
    const produced = providerFailure(thrown, 'Orders', 'showOrder')
    expect(produced).toBeInstanceOf(ContractError)
    expect(produced.reason).toBe('provider-failed')
    expect(produced.message).toContain(WIRE.marker)
    expect(produced.message).toContain('bad {json} here } {')
    expect(produced.cause).toBe(thrown)
    // What native does: find the marker and the flat JSON object after it.
    const match = produced.message.match(new RegExp(`${WIRE.marker}(\\{[^{}]*\\})`))
    expect(match).not.toBeNull()
    const payload = JSON.parse(match![1]!)
    expect(payload).toEqual({ v: 1, reason: 'provider-failed', contract: 'Orders', member: 'showOrder', message: 'bad {json} here } {' })
    // And back through the JS parser.
    const parsed = parseNativeFailure(produced.message)
    expect(parsed?.message).toBe('bad {json} here } {')
  })
})
