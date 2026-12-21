/** The packages of the Nitro toolchain, as the app has them installed. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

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
