import { describe, expect, test } from 'bun:test'
import { CANONICAL_FORM, canonicalForm, hashContract } from '../../src/generator/index'
import { readContracts } from '../../src/generator/reader'

const BASE = `import type { Contract, Value } from '@gamitolab/contracts'

export type Order = { id: string; total: number; items: string[] }
export type OutcomeStatus = 'paid' | 'cancelled'
export type Outcome = { status: OutcomeStatus; reference: string }
export type AnalyticsEvent = { name: string; value: number }
export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string
  getAccessToken(): Promise<string>
  openCheckout(order: Order): Promise<Outcome>
  trackEvent(event: AnalyticsEvent): void
  session: Value<Session>
}
`

function shop(text: string, path = '/virtual/shop.contract.ts', extra: { path: string; text: string }[] = []) {
  const { model, diagnostics } = readContracts([{ path, text }, ...extra])
  expect(diagnostics).toEqual([])
  return model.contracts.find((c) => c.name === 'Shop' || c.name === 'Store')!
}

const hashOf = (text: string, path?: string, extra?: { path: string; text: string }[]) => hashContract(shop(text, path, extra))

function edit(from: string, to: string, text = BASE): string {
  expect(text).toContain(from)
  return text.replace(from, to)
}

describe('canonical form', () => {
  test('is pinned for the Shop sample', () => {
    expect(canonicalForm(shop(BASE))).toBe(
      [
        '@gamitolab/contracts canonical form 1',
        'contract Shop',
        'translate(key:string):string',
        'getAccessToken():Promise<string>',
        'openCheckout(order:Order=struct{id:string,total:number,items:string[]}):Promise<Outcome=struct{status:OutcomeStatus=enum("paid"|"cancelled"),reference:string}>',
        'trackEvent(event:AnalyticsEvent=struct{name:string,value:number}):void',
        'session:Value<Session=struct{userId:string,signedIn:boolean}>',
      ].join('\n'),
    )
  })

  test('the hash is the full SHA-256 of the canonical form, lower-case hex, no truncation', () => {
    const hash = hashOf(BASE)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    const expected = new Bun.CryptoHasher('sha256').update(canonicalForm(shop(BASE))).digest('hex')
    expect(hash).toBe(expected)
  })

  test('the Shop hash is pinned', () => {
    expect(hashOf(BASE)).toBe('88b22eb763881ecffb3a0caf6df131ed6a74a2b69d1e740580a5cdf6c3547a35')
  })

  test('the constant says what the form keeps', () => {
    expect(CANONICAL_FORM).toEqual({ version: 1, memberOrder: 'declaration', parameterNames: true })
  })
})

describe('edits that do not change the hash', () => {
  const base = () => hashOf(BASE)
  const same: [string, string][] = [
    ['a comment changed or added', edit('  translate(key: string): string', '  // looks a key up\n  translate(key: string): string /* sync */')],
    ['whitespace and line breaks', edit('openCheckout(order: Order): Promise<Outcome>', 'openCheckout(\n    order:   Order,\n  ):   Promise< Outcome >')],
    ['semicolons and trailing separators', edit('{ id: string; total: number; items: string[] }', '{ id: string, total: number, items: string[], }')],
    ['CRLF line endings', BASE.replace(/\n/g, '\r\n')],
    ['lines shifted down', '\n\n\n' + BASE],
    ['quotes of a string literal', edit("'paid' | 'cancelled'", '"paid" | "cancelled"')],
    ['a struct declared as an interface instead of a type', edit('export type Order = { id: string; total: number; items: string[] }', 'export interface Order { id: string; total: number; items: string[] }')],
    ['parentheses around a type', edit('items: string[]', 'items: (string)[]')],
    ['readonly on a value or a field', edit('session: Value<Session>', 'readonly session: Value<Session>')],
    ['the order of the type declarations in the file', edit("export type Order = { id: string; total: number; items: string[] }\n", '', BASE) + 'export type Order = { id: string; total: number; items: string[] }\n'],
    ['an unused type added', BASE + 'export type Unused = { a: string }\n'],
  ]
  for (const [name, text] of same) {
    test(name, () => expect(hashOf(text)).toBe(base()))
  }

  test('the file is moved or renamed', () => {
    expect(hashOf(BASE, '/elsewhere/deep/store.contract.ts')).toBe(base())
  })

  test('a struct imported from another file instead of declared here', () => {
    const text = edit("export type Order = { id: string; total: number; items: string[] }\n", "import type { Order } from './order'\n")
    expect(hashOf(text, undefined, [{ path: '/virtual/order.ts', text: 'export type Order = { id: string; total: number; items: string[] }\n' }])).toBe(base())
  })
})

describe('edits that change the hash', () => {
  const base = () => hashOf(BASE)
  const changed: [string, string][] = [
    ['a parameter type', edit('translate(key: string)', 'translate(key: number)')],
    ['a return type', edit('trackEvent(event: AnalyticsEvent): void', 'trackEvent(event: AnalyticsEvent): boolean')],
    ['sync call to Promise call', edit('translate(key: string): string', 'translate(key: string): Promise<string>')],
    ['an added member', edit('  session: Value<Session>\n', '  session: Value<Session>\n  applyCoupon(code: string): Promise<boolean>\n')],
    ['a removed member', edit('  trackEvent(event: AnalyticsEvent): void\n', '')],
    ['a renamed member', edit('translate(key', 'translateKey(key')],
    ['members reordered', edit('  translate(key: string): string\n  getAccessToken(): Promise<string>\n', '  getAccessToken(): Promise<string>\n  translate(key: string): string\n')],
    ['a renamed parameter', edit('translate(key: string)', 'translate(text: string)')],
    ['a parameter made optional', edit('translate(key: string)', 'translate(key?: string)')],
    ['a parameter made optional by `| undefined` instead of `?`', edit('translate(key: string)', 'translate(key: string | undefined)')],
    ['a struct field added', edit('{ id: string; total: number; items: string[] }', '{ id: string; total: number; items: string[]; note: string }')],
    ['a struct field renamed', edit('reference: string', 'ref: string')],
    ['a struct field type changed', edit('total: number', 'total: string')],
    ['struct fields reordered', edit('{ id: string; total: number; items: string[] }', '{ total: number; id: string; items: string[] }')],
    ['a struct field made optional', edit('signedIn: boolean', 'signedIn?: boolean')],
    ['a struct renamed', edit('Session', 'UserSession').replace('Value<Session>', 'Value<UserSession>')],
    ['an enum case added', edit("'paid' | 'cancelled'", "'paid' | 'cancelled' | 'pending'")],
    ['enum cases reordered', edit("'paid' | 'cancelled'", "'cancelled' | 'paid'")],
    ['a value type changed', edit('session: Value<Session>', 'session: Value<Session | undefined>')],
  ]
  for (const [name, text] of changed) {
    test(name, () => expect(hashOf(text)).not.toBe(base()))
  }

  test('the contract renamed', () => {
    expect(hashOf(edit('interface Shop extends', 'interface Store extends'))).not.toBe(base())
  })
})

describe('the constant decides member order and parameter names', () => {
  const loose = { ...CANONICAL_FORM, memberOrder: 'name', parameterNames: false } as const
  test('with the looser setting a reorder and a parameter rename keep the hash', () => {
    const reordered = edit('  translate(key: string): string\n  getAccessToken(): Promise<string>\n', '  getAccessToken(): Promise<string>\n  translate(text: string): string\n')
    expect(hashContract(shop(reordered), loose)).toBe(hashContract(shop(BASE), loose))
    expect(hashContract(shop(reordered))).not.toBe(hashContract(shop(BASE)))
  })
})

test('two contracts in one file hash independently', () => {
  const two = BASE + "export interface Orders extends Contract { showOrder(id: string): boolean }\n"
  const { model } = readContracts([{ path: '/virtual/two.contract.ts', text: two }])
  expect(hashContract(model.contracts[0]!)).toBe(hashOf(BASE))
  expect(hashContract(model.contracts[1]!)).not.toBe(hashOf(BASE))
})
