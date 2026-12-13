// Runs the loop's sessions with Claude Code, through the Claude Agent SDK.
// What a session does shows live in the terminal, and when Claude Code wants
// permission for something, the developer is asked. Criteria: ADAPT-1, PERM-1
// in proof/criteria/loop.md.

import { query as sdkQuery, type CanUseTool, type Options, type PermissionResult, type PermissionUpdate, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { dirname } from 'node:path'
import { cleanEnv } from './git.js'
import type { AgentAdapter, Io, Session, SessionEnd } from './types.js'

/** The SDK's query(), or a stand-in for it. */
export type QueryFn = (params: { prompt: string; options?: Options }) => AsyncIterable<SDKMessage>

/** Runs each session with Claude Code, showing its work on stderr and asking the developer for permissions. */
export function claudeCode(io: Io, query: QueryFn = sdkQuery): AgentAdapter {
  // One question at a time, however many tool calls ask at once.
  let asking: Promise<unknown> = Promise.resolve()
  // What the developer chose to always allow, for every later session in this run (ASK-1).
  const alwaysTools: string[] = []
  const alwaysDirs: string[] = []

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
        const always = runWide(ask.suggestions ?? [])
        const choices = always ? ['Allow', `Always allow ${always.label} for the rest of this run`, 'Deny'] : ['Allow', 'Deny']
        const turn = asking.then(async () => {
          say(`${what}${detail && !what.includes(detail) ? `: ${detail}` : ''}`)
          if (ask.decisionReason) say(`  (${ask.decisionReason})`)
          return terminal.choose(`[${session.role}] Allow?`, choices, choices.length - 1)
        })
        asking = turn.catch(() => undefined)
        const picked = await turn
        if (picked === 0) return { behavior: 'allow' }
        if (always && picked === 1) {
          alwaysTools.push(...always.tools)
          alwaysDirs.push(...always.dirs)
          return { behavior: 'allow', updatedPermissions: always.updates }
        }
        return deny('The developer said no.')
      }

      const mode = session.permissionMode
      const options: Options = {
        cwd: session.dir,
        permissionMode: mode === 'manual' ? 'default' : mode,
        ...(mode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
        allowedTools: [`Bash(${session.testCommand}:*)`, ...alwaysTools],
        // The report is outside the session's folder, so the session needs this to write it.
        additionalDirectories: [dirname(session.report), ...alwaysDirs],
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

/**
 * What Claude Code suggests always allowing, kept to allow rules and
 * directories and to this session, never written to any settings file, with
 * a label naming each rule exactly as Claude Code writes it, like
 * Bash(npm test:*). Null when it suggests nothing of the kind.
 */
function runWide(suggestions: PermissionUpdate[]): { label: string; tools: string[]; dirs: string[]; updates: PermissionUpdate[] } | null {
  const tools: string[] = []
  const dirs: string[] = []
  const updates: PermissionUpdate[] = []
  for (const s of suggestions) {
    if (s.type === 'addRules' && s.behavior === 'allow' && s.rules.length > 0) {
      tools.push(...s.rules.map((r) => (r.ruleContent === undefined ? r.toolName : `${r.toolName}(${r.ruleContent})`)))
      updates.push({ ...s, destination: 'session' })
    } else if (s.type === 'addDirectories' && s.directories.length > 0) {
      dirs.push(...s.directories)
      updates.push({ ...s, destination: 'session' })
    }
  }
  if (updates.length === 0) return null
  const label = [...tools, ...dirs.map((d) => `access to ${d}`)].join(', ')
  return { label, tools, dirs, updates }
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
