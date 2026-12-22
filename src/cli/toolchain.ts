/** The packages of the Nitro toolchain, as the app has them installed. */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PACKAGE_NAME } from '../generator/emit/names'
import type { NitroLine } from '../generator/emit/nitro'

export interface Installed {
  directory: string
  version: string
  manifest: { bin?: string | Record<string, string> }
}

/** Finds a package from `folder`, or from Nitro UI's command line, which brings its own copy of the toolchain. */
export function locate(name: string, folder: string): Installed | undefined {
  const from = (file: string, wanted: string) => {
    try {
      return createRequire(file).resolve(`${wanted}/package.json`)
    } catch {
      return undefined
    }
  }
  const start = join(folder, 'package.json')
  const nitroUI = from(start, 'nitro-ui-cli')
  const path = from(start, name) ?? (nitroUI && from(nitroUI, name))
  if (path === undefined) return undefined
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as Installed['manifest'] & { version: string }
  return { directory: dirname(path), version: manifest.version, manifest }
}

/** The folder of a package in the nearest `node_modules` that has it, from `folder` up. */
export function installedFolder(name: string, folder: string): string | undefined {
  const candidate = join(folder, 'node_modules', name)
  if (existsSync(candidate)) return candidate
  return dirname(folder) === folder ? undefined : installedFolder(name, dirname(folder))
}

/** The line of Nitro a version of nitrogen belongs to. Undefined for one this library was not tried with. */
export function lineOf(version: string): NitroLine | undefined {
  if (/^1\.0\.0-/.test(version)) return '1.0'
  if (/^0\.37\./.test(version)) return '0.37'
  return undefined
}

export const unsupported = (version: string) => `nitrogen ${version} is not supported: this version of ${PACKAGE_NAME} writes modules for Nitro 1.0 and 0.37`
