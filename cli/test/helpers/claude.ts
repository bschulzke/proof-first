// A stand-in for Claude Code's Agent SDK query(), so no model runs.
// Written from proof/criteria/loop.md.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { Options, PermissionResult, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { afterEach } from 'vitest'
import type { QueryFn } from '../../src/claude.js'
import { CRITERIA, RUNNER, STUB } from './fixture.js'

export interface Call {
  prompt: string
  options: Options
  cwd: string
  role: string | null
  report: string | null
  /** What the developer answered to each permission request, in order. */
  answers: PermissionResult[]
  /** For the reviewer: every file in its folder when it started, except .git, with its text. */
  files?: Record<string, string>
}

export interface Denial {
  tool_name: string
  tool_input: Record<string, unknown>
}

/** A permission request the fake session makes before it works. */
export interface Ask {
  tool: string
  input: Record<string, unknown>
  title?: string
  decisionReason?: string
  /** What Claude Code suggests always allowing. */
  suggestions?: unknown[]
}

export interface FakeOptions {
  /** Throw, as when Claude Code can't start or crashes. */
  fail?: string
  /** The test-writer writes nothing. */
  idle?: boolean
  /** The session's last message. */
  result?: string
  /** The session ended in an error. */
  isError?: boolean
  /** Tool uses Claude Code refused. */
  denied?: Denial[]
  /** Permission requests to make, through canUseTool. */
  asks?: Ask[]
  /** Messages to stream before the result, as the live view sees them. */
  messages?: SDKMessage[]
  /** End with no result message. */
  noResult?: boolean
  /** Files the implementer writes into its folder. */
  implementation?: Record<string, string>
  /** The reviewer's report; null writes none. Defaults to one that finds nothing (REV-2). */
  review?: string | null
  /** Files the reviewer writes into its folder. */
  reviewerWrites?: Record<string, string>
}

export interface Fake {
  calls: () => Call[]
  query: QueryFn
}

let current: Fake | undefined
afterEach(() => {
  current = undefined
})

/** What main() needs to run sessions with the fake made last, if any. */
export const fakeDeps = (): { query?: QueryFn } => (current ? { query: current.query } : {})

/**
 * A fake query(). It records each session, makes any permission requests,
 * then does what the role asks: the test-writer writes criteria, tests and a
 * stub into its folder, the cheater writes a report saying nothing got
 * through, the reviewer writes its review. With idle, the test-writer writes nothing.
 */
export function fakeClaude(options: FakeOptions = {}): Fake {
  const calls: Call[] = []
  const files: Record<string, string> = { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB }
  const query: QueryFn = async function* ({ prompt, options: o = {} }) {
    const env = o.env ?? {}
    const call: Call = {
      prompt,
      options: o,
      cwd: o.cwd ?? '',
      role: env.PROOF_FIRST_ROLE ?? null,
      report: env.PROOF_FIRST_REPORT ?? null,
      answers: [],
    }
    if (call.role === 'reviewer') call.files = filesIn(call.cwd)
    calls.push(call)
    if (options.fail) throw new Error(options.fail)
    for (const ask of options.asks ?? []) {
      const answer = await o.canUseTool!(ask.tool, ask.input, {
        signal: new AbortController().signal,
        toolUseID: `tool-${call.answers.length}`,
        ...(ask.title ? { title: ask.title } : {}),
        ...(ask.decisionReason ? { decisionReason: ask.decisionReason } : {}),
        ...(ask.suggestions ? { suggestions: ask.suggestions } : {}),
      } as Parameters<NonNullable<Options['canUseTool']>>[2])
      call.answers.push(answer as PermissionResult)
    }
    for (const message of options.messages ?? []) yield message
    if (call.role === 'test-writer' && !options.idle) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(call.cwd, file)), { recursive: true })
        writeFileSync(join(call.cwd, file), text)
      }
    }
    if (call.role === 'cheater' && call.report) writeFileSync(call.report, 'Nothing got through.\n')
    if (call.role === 'implementer') {
      for (const [file, text] of Object.entries(options.implementation ?? {})) {
        mkdirSync(dirname(join(call.cwd, file)), { recursive: true })
        writeFileSync(join(call.cwd, file), text)
      }
    }
    if (call.role === 'reviewer') {
      for (const [file, text] of Object.entries(options.reviewerWrites ?? {})) {
        mkdirSync(dirname(join(call.cwd, file)), { recursive: true })
        writeFileSync(join(call.cwd, file), text)
      }
      const review = options.review === undefined ? 'Nothing to report.\n' : options.review
      if (review !== null && call.report) writeFileSync(call.report, review)
    }
    if (options.noResult) return
    yield {
      type: 'result',
      subtype: 'success',
      is_error: options.isError ?? false,
      result: options.result ?? 'Done.',
      permission_denials: (options.denied ?? []).map((d, i) => ({ ...d, tool_use_id: `denied-${i}` })),
    } as unknown as SDKMessage
  }
  current = { calls: () => calls, query }
  return current
}

/** An assistant message, as the SDK streams it. */
export function assistant(content: unknown[], parent: string | null = null): SDKMessage {
  return { type: 'assistant', parent_tool_use_id: parent, message: { content }, session_id: 's', uuid: 'u' } as unknown as SDKMessage
}

function filesIn(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const full = join(folder, entry.name)
      if (entry.isDirectory()) walk(full)
      else files[relative(dir, full)] = readFileSync(full, 'utf8')
    }
  }
  walk(dir)
  return files
}
