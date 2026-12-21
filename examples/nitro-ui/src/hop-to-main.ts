/** Nitro UI runs JavaScript on the main thread, so nothing can block it on main. */
export const hopToMain = (): string => 'hopped'
