import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

/** React Native's code generation reads this file; `src/react-native.ts` uses the module. */
export interface Spec extends TurboModule {
  /** This JavaScript runtime said hello. Returns the generation it got, so its end is not taken for another's. */
  readonly connected: () => number
  /** Follow the root view with this tag. */
  readonly track: (surfaceId: string) => void
}

export default TurboModuleRegistry.get<Spec>('GamitolabContracts')
