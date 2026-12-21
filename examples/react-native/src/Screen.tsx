import { ContractError, useContract, useProvide, useValue } from '@gamitolab/contracts'
import { Orders, Results, Shop } from 'app-contracts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ordersFor } from './orders'

/** One React root view of the native app. The first one also runs the checks React can make by itself. */
export function Screen({ label, runChecks = false }: { label: string; runChecks?: boolean }) {
  const shop = useContract(Shop)
  const results = useContract(Results)
  const session = useValue(shop.session)
  const [count, setCount] = useState(3)
  const renders = useRef(0)
  renders.current += 1

  useProvide(Orders, { ...useMemo(() => ordersFor(`screen:${label}`), [label]), renders: () => renders.current, cartCount: count })

  useEffect(() => {
    if (!runChecks) return void results.ready(label)
    void check(shop, results).then(() => results.ready(label))
  }, [label, results, runChecks, shop])

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>{shop.translate('title')} {label}</Text>
      <Text testID="session">user {session?.userId ?? 'none'}, {session?.signedIn ? 'signed in' : 'signed out'}</Text>
      <Text testID="renders">renders {renders.current}</Text>
      <Pressable testID="add" style={styles.button} onPress={() => setCount((n) => n + 1)}>
        <Text>cart {count}</Text>
      </Pressable>
    </View>
  )
}

/** Every kind of member, from React to the app. */
async function check(shop: ReturnType<typeof useContract<Shop>>, results: ReturnType<typeof useContract<Results>>) {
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

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, backgroundColor: 'white' },
  title: { fontSize: 24, fontWeight: '600' },
  button: { padding: 12, borderRadius: 8, backgroundColor: '#e8e8ef' },
})
