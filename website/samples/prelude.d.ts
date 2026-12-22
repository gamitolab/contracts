/** What the samples of the documentation take from the reader's own app. */
import type { Order, Outcome } from 'app-contracts'
import type { ReactNode } from 'react'

declare global {
  type Item = { id: string }

  const order: Order
  const orders: import('@gamitolab/contracts').ProviderOf<import('app-contracts').Orders>
  const items: Item[]
  const product: { name: string }
  const isEditing: boolean
  const navigationRef: { navigate(screen: string, params?: object): void }
  const store: { subscribe(listener: () => void): void; getState(): { cart: Item[] } }

  function OrderList(props: { items?: Item[]; selected: string | undefined }): ReactNode
  function Home(): ReactNode
  function Cart(): ReactNode

  function closeEditor(): void
  function showOrder(id: string): boolean
  function navigate(screen: string): void
  function openOrder(id: string): void
  function payOnTheWeb(order: Order): Promise<Outcome>
  function setMessage(text: string): void
  function showMessage(text: string): void
  function thankYou(): void
  function updateHeaders(userId: string): void
  function commitNow<T>(update: () => T): T
}
