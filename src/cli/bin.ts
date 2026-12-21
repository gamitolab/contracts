#!/usr/bin/env node
/** The `contracts` command. */
import { nextStep, run, target, type Io } from './main'
import { nitrogen } from './nitrogen'

const args = process.argv.slice(2)
const io: Io = { cwd: process.cwd(), stdout: (line) => console.log(line), stderr: (line) => console.error(line) }

process.exitCode = run(args, io)
if (process.exitCode === 0) {
  const { root, check } = target(args, io.cwd)
  if (!check) {
    const result = nitrogen(root)
    if (result.ok) {
      io.stdout(`contracts: nitrogen ${result.version} wrote the bindings`)
      const next = nextStep(args, io.cwd)
      if (next !== undefined) io.stdout(`contracts: ${next}`)
    } else {
      io.stderr(`contracts: ${result.message}`)
      process.exitCode = 1
    }
  }
}
