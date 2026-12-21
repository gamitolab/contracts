/**
 * The entry Metro resolves (the `react-native` export condition): the same API, with React Native's root views as
 * surfaces. Nitro says hello first, since the generated code asks it for its classes.
 */
import 'react-native-nitro-modules'
import { useContext } from 'react'
import { RootTagContext, TurboModuleRegistry, type TurboModule } from 'react-native'
import { setEnvironment } from './runtime/surface'

/** The native half in this package: it follows each root view and the life of the React Native instance. */
interface ReactNativeHost extends TurboModule {
  connected(): number
  track(surfaceId: string): void
}

const host = TurboModuleRegistry.get<ReactNativeHost>('GamitolabContracts')
const tracked = new Set<string>()

setEnvironment({
  useRootId() {
    const rootTag = useContext(RootTagContext) as unknown as number | undefined
    if (!rootTag) return undefined
    const id = String(rootTag)
    if (!tracked.has(id)) {
      tracked.add(id)
      host?.track(id)
    }
    return id
  },
  connected: () => void host?.connected(),
})

export * from './index'
