#!/usr/bin/env node
/** The `@gamitolab/contracts` command. See `main.ts` for the options, or run it with `--help`. */
import { run } from './main'

process.exitCode = run(process.argv.slice(2), {
  cwd: process.cwd(),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
})
