import type { Contract } from '@gamitolab/contracts'

export interface BackHandler extends Contract {
  handleBack(): boolean
}
