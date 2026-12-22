// Single source for the versions the documentation states: what every example was built and run with
// (examples/*/package.json), and what each line of Nitro needs. Change them here and every page follows.

/** The two lines of Nitro the library generates code for. */
export const NITRO = {
  v1: '1.0.0-nightly.145.g8bde43445887',
  v037: '0.37.2',
} as const;

export const NODE = '22.13';
export const IOS = { nitro1: '16', nitro037: '15.1' } as const;
/** The oldest React Native that the checks ran with. */
export const OLDEST_REACT_NATIVE = '0.87.1';
export const ANDROID = { version: '7', api: '24' } as const;

/** What each environment was tried with. `href` is its setup page. */
export const ENVIRONMENTS = [
  { name: 'React Native', href: '/setup/react-native/', with: 'React Native 0.89.1, Swift Package Manager', nitro: '1.0', example: 'react-native' },
  { name: 'React Native, CocoaPods', href: '/setup/react-native/', with: 'React Native 0.87.1', nitro: '0.37', example: 'react-native-brownfield' },
  { name: 'Nitro UI', href: '/setup/nitro-ui/', with: 'Nitro UI 0.7.0', nitro: '1.0', example: 'nitro-ui' },
  { name: 'Expo Brownfield', href: '/setup/expo-brownfield/', with: 'expo-brownfield 58.0.20, Expo 58, React Native 0.88.2', nitro: '0.37', example: 'expo-brownfield' },
  { name: 'React Native Brownfield', href: '/setup/react-native-brownfield/', with: '@callstack/react-native-brownfield 6.2.0, React Native 0.87.1', nitro: '0.37', example: 'react-native-brownfield' },
] as const;
