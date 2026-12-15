// Helpers for the update tests: a project set up by an older proof-first,
// what today's init writes for the same project, and a way to run
// "proof-first update" with or without a terminal.
//
// Written from the criteria in proof/criteria/update.md, not from the code under test.

import { main } from '../../src/cli.js'
import type { Terminal } from '../../src/types.js'
import { type Fixture, key } from './fixture.js'
import { END, OTHER_REF, REF, SETTINGS, START, WORKFLOW, project, pubFile, read, snapshot, tempDir, runInit } from './init.js'

export const FILES = [SETTINGS, WORKFLOW, 'CLAUDE.md'] as const

/** What an older init protected, before the test runner's and StrykerJS's settings files. */
export const OLD_PROTECTED = ['.github/', '.claude/', 'CLAUDE.md', 'AGENTS.md']
/** An older version's rules block. */
export const OLD_RULES = `${START}\n## proof-first\n\nAn older version's rules.\n${END}`
/** The developer's own text around the block in CLAUDE.md. */
export const OWN_BEFORE = '# Adding\n\nUse tabs, not spaces.\n\n'
export const OWN_AFTER = '\n\n## Later notes\n\n- `make test`\n'
export const OWN_LINES = ['# Adding', 'Use tabs, not spaces.', '## Later notes', '- `make test`']

/** A Vitest project with TypeScript and ESLint, so init writes typecheck, lint, audit and mutation testing. */
export const NPM_PROJECT = {
  'package.json': JSON.stringify({ name: 'adding', type: 'module', devDependencies: { vitest: '^3.2.0', typescript: '^5.9.0', eslint: '^9.0.0' } }, null, 2) + '\n',
  'package-lock.json': '{ "name": "adding", "lockfileVersion": 3, "packages": {} }\n',
  'tsconfig.json': '{}\n',
}

/** Settings as an init from before exempt paths, gates and mutation testing wrote them. */
export function oldSettings(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { tests: { command: 'node test/run.mjs' }, protectedPaths: [...OLD_PROTECTED], approvers: [key('approver').pub], ...extra }
}

export interface Today {
  settingsText: string
  settings: Record<string, unknown>
  workflow: string
  claude: string
}

/** What today's init writes in a fresh project holding these files, pinned to ref. */
export async function todaysInit(files: Record<string, string> = {}, ref = REF): Promise<Today> {
  const fresh = project(files)
  const ran = await runInit(fresh.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', ref)
  if (ran.code !== 0) throw new Error(`init failed in the fresh project: ${ran.output}`)
  const settingsText = read(fresh.dir, SETTINGS)
  return { settingsText, settings: JSON.parse(settingsText), workflow: read(fresh.dir, WORKFLOW), claude: read(fresh.dir, 'CLAUDE.md') }
}

export interface OldOptions {
  /** The settings file's text, or settings to write as JSON. Defaults to oldSettings(). */
  settings?: Record<string, unknown> | string
  /** CLAUDE.md's text, or null for none. Defaults to the developer's text around an older block. */
  claude?: string | null
  /** The workflow's text, or null for none. Defaults to today's workflow pinned to OTHER_REF, with a line an older version wrote. */
  workflow?: string | null
}

/** A project set up by an older proof-first and committed. */
export async function oldProject(files: Record<string, string> = {}, options: OldOptions = {}): Promise<Fixture> {
  const settings = options.settings ?? oldSettings()
  const workflow =
    options.workflow === undefined ? `${(await todaysInit(files, OTHER_REF)).workflow}# Written by an older proof-first\n` : options.workflow
  const claude = options.claude === undefined ? `${OWN_BEFORE}${OLD_RULES}${OWN_AFTER}` : options.claude
  const p = project({
    ...files,
    [SETTINGS]: typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2) + '\n',
    ...(workflow === null ? {} : { [WORKFLOW]: workflow }),
    ...(claude === null ? {} : { 'CLAUDE.md': claude }),
  })
  p.commit('Set up proof-first with an older version')
  return p
}

export interface Asked {
  question: string
  choices: string[]
  initial: number
  /** Everything printed, stdout and stderr in order, before the question. */
  printedBefore: string
  /** The project's files at the moment the question was asked. */
  filesAtQuestion: Record<string, string>
}

export interface UpdateRan {
  code: number
  stdout: string
  stderr: string
  /** stdout and stderr together, in the order they were printed. */
  output: string
  asked: Asked[]
}

/**
 * Runs "proof-first update <argv>" in a folder. With terminal set, it runs
 * in a terminal that answers every question by picking that choice, or
 * cancels it when terminal is 'cancel'.
 */
export async function runUpdate(cwd: string, options: { terminal?: string | 'cancel'; root?: string }, ...argv: string[]): Promise<UpdateRan> {
  const out: string[] = []
  const err: string[] = []
  const both: string[] = []
  const asked: Asked[] = []
  const root = options.root ?? cwd
  const answer = options.terminal
  const terminal: Terminal | undefined =
    answer === undefined
      ? undefined
      : {
          async choose(question, choices, initial) {
            asked.push({ question, choices: [...choices], initial, printedBefore: both.join(''), filesAtQuestion: snapshot(root) })
            if (answer === 'cancel') return null
            const index = choices.indexOf(answer)
            return index >= 0 ? index : null
          },
          busy: () => () => {},
        }
  const code = await main(['update', ...argv], {
    cwd,
    stdout: (t) => {
      out.push(t)
      both.push(t)
    },
    stderr: (t) => {
      err.push(t)
      both.push(t)
    },
    ...(terminal ? { terminal } : {}),
  })
  return { code, stdout: out.join(''), stderr: err.join(''), output: both.join(''), asked }
}

/** The Wrote, Updated and Kept lines for update's three files. */
export function outcome(ran: { stdout: string }): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const line of ran.stdout.split(/\r?\n/)) {
    const m = /^(Wrote|Updated|Kept) (.+)$/.exec(line)
    if (m && (FILES as readonly string[]).includes(m[2]!)) (found[m[2]!] ??= []).push(m[1]!)
  }
  return found
}

/** The preview's lines. */
export function lines(text: string): string[] {
  return text.split(/\r?\n/)
}

/** Lines that aren't a file's lines: no -, + or space in front. */
export function headings(text: string): string[] {
  return lines(text).filter((l) => l !== '' && !/^[-+ ]/.test(l))
}

export { tempDir }
