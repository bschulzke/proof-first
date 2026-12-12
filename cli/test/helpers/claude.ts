// A fake "claude" on PATH that stands in for Claude Code, so no model runs.
// Written from proof/criteria/loop.md.

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { CRITERIA, RUNNER, STUB } from './fixture.js'
import { tempDir } from './loop.js'

let savedPath: string | undefined
beforeEach(() => {
  savedPath = process.env.PATH
})
afterEach(() => {
  process.env.PATH = savedPath
})

export interface Call {
  argv: string[]
  cwd: string
  role: string | null
  report: string | null
  stdin: string
}

/**
 * Puts a fake "claude" first on PATH. It records each call, then does what
 * the role asks: the test-writer writes criteria, tests and a stub into its
 * folder, the cheater writes a report saying nothing got through. With idle,
 * the test-writer exits 0 having written nothing.
 */
export interface Denial {
  tool_name: string
  tool_input: Record<string, unknown>
}

/**
 * ... and prints its result as Claude Code's --output-format json does: result
 * is its last message, isError marks a session that ended in an error, and
 * denied lists the tool uses that were refused.
 */
export function fakeClaude(
  options: { exit?: number; idle?: boolean; result?: string; isError?: boolean; denied?: Denial[] } = {},
): { calls: () => Call[] } {
  const bin = tempDir('proof-first-bin-')
  const log = join(tempDir('proof-first-log-'), 'calls.jsonl')
  const files = JSON.stringify({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  writeFileSync(
    join(bin, 'claude'),
    `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
let stdin = ''
let done = false
const finish = () => {
  if (done) return
  done = true
  const role = process.env.PROOF_FIRST_ROLE ?? null
  const report = process.env.PROOF_FIRST_REPORT ?? null
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), role, report, stdin }) + '\\n')
  if (${options.exit ?? 0} !== 0) process.exit(${options.exit ?? 0})
  if (role === 'test-writer' && !${options.idle ? 'true' : 'false'}) {
    for (const [file, text] of Object.entries(${files})) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
  }
  if (role === 'cheater' && report) fs.writeFileSync(report, 'Nothing got through.\\n')
  const result = { type: 'result', subtype: 'success', is_error: ${options.isError ? 'true' : 'false'}, result: ${JSON.stringify(options.result ?? 'Done.')}, permission_denials: ${JSON.stringify(options.denied ?? [])} }
  process.stdout.write(JSON.stringify(result) + '\\n', () => process.exit(0))
}
try {
  process.stdin.on('data', (d) => { stdin += d })
  process.stdin.on('end', finish)
  process.stdin.on('error', finish)
} catch {}
setTimeout(finish, 1500)
`,
  )
  chmodSync(join(bin, 'claude'), 0o755)
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`
  return {
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Call)
        : [],
  }
}

