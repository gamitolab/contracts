import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { readContracts } from '../../src/generator/reader'

const samples = (name: string) => join(import.meta.dir, 'samples', name)
const files = ['shop', 'orders', 'back-handler', 'loyalty'].map((name) => samples(`${name}.contract.ts`))

describe('the four sample contracts', () => {
  const { model, diagnostics } = readContracts(files)

  test('read without a diagnostic', () => {
    expect(diagnostics).toEqual([])
    expect(model.contracts.map((c) => c.name)).toEqual(['Shop', 'Orders', 'BackHandler', 'Loyalty'])
  })

  test('Shop: one member of each kind, decided by the return type', () => {
    const shop = model.contracts[0]!
    expect(shop.members.map((m) => [m.name, m.kind])).toEqual([
      ['translate', 'syncCall'],
      ['getAccessToken', 'promiseCall'],
      ['openCheckout', 'promiseCall'],
      ['trackEvent', 'voidCall'],
      ['session', 'value'],
    ])
    const [translate, getAccessToken, openCheckout, trackEvent, session] = shop.members
    expect(translate).toMatchObject({
      parameters: [{ name: 'key', type: { kind: 'string' }, questionToken: false }],
      result: { kind: 'string' },
    })
    expect(getAccessToken).toMatchObject({ parameters: [], result: { kind: 'string' } })
    expect(openCheckout).toMatchObject({
      parameters: [{ name: 'order', type: { kind: 'named', name: 'Order' } }],
      result: { kind: 'named', name: 'Outcome' },
    })
    expect(trackEvent).toMatchObject({ parameters: [{ name: 'event', type: { kind: 'named', name: 'AnalyticsEvent' } }] })
    expect(session).toMatchObject({ type: { kind: 'named', name: 'Session' } })
  })

  test('Shop: its named types, in order of first use', () => {
    const shop = model.contracts[0]!
    expect(shop.types.map((t) => [t.name, t.kind])).toEqual([
      ['Order', 'struct'],
      ['Outcome', 'struct'],
      ['OutcomeStatus', 'stringEnum'],
      ['AnalyticsEvent', 'struct'],
      ['Session', 'struct'],
    ])
    const [order, outcome, status] = shop.types
    expect(order).toMatchObject({
      fields: [
        { name: 'id', type: { kind: 'string' }, questionToken: false },
        { name: 'total', type: { kind: 'number' } },
        { name: 'items', type: { kind: 'array', element: { kind: 'string' } } },
      ],
    })
    expect(outcome).toMatchObject({ fields: [{ name: 'status', type: { kind: 'named', name: 'OutcomeStatus' } }, { name: 'reference' }] })
    expect(status).toMatchObject({ values: ['paid', 'cancelled'] })
  })

  test('source locations point into the sample files', () => {
    const shop = model.contracts[0]!
    expect(shop.location).toEqual({ file: files[0]!, line: 10, column: 18 })
    expect(shop.members[0]!.location).toEqual({ file: files[0]!, line: 11, column: 3 })
    expect(shop.types[0]!.location).toEqual({ file: files[0]!, line: 4, column: 13 })
  })

  test('Orders, BackHandler and Loyalty', () => {
    const [, orders, back, loyalty] = model.contracts
    expect(orders!.members).toMatchObject([{ kind: 'syncCall', name: 'showOrder', result: { kind: 'boolean' } }])
    expect(back!.members).toMatchObject([{ kind: 'syncCall', name: 'handleBack', parameters: [], result: { kind: 'boolean' } }])
    expect(loyalty!.members).toMatchObject([
      { kind: 'value', name: 'points', type: { kind: 'number' } },
      { kind: 'promiseCall', name: 'redeem', result: { kind: 'void' } },
    ])
    expect(model.types.map((t) => t.name)).toEqual(['Order', 'Outcome', 'OutcomeStatus', 'AnalyticsEvent', 'Session'])
  })

  test('the model is plain data: a JSON round trip keeps it', () => {
    expect(JSON.parse(JSON.stringify(model))).toEqual(model)
  })
})
