// The file-name backstop: a Promise result nested deep enough that a name nitrogen generates in the host-provided
// direction passes 230 bytes even with the generated structs (the React side carries it in a result struct; the host side's
// `Promise_<type>` file is named after the type itself). The generator refuses it.
import type { Contract } from '@gamitolab/contracts'

export type Item = { label: string }

export interface Warehouse extends Contract {
  stock(): Promise<Record<string, Record<string, Record<string, Item[]>[]>[]> | undefined>
}
