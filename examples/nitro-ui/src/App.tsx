import { ContractSurface, useContract, useProvide, useValue } from '@gamitolab/contracts'
import { Orders, Results, Screens, Shop } from 'app-contracts'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { checkFromReact, ordersFor } from './checks'

/** Every screen the app has open, each in its own surface. The app reports which one the user sees. */
export function App() {
  const stack = useValue(useContract(Screens).stack) ?? []
  return (
    <View layout={{ flex: 1 }}>
      {stack.map((screen) => (
        <ContractSurface key={screen} id={screen}>
          <Screen label={screen} runChecks={screen === 'A'} />
        </ContractSurface>
      ))}
    </View>
  )
}

/** The first screen also runs the checks React can make by itself. */
const Screen = memo(function Screen({ label, runChecks }: { label: string; runChecks: boolean }) {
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

  const add = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => setCount((n) => n + 1)
    return [tap]
  }, [])

  return (
    <View layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text fontSize={24}>{`${shop.translate('title')} ${label}`}</Text>
      <Text>{`user ${session?.userId ?? 'none'}, ${session?.signedIn ? 'signed in' : 'signed out'}`}</Text>
      <Text>{`renders ${renders.current}`}</Text>
      <View layout={{ padding: 12 }} style={{ background: 0xe8e8efff, cornerRadius: 8 }} gestureRecognizers={add}>
        <Text>{`cart ${count}`}</Text>
      </View>
    </View>
  )
})
