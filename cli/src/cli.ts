import { CheckError, hashWithRules, runCheck } from './check.js'
import { Repo } from './git.js'
import { init } from './init.js'
import type { QueryFn } from './claude.js'
import { approve, implement, loop, review } from './loop.js'
import type { CheckReport } from './types.js'
import { update } from './update.js'

export type { Io } from './types.js'
import type { Io } from './types.js'

const USAGE = `Usage:
  proof-first init [--test-command <command>] [--approver <key.pub>] [--ref <sha>]
                                                   Set this repository up to use proof-first, with CI running
                                                   bschulzke/proof-first at commit <sha> (by default, the
                                                   commit of this proof-first)
  proof-first update [--ref <sha>] [--yes]        Bring a project set up by an older proof-first up to what this
                                                   version's init writes, showing the changes and asking first
                                                   (--yes writes without asking)
  proof-first check --base <ref> [--head <ref>]   Run every check on the change from base to head (HEAD by default)
  proof-first hash [--base <ref>]                  Print the approval hash of the protected files committed at HEAD,
                                                   under the settings at <ref> (HEAD by default)
  proof-first review                               Show what the tests check, for the criteria whose text or tests
                                                   changed in the working tree since the last commit
  proof-first approve                              Print the git command that approves the criteria and tests as they
                                                   are in the working tree
  proof-first [--spec <file>] [--permission-mode <mode>]
                                                   Turn a spec into criteria and failing tests in your working tree,
                                                   with Claude Code, and stop for your approval. Without --spec, git's
                                                   editor opens for the spec. Sessions run with <mode>: acceptEdits
                                                   (the default), auto, bypassPermissions, manual, dontAsk or plan.
                                                   "proof-first loop" does the same. At the end, pick Approve to
                                                   make the signed approval commit and start the implementer.
  proof-first implement [--permission-mode <mode>]
                                                   Start the implementer on the signed approval commit at HEAD,
                                                   then run the approved tests on what it built

Exit codes: 0 no findings, 1 findings, 2 the command couldn't run.
`

/** Runs "proof-first <command> ...". Resolves to the exit code. */
export async function main(argv: string[], io: Io, deps: { query?: QueryFn } = {}): Promise<number> {
  const [command, ...rest] = argv
  if (command === '--help' || command === '-h' || command === 'help') {
    io.stdout(USAGE)
    return 0
  }
  // With no command, or only options, proof-first runs the loop.
  if (command === undefined || command.startsWith('-')) return loop(argv, io, deps.query)
  // init, update and loop read their own options.
  if (command === 'init') return init(rest, io)
  if (command === 'update') return update(rest, io)
  if (command === 'loop') return loop(rest, io, deps.query)
  if (command === 'approve') return approve(rest, io)
  if (command === 'review') return review(rest, io)
  if (command === 'implement') return implement(rest, io, deps.query)
  let options: Map<string, string>
  try {
    options = readOptions(rest, command === 'check' ? ['base', 'head'] : ['base'])
  } catch (error) {
    io.stderr(`${(error as Error).message}\n\n${USAGE}`)
    return 2
  }

  try {
    const repo = await repoRoot(io.cwd)
    if (command === 'check') {
      const base = options.get('base')
      if (base === undefined) {
        io.stderr(`proof-first check needs --base <ref>: the commit the change starts from.\n\n${USAGE}`)
        return 2
      }
      const head = options.get('head')
      const report = await runCheck({ repo, base, ...(head === undefined ? {} : { head }) })
      io.stdout(formatReport(report))
      return report.findings.length === 0 ? 0 : 1
    }
    if (command === 'hash') {
      io.stdout(`${await hashWithRules(repo, 'HEAD', options.get('base') ?? 'HEAD')}\n`)
      return 0
    }
    io.stderr(`Unknown command "${command}".\n\n${USAGE}`)
    return 2
  } catch (error) {
    if (error instanceof CheckError) {
      io.stderr(`proof-first: ${error.message}\n`)
      return 2
    }
    io.stderr(`proof-first: the check stopped on an unexpected error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    return 2
  }
}

function readOptions(args: string[], allowed: string[]): Map<string, string> {
  const options = new Map<string, string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const match = /^--([a-z]+)(?:=(.*))?$/s.exec(arg)
    if (!match || !allowed.includes(match[1]!)) throw new Error(`Unknown option "${arg}".`)
    const value = match[2] ?? args[++i]
    if (value === undefined || value === '') throw new Error(`--${match[1]} needs a value.`)
    options.set(match[1]!, value)
  }
  return options
}

async function repoRoot(cwd: string): Promise<string> {
  try {
    return (await new Repo(cwd).text(['rev-parse', '--show-toplevel'])).trim()
  } catch {
    throw new CheckError(`${cwd} isn't inside a git repository`)
  }
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = []
  for (const finding of report.findings) lines.push(`[${finding.rule}] ${finding.message}`)
  if (report.findings.length > 0) lines.push('')
  for (const s of report.skipped) lines.push(`Skipped ${s.check}: ${s.reason}`)
  for (const note of report.notes) lines.push(`Note: ${note}`)
  if (report.skipped.length > 0 || report.notes.length > 0) lines.push('')
  const n = report.findings.length
  lines.push(n === 0 ? 'No findings.' : `${n} finding${n === 1 ? '' : 's'}.`)
  return lines.join('\n') + '\n'
}
