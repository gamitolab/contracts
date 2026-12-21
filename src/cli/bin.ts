#!/usr/bin/env node
/** The `contracts` command. */
import { run, target, type Io } from './main'
import { nitrogen } from './nitrogen'

const args = process.argv.slice(2)
const io: Io = { cwd: process.cwd(), stdout: (line) => console.log(line), stderr: (line) => console.error(line) }

process.exitCode = run(args, io)
if (process.exitCode === 0) {
  const { root, check } = target(args, io.cwd)
  if (!check) {
    const result = nitrogen(root)
    if (result.ok) io.stdout(`contracts: nitrogen ${result.version} wrote the bindings`)
    else {
      io.stderr(`contracts: ${result.message}`)
      process.exitCode = 1
    }
  }
}
