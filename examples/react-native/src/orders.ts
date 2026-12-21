import { consume, type ProviderOf } from '@gamitolab/contracts'
import { Shop, type Orders } from 'app-contracts'
import { TurboModuleRegistry } from 'react-native'

type Calls = Omit<ProviderOf<Orders>, 'cartCount' | 'renders'>

export function ordersFor(who: string): Calls {
  const notes: string[] = []
  return {
    whoAnswers: () => who,
    summarize: async (order) => ({ id: order.id, lines: order.items.length }),
    note: (text) => void notes.push(text),
    notes: () => [...notes],
    greet: (key) => `${who} says ${consume(Shop).translate(key)}`,
    fail: (reason) => {
      throw new Error(reason)
    },
    never: () => new Promise(() => {}),
    askSlow: () => void consume(Shop).slow(),
    hopToMain: () => {
      // Its constants need the main thread, so React Native's own code blocks this thread until main runs them.
      const statusBar = TurboModuleRegistry.get('StatusBarManager') as unknown as { getConstants(): object }
      return Object.keys(statusBar.getConstants()).length > 0 ? 'hopped' : 'empty'
    },
  }
}
