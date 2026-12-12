#!/usr/bin/env node
// Wires the CLI to this process. Protected, so the terminal can't be left unwired (TERM-1).
import { main } from './cli.js'
import { processIo } from './terminal.js'

process.exitCode = await main(process.argv.slice(2), processIo(process))
