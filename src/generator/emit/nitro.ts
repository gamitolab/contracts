/**
 * Nitro has two lines in use, and a generated module is written for one of them. Everything that names Nitro goes
 * through this interface; what the app imports does not, so an app moves from one line to the other without a change.
 *
 * - `1.0` (`nitro1.ts`): Nitro UI, and React Native with Swift Package Manager.
 * - `0.37` (`nitro037.ts`): everything that still builds with CocoaPods, Expo Brownfield and React Native Brownfield among them.
 */
import type { Diagnostic } from '../diagnostics'
import type { ContractModel, NamedType } from '../model'
import type { ProvidedShape } from './filenames'
import type { ModuleNames, NitroEnvironment } from './names'
import type { SpecContext } from './spec'
import type { Types } from './types'

export type NitroLine = '1.0' | '0.37'

type Shapes = ReadonlyMap<string, ProvidedShape>

export interface NitroEmitters {
  /** What this line cannot build, and what to write instead. Nothing of a refused module is written. */
  refusals(contracts: readonly ContractModel[], types: readonly NamedType[]): Diagnostic[]
  /** The class JavaScript starts from: it consumes and provides every contract. */
  registryClass(names: ModuleNames): string
  /** The wire shape of each member, by contract. */
  shapes(contracts: readonly ContractModel[], types: Types): ReadonlyMap<string, Shapes>
  /** `nitro.json`. */
  config(names: ModuleNames, environment: NitroEnvironment): Record<string, unknown>

  contractSpec(contract: ContractModel, source: string, ctx: SpecContext): string
  registrySpec(contracts: readonly ContractModel[], header: string, nitro: string, names: ModuleNames): string

  /** The module that gives the generated TypeScript its registry: plain JavaScript, its declarations, and the names to import. */
  registryModule(spec: string, nitro: string, names: ModuleNames): { js: string[]; types: string[]; imports: string[] }
  /** The token's `provide`: the type of the functions it takes and its body. */
  provide(contract: ContractModel, shapes: Shapes): { functions: string; body: string[] }

  swiftAdapter(contract: ContractModel, types: Types, header: string, names: ModuleNames, shapes: Shapes): string
  swiftRegistry(contracts: readonly ContractModel[], header: string, names: ModuleNames): string
  kotlinAdapter(contract: ContractModel, types: Types, header: string, names: ModuleNames, shapes: Shapes): string
  kotlinRegistry(contracts: readonly ContractModel[], header: string, names: ModuleNames): string
}
