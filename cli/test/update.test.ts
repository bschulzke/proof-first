import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isProtected, parseConfig } from '../src/config.js'
import { key, repoState } from './helpers/fixture.js'
import {
  OTHER_REF,
  REF,
  SETTINGS,
  START,
  WORKFLOW,
  cli,
  gitState,
  isolateHome,
  project,
  read,
  rulesBlock,
  snapshot,
  tempDir,
} from './helpers/init.js'
import {
  FILES,
  NPM_PROJECT,
  OLD_PROTECTED,
  OLD_RULES,
  OWN_AFTER,
  OWN_BEFORE,
  OWN_LINES,
  headings,
  lines,
  oldProject,
  oldSettings,
  outcome,
  runUpdate,
  todaysInit,
} from './helpers/update.js'

isolateHome()

const ALL_UPDATED = { [SETTINGS]: ['Updated'], [WORKFLOW]: ['Updated'], 'CLAUDE.md': ['Updated'] }
const ALL_KEPT = { [SETTINGS]: ['Kept'], [WORKFLOW]: ['Kept'], 'CLAUDE.md': ['Kept'] }

/** Runs update with --yes and --ref REF, expecting it to succeed. */
async function update(dir: string, ...extra: string[]) {
  const ran = await runUpdate(dir, {}, '--yes', '--ref', REF, ...extra)
  expect(ran.code, ran.output).toBe(0)
  return ran
}

/** Runs update expecting a refusal that names `named` and changes no file. */
async function expectRefused(dir: string, argv: string[], named: string, root = dir) {
  const before = snapshot(root)
  const ran = await runUpdate(dir, { terminal: 'Update' }, ...argv)
  expect(ran.code, ran.output).toBe(2)
  expect(ran.stderr).toContain(named)
  expect(snapshot(root)).toEqual(before)
  return ran
}

/** A project whose three files are already what today's init writes, pinned to REF, committed. */
async function currentProject(files: Record<string, string> = {}) {
  const today = await todaysInit(files)
  const claude = `${OWN_BEFORE}${rulesBlock()}${OWN_AFTER}`
  const p = await oldProject(files, { settings: today.settingsText, workflow: today.workflow, claude })
  return { p, today, claude }
}

describe('where update runs', () => {
  it('[UPD-1] updates an older setup, prints Updated for each file and exits 0', async () => {
    const p = await oldProject()
    const ran = await update(p.dir)
    expect(outcome(ran)).toEqual(ALL_UPDATED)
  })

  it('[UPD-1] works on the repository root when run from a subfolder', async () => {
    const p = await oldProject({ 'src/deep/x.js': '// x\n' })
    const ran = await update(join(p.dir, 'src/deep'))
    expect(outcome(ran)).toEqual(ALL_UPDATED)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit()).workflow)
    for (const file of FILES) expect(existsSync(join(p.dir, 'src/deep', file)), file).toBe(false)
  })

  it('[UPD-1] is refused outside a git repository', async () => {
    const dir = tempDir()
    const ran = await runUpdate(dir, {}, '--yes', '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).not.toBe('')
    expect(snapshot(dir)).toEqual({})
  })

  it('[UPD-1] is refused in a repository with no settings file, saying to run proof-first init', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n' })
    p.commit('Agent notes')
    await expectRefused(p.dir, ['--yes', '--ref', REF], 'proof-first init')
  })

  it.each([['--test-command', 'make test'], ['--approver', 'key.pub'], ['--force'], ['now']])(
    '[UPD-1] refuses an argument it does not know: %s',
    async (unknown, ...rest) => {
      const p = await oldProject()
      await expectRefused(p.dir, ['--yes', '--ref', REF, unknown, ...rest], unknown)
    },
  )

  it.each([
    ['a branch name', 'main'],
    ['a short SHA', REF.slice(0, 7)],
    ['in capitals', REF.toUpperCase()],
  ])('[UPD-1] refuses a --ref that is %s, naming --ref', async (_, ref) => {
    const p = await oldProject()
    await expectRefused(p.dir, ['--yes', '--ref', ref], '--ref')
  })

  it('[UPD-1] without --ref, pins the commit of the proof-first that is running', async () => {
    const running = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' }).trim()
    expect(running).toMatch(/^[0-9a-f]{40}$/)
    const p = await oldProject()
    const ran = await runUpdate(p.dir, {}, '--yes')
    expect(ran.code, ran.output).toBe(0)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit({}, running)).workflow)
  })

  it('[UPD-1] is listed in the help', async () => {
    const ran = await cli(project().dir, '--help')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toMatch(/proof-first update/)
  })
})

describe('git', () => {
  it('[UPD-2] changes nothing in git: commits, branches, index, refs, stash, settings or hooks', async () => {
    const p = await oldProject()
    p.git('branch', 'feature')
    p.write({ 'src/staged.js': '// staged\n' })
    p.git('add', 'src/staged.js')
    const before = { state: repoState(p), files: gitState(p) }
    await update(p.dir)
    const { status: _b, unstaged: _ub, ...stateBefore } = before.state
    const { status: _a, unstaged: _ua, ...stateAfter } = repoState(p)
    expect(stateAfter).toEqual(stateBefore)
    expect(gitState(p)).toEqual(before.files)
  })

  it('[UPD-2] leaves what it wrote as uncommitted, unstaged changes', async () => {
    const p = await oldProject()
    await update(p.dir)
    const status = p.git('status', '--porcelain=v1', '--untracked-files=all')
    for (const file of FILES) expect(status).toContain(` M ${file}`)
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
  })

  it('[UPD-2] is refused when a file it would change has unstaged changes, naming it', async () => {
    const p = await oldProject()
    p.write({ 'CLAUDE.md': `${read(p.dir, 'CLAUDE.md')}\nNot committed yet.\n` })
    await expectRefused(p.dir, ['--yes', '--ref', REF], 'CLAUDE.md')
  })

  it('[UPD-2] is refused when a file it would change has staged changes, naming it', async () => {
    const p = await oldProject()
    p.write({ [SETTINGS]: JSON.stringify(oldSettings({ protectedPaths: [...OLD_PROTECTED, 'src/contract.ts'] }), null, 2) + '\n' })
    p.git('add', SETTINGS)
    await expectRefused(p.dir, ['--yes', '--ref', REF], SETTINGS)
  })

  it('[UPD-2] is refused when a file it would change is one git does not track, naming it', async () => {
    const p = await oldProject({}, { claude: null })
    p.write({ 'CLAUDE.md': '# Notes nobody committed\n' })
    await expectRefused(p.dir, ['--yes', '--ref', REF], 'CLAUDE.md')
  })

  it('[UPD-2] goes ahead when only files it would not change have uncommitted changes', async () => {
    const { p, claude } = await currentProject()
    // The workflow is pinned to another commit, so update changes it and only it.
    p.write({ [WORKFLOW]: (await todaysInit({}, OTHER_REF)).workflow })
    p.commit('An older pin')
    const ownEdit = `${claude}\nA note I haven't committed.\n`
    p.write({ 'src/add.js': '// work in progress\n', 'CLAUDE.md': ownEdit })
    const ran = await update(p.dir)
    expect(outcome(ran)).toEqual({ [SETTINGS]: ['Kept'], [WORKFLOW]: ['Updated'], 'CLAUDE.md': ['Kept'] })
    expect(read(p.dir, 'CLAUDE.md')).toBe(ownEdit)
    expect(read(p.dir, 'src/add.js')).toBe('// work in progress\n')
  })

  it('[UPD-2] refuses a CLAUDE.md that links outside the repository, naming it', async () => {
    const p = await oldProject({}, { claude: null })
    const outside = join(tempDir(), 'notes.md')
    writeFileSync(outside, '# Somewhere else\n')
    symlinkSync(outside, join(p.dir, 'CLAUDE.md'))
    p.commit('Link the agent notes')
    await expectRefused(p.dir, ['--yes', '--ref', REF], 'CLAUDE.md')
    expect(readFileSync(outside, 'utf8')).toBe('# Somewhere else\n')
  })

  it('[UPD-2] refuses a .github folder that links outside the repository, naming it', async () => {
    const p = await oldProject({}, { workflow: null })
    const outside = tempDir()
    mkdirSync(join(outside, 'workflows'))
    symlinkSync(outside, join(p.dir, '.github'))
    await expectRefused(p.dir, ['--yes', '--ref', REF], '.github')
    expect(snapshot(outside)).toEqual({})
  })
})

describe('the workflow', () => {
  it('[UPD-3] becomes exactly what init writes now, replacing the older one and its edits', async () => {
    const p = await oldProject()
    expect(read(p.dir, WORKFLOW)).toContain(OTHER_REF)
    await update(p.dir)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit()).workflow)
  })

  it("[UPD-3] replaces a workflow the developer wrote themselves", async () => {
    const p = await oldProject({}, { workflow: 'name: Ours\non: push\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n' })
    await update(p.dir)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit()).workflow)
  })

  it('[UPD-3] writes a missing workflow', async () => {
    const p = await oldProject({}, { workflow: null })
    const ran = await update(p.dir)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit()).workflow)
    expect(outcome(ran)[WORKFLOW]).toEqual(['Wrote'])
  })

  it('[UPD-3] keeps a workflow that is already the one init writes now', async () => {
    const { p, today } = await currentProject()
    p.write({ 'CLAUDE.md': OLD_RULES + '\n' })
    p.commit('An older block')
    const ran = await update(p.dir)
    expect(read(p.dir, WORKFLOW)).toBe(today.workflow)
    expect(outcome(ran)[WORKFLOW]).toEqual(['Kept'])
  })
})

describe('CLAUDE.md', () => {
  const count = (text: string, part: string) => text.split(part).length - 1

  it('[UPD-4] replaces an older block where it stands and keeps every other byte', async () => {
    const p = await oldProject()
    await update(p.dir)
    const text = read(p.dir, 'CLAUDE.md')
    expect(text).toBe(`${OWN_BEFORE}${rulesBlock()}${OWN_AFTER}`)
    expect(count(text, START)).toBe(1)
  })

  it('[UPD-4] adds the block after the text of a CLAUDE.md that has none', async () => {
    const own = '\n  # My project\n\nUse tabs.\n\n\n'
    const p = await oldProject({}, { claude: own })
    await update(p.dir)
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(own)).toBe(true)
    expect(text.slice(own.length).trim()).toBe(rulesBlock())
  })

  it('[UPD-4] writes a missing CLAUDE.md holding the block', async () => {
    const p = await oldProject({}, { claude: null })
    const ran = await update(p.dir)
    expect(read(p.dir, 'CLAUDE.md').trim()).toBe(rulesBlock())
    expect(outcome(ran)['CLAUDE.md']).toEqual(['Wrote'])
  })
})

describe('the settings file', () => {
  it('[UPD-5] gains what init writes now in an npm project, keeping the test command, the approver and the older protected paths first', async () => {
    const p = await oldProject(NPM_PROJECT)
    await update(p.dir)
    const today = (await todaysInit(NPM_PROJECT)).settings
    const updated = JSON.parse(read(p.dir, SETTINGS))
    const todaysProtected = today.protectedPaths as string[]
    expect(updated.protectedPaths).toEqual([...OLD_PROTECTED, ...todaysProtected.filter((path) => !OLD_PROTECTED.includes(path))])
    expect(updated.exemptPaths).toEqual(today.exemptPaths)
    expect(updated.gates).toEqual(today.gates)
    expect(updated.mutation).toEqual(today.mutation)
    expect(updated.mutation).not.toBeNull()
    expect(updated.tests).toEqual({ command: 'node test/run.mjs' })
    expect(updated.approvers).toEqual([key('approver').pub])
    expect(Object.keys(updated).slice(0, 3)).toEqual(['tests', 'protectedPaths', 'approvers'])

    const config = parseConfig(read(p.dir, SETTINGS))
    for (const path of ['stryker.config.mjs', 'web/vite.config.mts', 'src/setupTests.ts']) expect(isProtected(config, path), path).toBe(true)
  })

  it('[UPD-5] gives a project that is not npm the gates and mutation setting init writes for it', async () => {
    const p = await oldProject()
    await update(p.dir)
    const today = (await todaysInit()).settings
    const updated = JSON.parse(read(p.dir, SETTINGS))
    expect(updated.gates).toEqual(today.gates)
    expect(updated.mutation).toBeNull()
    expect(Object.hasOwn(updated, 'mutation')).toBe(true)
  })

  it("[UPD-5] leaves the developer's own settings exactly as they are, adding only missing protected paths", async () => {
    const mine = {
      criteria: 'specs/',
      tests: { paths: ['spec/'], command: 'make test' },
      red: { failureTypes: ['AssertionError', 'Error'], stubMarker: 'not built yet' },
      protectedPaths: ['src/contract.ts', 'CLAUDE.md', '.github/', '**/vitest.config.*'],
      exemptPaths: ['docs/'],
      approvers: [key('approver').pub, key('stranger').pub],
      gates: [],
      mutation: null,
    }
    const p = await oldProject(NPM_PROJECT, { settings: mine })
    await update(p.dir)
    const updated = JSON.parse(read(p.dir, SETTINGS))
    const todaysProtected = (await todaysInit(NPM_PROJECT)).settings.protectedPaths as string[]
    expect(updated).toEqual({
      ...mine,
      protectedPaths: [...mine.protectedPaths, ...todaysProtected.filter((path) => !mine.protectedPaths.includes(path))],
    })
    expect(Object.keys(updated)).toEqual(Object.keys(mine))
    expect(new Set(updated.protectedPaths).size).toBe(updated.protectedPaths.length)
  })

  it('[UPD-5] keeps gates and a mutation setting unlike the ones init writes', async () => {
    const mine = oldSettings({
      gates: [{ name: 'unit', command: 'make lint' }],
      mutation: { command: 'make mutants', report: 'out/mutation.json', threshold: 60 },
      exemptPaths: [],
    })
    const p = await oldProject(NPM_PROJECT, { settings: mine })
    await update(p.dir)
    const updated = JSON.parse(read(p.dir, SETTINGS))
    expect(updated.gates).toEqual(mine.gates)
    expect(updated.mutation).toEqual(mine.mutation)
    expect(updated.exemptPaths).toEqual([])
  })

  it('[UPD-5] gives a settings file with no protected paths the list init writes', async () => {
    const p = await oldProject({}, { settings: { tests: { command: 'node test/run.mjs' }, approvers: [key('approver').pub] } })
    await update(p.dir)
    const updated = JSON.parse(read(p.dir, SETTINGS))
    expect(updated.protectedPaths).toEqual((await todaysInit()).settings.protectedPaths)
    expect(Object.keys(updated).slice(0, 2)).toEqual(['tests', 'approvers'])
  })

  it('[UPD-5] leaves a settings file with nothing to add byte for byte, and prints Kept', async () => {
    const today = (await todaysInit()).settings
    // Formatted its own way, with its own test command: nothing here is missing.
    const text = `{"tests":{"command":"make test"},  "approvers":${JSON.stringify(today.approvers)},\n"protectedPaths":${JSON.stringify(today.protectedPaths)},"exemptPaths":["docs/"],"gates":[],"mutation":null}`
    const p = await oldProject({}, { settings: text })
    const ran = await update(p.dir)
    expect(read(p.dir, SETTINGS)).toBe(text)
    expect(outcome(ran)[SETTINGS]).toEqual(['Kept'])
  })

  it.each([
    ['an unknown setting', JSON.stringify(oldSettings({ approver: 'x' }), null, 2), 'approver'],
    ['a test command that is missing', JSON.stringify({ protectedPaths: [], approvers: [] }), 'tests.command'],
    ['JSON that does not parse', '{ "tests": ', SETTINGS],
  ])('[UPD-5] refuses a settings file check does not accept: %s', async (_, text, named) => {
    const p = await oldProject({}, { settings: text })
    await expectRefused(p.dir, ['--yes', '--ref', REF], named)
  })
})

describe('showing the changes first', () => {
  it('[UPD-6] in a terminal, shows the changes, then asks Update these files? with Update highlighted, before writing', async () => {
    const p = await oldProject()
    const before = snapshot(p.dir)
    const ran = await runUpdate(p.dir, { terminal: 'Update' }, '--ref', REF)
    expect(ran.asked).toHaveLength(1)
    const [asked] = ran.asked
    expect(asked!.question).toBe('Update these files?')
    expect(asked!.choices).toEqual(['Update', 'Cancel'])
    expect(asked!.initial).toBe(0)
    expect(asked!.filesAtQuestion).toEqual(before)
    for (const file of FILES) expect(headings(asked!.printedBefore).some((l) => l.includes(file)), file).toBe(true)
    expect(ran.code, ran.output).toBe(0)
    expect(outcome(ran)).toEqual(ALL_UPDATED)
    expect(read(p.dir, WORKFLOW)).toBe((await todaysInit()).workflow)
  })

  it('[UPD-6] marks removed lines with -, added lines with + and unchanged lines with a space', async () => {
    const p = await oldProject(NPM_PROJECT)
    const ran = await runUpdate(p.dir, { terminal: 'Cancel' }, '--ref', REF)
    const preview = lines(ran.asked[0]!.printedBefore)
    // The workflow's pin.
    expect(preview.some((l) => l.startsWith('-') && l.includes(OTHER_REF))).toBe(true)
    expect(preview.some((l) => l.startsWith('+') && l.includes(REF))).toBe(true)
    expect(preview.some((l) => l.startsWith('-') && l.includes('# Written by an older proof-first'))).toBe(true)
    // A protected path the settings file gains.
    expect(preview.some((l) => l.startsWith('+') && l.includes('**/stryker.config.*'))).toBe(true)
    // The rules block, and the developer's own text, which isn't changed.
    expect(preview).toContain("-An older version's rules.")
    const newRule = rulesBlock().split('\n').find((l) => l.startsWith('This project is built with proof-first'))!
    expect(preview).toContain(`+${newRule}`)
    // The block's start marker stays, so if it's shown, it's shown unchanged.
    expect(preview.filter((l) => l.includes(START)).every((l) => l === ` ${START}`)).toBe(true)
    for (const own of OWN_LINES) {
      expect(preview, own).not.toContain(`-${own}`)
      expect(preview, own).not.toContain(`+${own}`)
    }
  })

  it('[UPD-6] shows a new file as all + lines', async () => {
    const p = await oldProject({}, { claude: null })
    const ran = await runUpdate(p.dir, { terminal: 'Cancel' }, '--ref', REF)
    const preview = lines(ran.asked[0]!.printedBefore)
    for (const line of rulesBlock().split('\n')) expect(preview, line).toContain(`+${line}`)
  })

  it('[UPD-6] leaves out a file it would not change', async () => {
    const { p } = await currentProject()
    p.write({ 'CLAUDE.md': OLD_RULES + '\n' })
    p.commit('An older block')
    const ran = await runUpdate(p.dir, { terminal: 'Cancel' }, '--ref', REF)
    const named = headings(ran.asked[0]!.printedBefore)
    expect(named.some((l) => l.includes('CLAUDE.md'))).toBe(true)
    expect(named.some((l) => l.includes(SETTINGS))).toBe(false)
    expect(named.some((l) => l.includes(WORKFLOW))).toBe(false)
  })

  it.each([
    ['picking Cancel', 'Cancel'],
    ['cancelling the question', 'cancel'],
  ])('[UPD-6] writes nothing and exits 2 after %s, saying it was cancelled', async (_, answer) => {
    const p = await oldProject()
    const before = snapshot(p.dir)
    const ran = await runUpdate(p.dir, { terminal: answer }, '--ref', REF)
    expect(ran.asked).toHaveLength(1)
    expect(ran.code).toBe(2)
    expect(ran.output.toLowerCase()).toContain('cancelled')
    expect(snapshot(p.dir)).toEqual(before)
    expect(outcome(ran)).toEqual({})
  })

  it('[UPD-6] with --yes, writes without asking', async () => {
    const p = await oldProject()
    const ran = await runUpdate(p.dir, { terminal: 'Cancel' }, '--yes', '--ref', REF)
    expect(ran.asked).toEqual([])
    expect(ran.code, ran.output).toBe(0)
    expect(outcome(ran)).toEqual(ALL_UPDATED)
  })

  it('[UPD-6] without a terminal or --yes, shows the changes, writes nothing and exits 2, naming --yes', async () => {
    const p = await oldProject()
    const before = snapshot(p.dir)
    const ran = await runUpdate(p.dir, {}, '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--yes')
    expect(lines(ran.output).some((l) => l.startsWith('+') && l.includes(REF))).toBe(true)
    expect(snapshot(p.dir)).toEqual(before)
    expect(outcome(ran)).toEqual({})
  })

  it('[UPD-6] with nothing to change, asks nothing, writes nothing, prints Kept and exits 0', async () => {
    const { p } = await currentProject(NPM_PROJECT)
    const before = snapshot(p.dir)
    const ran = await runUpdate(p.dir, { terminal: 'Update' }, '--ref', REF)
    expect(ran.code, ran.output).toBe(0)
    expect(ran.asked).toEqual([])
    expect(outcome(ran)).toEqual(ALL_KEPT)
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[UPD-6] changes nothing when run a second time', async () => {
    const p = await oldProject(NPM_PROJECT)
    await update(p.dir)
    p.commit('Update proof-first')
    const first = snapshot(p.dir)
    const again = await runUpdate(p.dir, { terminal: 'Update' }, '--ref', REF)
    expect(again.code, again.output).toBe(0)
    expect(again.asked).toEqual([])
    expect(outcome(again)).toEqual(ALL_KEPT)
    expect(snapshot(p.dir)).toEqual(first)
  })
})

describe('an updated project', () => {
  /** A project set up under an older proof-first that wrote exempt paths, with update's changes committed on their own. */
  async function updatedChange(options: { approve: boolean }) {
    const files = { 'package.json': '{ "name": "adding", "type": "module" }\n' }
    const exemptPaths = (await todaysInit(files)).settings.exemptPaths
    const p = await oldProject(files, { settings: oldSettings({ exemptPaths }) })
    const before = p.git('rev-parse', 'HEAD')
    await update(p.dir)
    let head = p.commit('Update proof-first')
    if (options.approve) {
      const hashed = await cli(p.dir, 'hash')
      expect(hashed.code, hashed.output).toBe(0)
      head = p.commit(`Approve the update\n\nProof-Approved: ${hashed.stdout.trim()}`, { sign: 'approver' })
    }
    return { p, before, head }
  }

  it('[UPD-7] passes check once approved', async () => {
    const { p, before, head } = await updatedChange({ approve: true })
    const checked = await cli(p.dir, 'check', '--base', before, '--head', head)
    expect(checked.stdout).toContain('No findings.')
    expect(checked.code).toBe(0)
  })

  it('[UPD-7] needs the approval, and that is its only finding', async () => {
    const { p, before, head } = await updatedChange({ approve: false })
    const checked = await cli(p.dir, 'check', '--base', before, '--head', head)
    expect(checked.code).toBe(1)
    const findings = checked.stdout.split('\n').filter((line) => /^\[[A-Z0-9]+-\d+\]/.test(line))
    expect(findings.length).toBeGreaterThan(0)
    expect(findings.every((line) => line.startsWith('[APPROVE-4]'))).toBe(true)
  })
})
