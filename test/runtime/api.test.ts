import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h, type ReactNode } from 'react'
import * as root from '../../src/index'
import { ContractError, consume, provide, useContract, useProvide } from '../../src/index'
import { PUBLIC_API } from '../../src/runtime/names'
import { setEnvironment } from '../../src/runtime/surface'
import { parseNativeFailure } from '../../src/runtime/errors'
import { createTestRoot } from './support/renderer'
import { Boundary, setup } from './support/setup'
import { FakeNative } from './support/fakes'
import { ORDERS, SHOP, type OrdersShape, type ShopShape } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

const PKG = join(import.meta.dir, '..', '..')

/** Every name the package root exports, values and types, read from `src/index.ts`. */
function exportedNames(): string[] {
  const text = readFileSync(join(PKG, 'src', 'index.ts'), 'utf8')
  const names: string[] = []
  for (const block of text.matchAll(/export (?:type )?\{([^}]*)\}/g)) {
    for (const part of block[1]!.split(',')) {
      const name = part.trim().replace(/^type /, '').split(/\s+as\s+/).at(-1)!.trim()
      if (name !== '') names.push(name)
    }
  }
  return names
}

describe('public API', () => {
  test('the root exports the React-side API, named from the runtime names module', () => {
    expect(Object.keys(root).sort()).toEqual(
      [PUBLIC_API.consumeHook, PUBLIC_API.consume, PUBLIC_API.valueHook, PUBLIC_API.provideHook, PUBLIC_API.provide, PUBLIC_API.providedValue, PUBLIC_API.error, PUBLIC_API.surface].sort(),
    )
    const names = exportedNames()
    for (const name of Object.values(PUBLIC_API)) if (name !== PUBLIC_API.enabledOption) expect(names).toContain(name)
  })
})


describe('the connection to native', () => {
  test('one hello per JavaScript runtime, before the first consume or provide, whatever the contract', () => {
    const { native, shop, orders } = setup()
    expect(native.connects).toBe(0)
    consume(shop)
    provide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
    consume(orders)
    expect(native.connects).toBe(1)
  })

  test('native wakes JavaScript through `drain`', () => {
    const { native, shop } = setup()
    consume(shop)
    native.connection!.drain()
    expect(native.log).toEqual(['consume Shop aaaa', 'drain'])
  })

  test('the entry of a framework hears about the connection', () => {
    const { shop } = setup()
    let connected = 0
    setEnvironment({ connected: () => connected++ })
    consume(shop)
    consume(shop)
    setEnvironment({})
    expect(connected).toBe(1)
  })
})

describe('surfaces', () => {
  function provided(tree: (screen: ReactNode, inside: (id: string, node: ReactNode) => ReactNode) => ReactNode) {
    const { native, integration, orders } = setup()
    function Screen() {
      useProvide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
      return null
    }
    createTestRoot().render(tree(h(Screen), (id, node) => integration.inside(id, node)))
    return native.lines.map((line) => line.scope)
  }

  test('a component nobody placed provides under the default surface', () => {
    expect(provided((screen) => screen)).toEqual(['app'])
  })

  test('the nearest ContractSurface wins, over the root of the framework too', () => {
    setEnvironment({ useRootId: () => 'root-11' })
    expect(provided((screen) => screen)).toEqual(['root-11'])
    expect(provided((screen, inside) => inside('outer', inside('inner', screen)))).toEqual(['inner'])
    setEnvironment({})
  })
})

