import { TurboModuleRegistry } from 'react-native'

/** The constants of this module need the main thread, so React Native's own code blocks JavaScript until main runs them. */
export function hopToMain(): string {
  const statusBar = TurboModuleRegistry.get('StatusBarManager') as unknown as { getConstants(): object }
  return Object.keys(statusBar.getConstants()).length > 0 ? 'hopped' : 'empty'
}
