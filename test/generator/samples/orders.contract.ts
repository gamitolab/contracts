import type { Contract } from '@gamitolab/contracts'

export interface Orders extends Contract {
  showOrder(id: string): boolean
}
