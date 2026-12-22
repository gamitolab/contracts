/** The same in every example: what React answers to the app, and the checks React makes by itself. */
import { consume, ContractError, type ProviderOf } from '@gamitolab/contracts'
import { Results, Shop, Unions, type Orders } from 'app-contracts'
import { hopToMain } from './hop-to-main'

const countTo = (size: number) => Uint8Array.from({ length: size }, (_, i) => i)

/** Keeps the promises of `never` alive: JavaScript collects one that nothing can settle, and the call fails then. */
const unanswered: unknown[] = []

type Calls = Omit<ProviderOf<Orders>, 'cartCount' | 'renders'>

export function ordersFor(who: string): Calls {
  const notes: string[] = []
  return {
    whoAnswers: () => who,
    summarize: async (order) => ({ id: order.id, lines: order.items.length }),
    describe: async (id, label) => label ?? id,
    note: (text) => void notes.push(text),
    notes: () => [...notes],
    greet: (key) => `${who} says ${consume(Shop).translate(key)}`,
    fail: (reason) => {
      throw new Error(reason)
    },
    receipt: async (size) => countTo(size).buffer,
    reversed: (bytes) => new Uint8Array(bytes).reverse().buffer,
    announce: (event) => {
      consume(Shop).trackEvent(event)
      return 'announced'
    },
    never: () => new Promise((resolve) => void unanswered.push(resolve)),
    askSlow: () => void consume(Shop).slow(),
    hopToMain,
  }
}

/** Every kind of member, from React to the app. */
export async function checkFromReact(): Promise<void> {
  const shop = consume(Shop)
  const results = consume(Results)
  const run = async (name: string, body: () => unknown) => {
    try {
      const detail = await body()
      results.report(`react.${name}`, detail === true, String(detail))
    } catch (error) {
      results.report(`react.${name}`, false, String(error))
    }
  }
  await run('sync', () => shop.translate('hello') === 'hola')
  await run('sync-struct', () => {
    const quote = shop.quote({ id: 'A-1', total: 100, items: ['tea'] })
    return quote.subtotal === 100 && quote.tax === 21
  })
  await run('promise', async () => (await shop.getAccessToken()) === 'token-1')
  await run('promise-rejects', () =>
    shop.failLater('card declined').then(
      () => 'resolved',
      (error: unknown) => error instanceof ContractError && error.reason === 'provider-failed' && error.message.includes('card declined'),
    ))
  await run('void-keeps-order', () => {
    const before = shop.eventCount()
    for (let i = 0; i < 20; i++) shop.trackEvent(`event ${i}`)
    return shop.eventCount() === before + 20
  })
  await run('buffers', async () => {
    const before = shop.received()
    shop.upload(countTo(4).buffer)
    const file = new Uint8Array(await shop.file(4))
    return shop.sum(countTo(4).buffer) === 6 && shop.received() === before + 6 && file.join() === '0,1,2,3'
  })
  await run('unions', async () => {
    const unions = consume(Unions)
    const calls = unions.change('card') === 'cash' && unions.labelOf('a') === 'a' && unions.labelOf(7) === 7
    const later = (await unions.idOf(7)) === 7 && (await unions.idOf('a')) === 'a' && (await unions.idOf(undefined)) === undefined
    return calls && later && unions.payment.get() === 'cash' && unions.lastId.get() === 'u-1' && unions.lastLabel.get() === undefined
  })
  await run('value', () => shop.session.get().userId === 'u-1')
  await run('sync-speed', () => {
    const start = performance.now()
    for (let i = 0; i < 1000; i++) shop.translate('hello')
    const sync = performance.now() - start
    const read = performance.now()
    for (let i = 0; i < 1000; i++) shop.session.get()
    results.report('react.timing', true, `1000 sync calls ${sync.toFixed(1)} ms, 1000 value reads ${(performance.now() - read).toFixed(1)} ms`)
    return true
  })
}
