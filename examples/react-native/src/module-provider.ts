import { provide } from '@gamitolab/contracts'
import { Orders } from 'app-contracts'
import { ordersFor } from './orders'

/** Answers when no screen that provides `Orders` is visible. */
provide(Orders, { ...ordersFor('module'), renders: () => 0, cartCount: 0 })
