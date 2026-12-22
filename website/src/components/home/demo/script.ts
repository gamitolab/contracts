// What the demo on the home page says: the code of both ends of each member, and a sentence for each moment.
// The code is the real API; keep it at 38 characters a line, the width of a plate.

export type Member = 'session' | 'openCheckout' | 'cartCount' | 'showOrder';
export type Native = 'swift' | 'kotlin';

/** The contract, as the sheet shows it. `owner` is the side that answers. */
export const CONTRACTS: { name: string; owner: 'host' | 'react'; answers: string; members: { id: Member; code: string }[] }[] = [
  {
    name: 'Shop',
    owner: 'host',
    answers: 'the app answers',
    members: [
      { id: 'openCheckout', code: 'openCheckout(order): Promise<Outcome>' },
      { id: 'session', code: 'session: Value<Session>' },
    ],
  },
  {
    name: 'Orders',
    owner: 'react',
    answers: 'React answers',
    members: [
      { id: 'showOrder', code: 'showOrder(id): boolean' },
      { id: 'cartCount', code: 'cartCount: Value<number>' },
    ],
  },
];

/** The two ends of each member. */
export const CODE: Record<Member | 'idle', Record<Native | 'react', string>> = {
  idle: {
    swift: 'import AppContracts',
    kotlin: 'import appcontracts.Shop\nimport appcontracts.Orders',
    react: "import { Shop, Orders }\n  from 'app-contracts'",
  },
  session: {
    swift: 'shop.session.set(Session(\n  userId: "ana", signedIn: true))',
    kotlin: 'shop.session.set(Session(\n  userId = "ana", signedIn = true))',
    react: 'const session =\n  useValue(shop.session)',
  },
  openCheckout: {
    swift: 'func openCheckout(order: Order)\n  async throws -> Outcome',
    kotlin: 'override suspend fun openCheckout(\n  order: Order): Outcome',
    react: 'const outcome =\n  await shop.openCheckout(order)',
  },
  cartCount: {
    swift: 'orders.cartCount.addListener {\n  badge = $0 }',
    kotlin: 'orders.cartCount.addListener {\n  badge = it }',
    react: 'useProvide(Orders, {\n  cartCount: items.length, … })',
  },
  showOrder: {
    swift: 'let shown =\n  try orders.showOrder(id: "A-42")',
    kotlin: 'val shown =\n  orders.showOrder("A-42")',
    react: 'useProvide(Orders, {\n  showOrder: (id) => open(id), … })',
  },
};

export const SAY = {
  start: 'Blue is native, amber is React. Tap anything in the phone.',
  signedIn: 'The app changed a value, and the React card rendered again.',
  signedOut: 'The app changed the value back. React followed.',
  added: 'React changed a value, and the native badge follows it.',
  paying: 'React awaits its answer. The native sheet takes the time it needs.',
  paid: 'The await in React continues with "paid". No event, no callback.',
  cancelled: 'The await in React continues with "cancelled". No event, no callback.',
  emptyCart: 'The cart is empty: press Add first.',
  notified: 'A native notification. Tap it.',
  shown: 'The app asked React for the order and got true on the same line.',
  finished: 'Your turn: tap anything in the phone.',
} as const;
