// "proof-first update": brings a project set up by an older proof-first up
// to what this version's init writes. Criteria: proof/criteria/update.md.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Io } from './cli.js'
import { CONFIG_FILE, ConfigError, parseConfig } from './config.js'
import { Repo } from './git.js'
import { AGENT_FILE, Refused, WORKFLOW_FILE, defaultSettings, insideRepo, pinnedRef, repoRoot, withRules, workflow } from './init.js'

const FILES = [CONFIG_FILE, WORKFLOW_FILE, AGENT_FILE]
/** Lines shown unchanged around each change in the preview. */
const CONTEXT = 3

interface Change {
  path: string
  before: string | null
  after: string
}

/**
 * Runs "proof-first update <options>" in the git repository at io.cwd.
 * Resolves to the exit code: 0 when it's up to date, 2 when it was refused or
 * cancelled and nothing was written.
 */
export async function update(argv: string[], io: Io): Promise<number> {
  try {
    const options = readOptions(argv)
    const root = await repoRoot(io.cwd)
    if (!existsSync(join(root, CONFIG_FILE))) {
      throw new Refused(`this project has no ${CONFIG_FILE}. To set it up, run: proof-first init`)
    }
    const ref = await pinnedRef(options.ref)
    for (const path of FILES) insideRepo(root, path)

    const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null)
    const wanted: Record<string, string> = {
      [CONFIG_FILE]: updatedSettings(root, read(CONFIG_FILE)!),
      [WORKFLOW_FILE]: workflow(ref),
      [AGENT_FILE]: withRules(read(AGENT_FILE)),
    }
    const changes: Change[] = FILES.map((path) => ({ path, before: read(path), after: wanted[path]! })).filter((c) => c.before !== c.after)

    if (changes.length === 0) {
      for (const path of FILES) io.stdout(`Kept ${path}\n`)
      return 0
    }
    // UPD-2: only overwrite what git can bring back.
    const repo = new Repo(root)
    for (const { path } of changes) {
      const status = await repo.text(['status', '--porcelain=v1', '--untracked-files=all', '--', path])
      if (status.trim() !== '') throw new Refused(`${path} has changes git hasn't committed. Commit or discard them first, so update's changes can be undone with git`)
    }

    for (const change of changes) io.stdout(preview(change))
    if (!options.yes) {
      if (!io.terminal) throw new Refused('nothing was written. Run proof-first update in a terminal to answer, or with --yes to write these changes')
      const picked = await io.terminal.choose('Update these files?', ['Update', 'Cancel'], 0)
      if (picked !== 0) throw new Refused('cancelled, nothing was written')
    }

    for (const path of FILES) {
      const change = changes.find((c) => c.path === path)
      if (!change) {
        io.stdout(`Kept ${path}\n`)
        continue
      }
      const full = join(root, path)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, change.after)
      io.stdout(`${change.before === null ? 'Wrote' : 'Updated'} ${path}\n`)
    }
    return 0
  } catch (error) {
    if (!(error instanceof Refused || error instanceof ConfigError)) throw error
    io.stderr(`proof-first update: ${error.message}\n`)
    return 2
  }
}

function readOptions(args: string[]): { ref?: string; yes: boolean } {
  const options: { ref?: string; yes: boolean } = { yes: false }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--yes') {
      options.yes = true
      continue
    }
    const match = /^--ref(?:=(.*))?$/s.exec(arg)
    if (!match) throw new Refused(`unknown argument "${arg}". update takes --ref and --yes`)
    const value = match[1] ?? args[++i]
    if (value === undefined || value.trim() === '') throw new Refused('--ref needs a value')
    options.ref = value
  }
  return options
}

/** UPD-5: the settings file with what init writes now added, or exactly as it was when nothing's missing. */
function updatedSettings(root: string, text: string): string {
  parseConfig(text)
  const settings = JSON.parse(text) as Record<string, unknown>
  const defaults = defaultSettings(root)
  let added = false

  const paths = settings.protectedPaths as string[] | undefined
  const missing = defaults.protectedPaths.filter((path) => !paths?.includes(path))
  if (missing.length > 0) {
    settings.protectedPaths = [...(paths ?? []), ...missing]
    added = true
  }
  for (const key of ['exemptPaths', 'gates', 'mutation'] as const) {
    if (Object.hasOwn(settings, key)) continue
    settings[key] = defaults[key]
    added = true
  }
  return added ? JSON.stringify(settings, null, 2) + '\n' : text
}

/** UPD-6: a heading naming the file, then its changed lines with - and +, and unchanged lines around them. */
function preview({ path, before, after }: Change): string {
  const diff = diffLines(before === null ? [] : splitLines(before), splitLines(after))
  const shown = new Set<number>()
  diff.forEach((line, i) => {
    if (line[0] === ' ') return
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(diff.length - 1, i + CONTEXT); j++) shown.add(j)
  })
  const out = [before === null ? `New file ${path}:` : `Changes to ${path}:`]
  let last = -1
  for (const i of [...shown].sort((a, b) => a - b)) {
    if (last >= 0 && i > last + 1) out.push('...')
    out.push(diff[i]!)
    last = i
  }
  return out.join('\n') + '\n\n'
}

function splitLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** A line diff from the longest common subsequence: each line with -, + or a space in front. */
function diffLines(a: string[], b: string[]): string[] {
  // common[i][j]: length of the longest common subsequence of a[i..] and b[j..].
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(` ${a[i++]}`)
      j++
    } else if (i < a.length && (j === b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) out.push(`-${a[i++]}`)
    else out.push(`+${b[j++]}`)
  }
  return out
}
