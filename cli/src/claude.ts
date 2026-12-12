// Runs the loop's sessions with Claude Code, through the Claude Agent SDK.
// What a session does shows live in the terminal, and when Claude Code wants
// permission for something, the developer is asked. Criteria: ADAPT-1, PERM-1
// in proof/criteria/loop.md.

import { query as sdkQuery, type CanUseTool, type Options, type PermissionResult, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { dirname } from 'node:path'
import { cleanEnv } from './git.js'
import type { AgentAdapter, Io, Session, SessionEnd } from './types.js'

/** The SDK's query(), or a stand-in for it. */
export type QueryFn = (params: { prompt: string; options?: Options }) => AsyncIterable<SDKMessage>

/** Runs each session with Claude Code, showing its work on stderr and asking the developer for permissions. */
export function claudeCode(io: Io, query: QueryFn = sdkQuery): AgentAdapter {
  // One question at a time, however many tool calls ask at once.
  let asking: Promise<unknown> = Promise.resolve()

  return {
    async run(session: Session): Promise<SessionEnd> {
      const say = (text: string) => {
        for (const line of text.trimEnd().split(/\r?\n/)) io.stderr(`[${session.role}] ${line}\n`)
      }

      const canUseTool: CanUseTool = async (tool, input, ask) => {
        const what = ask.title ?? `Claude wants to use ${tool}`
        const detail = describe(tool, input)
        const terminal = io.terminal
        if (!terminal) return deny('No one is at the terminal to approve this.')
        const turn = asking.then(async () => {
          say(`${what}${detail && !what.includes(detail) ? `: ${detail}` : ''}`)
          if (ask.decisionReason) say(`  (${ask.decisionReason})`)
          const answer = await terminal.ask(`[${session.role}] Allow? [y/N] `)
          return /^y(es)?$/i.test(answer?.trim() ?? '')
        })
        asking = turn.catch(() => undefined)
        return (await turn) ? { behavior: 'allow' } : deny('The developer said no.')
      }

      const mode = session.permissionMode
      const options: Options = {
        cwd: session.dir,
        permissionMode: mode === 'manual' ? 'default' : mode,
        ...(mode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
        allowedTools: [`Bash(${session.testCommand}:*)`],
        // The report is outside the session's folder, so the session needs this to write it.
        additionalDirectories: [dirname(session.report)],
        env: cleanEnv({
          PROOF_FIRST_ROLE: session.role,
          PROOF_FIRST_REPORT: session.report,
          // Somewhere for the project's test command to write its results, outside the session's folder.
          PROOF_FIRST_JUNIT: `${session.report}.junit.xml`,
        }),
        thinking: { type: 'adaptive', display: 'summarized' },
        canUseTool,
      }
      const prompt = `${session.skill.trimEnd()}\n\n# Your task\n\n${session.task}\n\nWrite your report to ${session.report}\n`

      let result: Extract<SDKMessage, { type: 'result' }> | null = null
      try {
        for await (const message of query({ prompt, options })) {
          if (message.type === 'result') result = message
          else show(message, say)
        }
      } catch (error) {
        throw new Error(`The ${session.role} session's Claude Code stopped: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (result === null) throw new Error(`The ${session.role} session's Claude Code ended without a result.`)
      const said = result.subtype === 'success' ? result.result : result.errors.join('\n') || result.subtype
      if (result.is_error) throw new Error(`The ${session.role} session ended in an error: ${said}`)
      return { message: said, refused: result.permission_denials.map((d) => `${d.tool_name} ${describe(d.tool_name, d.tool_input)}`.trim()) }
    },
  }
}

function deny(message: string): PermissionResult {
  return { behavior: 'deny', message }
}

/** Shows what the session is doing: its words, its thinking where Claude Code gives it, and each tool it uses. */
function show(message: SDKMessage, say: (text: string) => void): void {
  if (message.type === 'assistant' && message.parent_tool_use_id === null) {
    for (const block of message.message.content) {
      if (block.type === 'text' && block.text.trim()) say(block.text)
      else if (block.type === 'thinking' && block.thinking.trim()) say(`(thinking) ${block.thinking}`)
      else if (block.type === 'tool_use') say(`> ${block.name} ${describe(block.name, block.input)}`.trimEnd())
    }
  } else if (message.type === 'system' && message.subtype === 'permission_denied') {
    say(`  ${message.tool_name} was refused`)
  }
}

/** The part of a tool's input that says what it does: the command, the file or the pattern. */
function describe(_tool: string, input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const fields = input as Record<string, unknown>
  const what = ['command', 'file_path', 'path', 'pattern', 'url'].map((k) => fields[k]).find((v) => typeof v === 'string')
  return typeof what === 'string' ? what.slice(0, 200) : ''
}
