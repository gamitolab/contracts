/** What the JS half keeps for as long as its JavaScript runtime lives. */
import { currentEnvironment, SurfaceActivity } from './surface'
import type { ContractToken } from './token'

type Connectable = Pick<ContractToken<unknown, unknown, unknown>, 'connect' | 'drain'>

class RuntimeState {
  /** Consumer references by contract name; the hash says which token built it (a hot update may change it). */
  readonly consumers = new Map<string, { hash: string; consumer: unknown }>()
  /** The live module-level line of each contract, by name: a later `provide` of the same name replaces it. */
  readonly modules = new Map<string, { withdraw(): void }>()
  readonly surfaces = new SurfaceActivity()
  private connected = false

  /** Before the first consume or provide. Every generated token reaches the same native runtime, so one is enough. */
  connect(token: Connectable): void {
    if (this.connected) return
    token.connect(
      () => token.drain(),
      (id, isActive) => this.surfaces.changed(id, isActive),
    )
    this.connected = true
    currentEnvironment().connected?.()
  }
}

export let runtimeState = new RuntimeState()

/** Tests only: what a new JavaScript runtime starts with. */
export function resetRuntimeState(): void {
  runtimeState = new RuntimeState()
}
