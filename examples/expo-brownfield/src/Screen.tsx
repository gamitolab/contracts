import { useContract, useProvide, useValue } from '@gamitolab/contracts'
import { Orders, Results, Shop } from 'app-contracts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { checkFromReact, ordersFor } from './checks'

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
    void (runChecks ? checkFromReact() : Promise.resolve()).then(() => results.ready(label))
  }, [label, results, runChecks])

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

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, backgroundColor: 'white' },
  title: { fontSize: 24, fontWeight: '600' },
  button: { padding: 12, borderRadius: 8, backgroundColor: '#e8e8ef' },
})
