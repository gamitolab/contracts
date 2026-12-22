/** The files that name Nitro, for Nitro 1.0. */
import { nitroConfig, SPEC } from './names'
import type { NitroEmitters } from './nitro'
import { kotlinAdapterFile, kotlinRegistryFile } from './kotlin'
import { contractSpec, registrySpec } from './spec'
import { swiftAdapterFile, swiftRegistryFile } from './swift'
import { packing } from './ts'
import { moduleShapes } from './wire'

const p = SPEC.staticParameters

export const nitro1: NitroEmitters = {
  refusals: () => [],
  registryClass: () => SPEC.registryClass,
  shapes: moduleShapes,
  config: nitroConfig,
  contractSpec,
  registrySpec,
  // The spec that declares the class is written with decorators, which only nitrogen and TypeScript read: a bundler
  // loads nitrogen's own file, and the spec gives the types.
  registryModule: (spec) => ({
    js: [`import { ${SPEC.registryClass} } from '#nitro/${SPEC.registryClass}'`, '', `export const registry = () => ${SPEC.registryClass}`],
    types: [`import { ${SPEC.registryClass} } from '${spec}'`, '', `export declare function registry(): typeof ${SPEC.registryClass}`],
    imports: ['registry as $registry'],
  }),
  provide: (contract, shapes) => {
    const { functions, argument } = packing(contract, shapes, p.provider)
    return { functions, body: [`return $registry().${SPEC.provideStatic(contract.name)}(${p.hash}, ${argument}, ${p.scope}, ${p.enabled})`] }
  },
  swiftAdapter: swiftAdapterFile,
  swiftRegistry: swiftRegistryFile,
  kotlinAdapter: kotlinAdapterFile,
  kotlinRegistry: kotlinRegistryFile,
}
