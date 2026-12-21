#!/usr/bin/env node
/** The `contracts` command. */
import { nextStep, run, runFrameworks, target, type Io } from './main'
import { nitrogen } from './nitrogen'

const args = process.argv.slice(2)
const io: Io = { cwd: process.cwd(), stdout: (line) => console.log(line), stderr: (line) => console.error(line) }

function generate(): number {
  const code = run(args, io)
  if (code !== 0) return code
  const { root, check } = target(args, io.cwd)
  if (check) return 0
  const result = nitrogen(root)
  if (!result.ok) {
    io.stderr(`contracts: ${result.message}`)
    return 1
  }
  io.stdout(`contracts: nitrogen ${result.version} wrote the bindings`)
  const next = nextStep(args, io.cwd)
  if (next !== undefined) io.stdout(`contracts: ${next}`)
  return 0
}

process.exitCode = args[0] === 'frameworks' ? runFrameworks(args.slice(1), io) : generate()
