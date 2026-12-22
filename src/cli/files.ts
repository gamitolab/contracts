/** How the commands write into the app. */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

/**
 * Writes `contents` to a temporary file in the same folder, then renames it over `path`. The rename replaces the
 * directory entry, so a file that is a hard link or a symbolic link into a store outside the output folders keeps
 * its content: Bun installs a package as clonefile copies on macOS, but with hard links on Linux and Windows (its
 * default backend there), and as symbolic links with `--backend symlink` (bun-types 1.4.4, docs/pm/cli/install.mdx,
 * "Backends"; `bun install --help`), both into its global cache. Writing in place would change the cache, and with
 * it every project installed from it. The temporary name ends in `.tmp`, so no build compiles a leftover one.
 */
export function replaceFile(path: string, contents: string): void {
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, contents)
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/** The files below `folder`, as paths from it. */
function filesBelow(folder: string): string[] {
  if (!existsSync(folder)) return []
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)))
}

/** Makes `target` hold the files of `source`, and touches only the ones that differ. */
export function mirror(source: string, target: string): void {
  const files = new Set(filesBelow(source))
  // Before the rest is written: on a disk that ignores case, a file that only changed case is still the old one.
  for (const file of filesBelow(target)) if (!files.has(file)) rmSync(join(target, file))
  for (const file of files) {
    const path = join(target, file)
    const contents = readFileSync(join(source, file), 'utf8')
    if (existsSync(path) && readFileSync(path, 'utf8') === contents) continue
    mkdirSync(dirname(path), { recursive: true })
    replaceFile(path, contents)
  }
}
