// "proof-first loop": turns a spec into criteria and failing tests, with one
// cheater round, and stops for the developer's approval.
// Criteria: proof/criteria/loop.md. Stubs until it's built.

import type { Io } from './cli.js'
import type { AgentAdapter, PermissionMode } from './types.js'

export interface LoopOptions extends Io {
  /** The spec file, relative to cwd or absolute. */
  spec: string
  /** Runs the role sessions. */
  agent: AgentAdapter
  /** The permission mode every session runs with. Defaults to acceptEdits (PERM-1). */
  permissionMode?: PermissionMode
}

/** Runs the loop. Resolves to the exit code. */
export async function runLoop(options: LoopOptions): Promise<number> {
  void options
  throw new Error('proof-first: not implemented')
}

/** "proof-first loop <argv>": reads the options and runs the loop with Claude Code. */
export async function loop(argv: string[], io: Io): Promise<number> {
  void argv
  void io
  throw new Error('proof-first: not implemented')
}

/** Runs each session with Claude Code's "claude" command. */
export const claudeCode: AgentAdapter = {
  async run(session) {
    void session
    throw new Error('proof-first: not implemented')
  },
}
