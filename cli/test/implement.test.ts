// "proof-first implement": the implementer on an approval at HEAD.
// A fake query() stands in for Claude Code. Written from IMPL-1, IMPL-2 and
// IMPL-3 in proof/criteria/implement.md.

import { realpathSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import { CONFIG, CRITERIA, IMPLEMENTATION, RUNNER, STUB, WRONG, settings } from './helpers/fixture.js'
import { fakeTerminal, loopProject, skillOrNull, tempDir } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, argv: string[], terminal?: ReturnType<typeof fakeTerminal>['terminal']) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) }, fakeDeps())
  return { code, stdout: out.join(''), stderr: err.join('') }
}

/** A project with criteria, tests and a stub committed, then a signed approval at HEAD. */
function approved(options: { sign?: 'approver' | 'stranger' | false; hash?: string; settings?: Record<string, unknown> } = {}): Project {
  const p = loopProject(options.settings ? { settings: options.settings } : {})
  p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  p.commit('Criteria, tests and stub for adding')
  p.approve({ ...(options.sign === undefined ? {} : { sign: options.sign }), ...(options.hash ? { hash: options.hash } : {}) })
  return p
}

/** The implementer sessions among the calls; a reviewer may follow them (REV-1). */
const implementers = (fake: ReturnType<typeof fakeClaude>) => fake.calls().filter((c) => c.role === 'implementer')

/** What every refusal shares: exit 2, no session, and not mistaken for an unknown command. */
function refused(ran: { code: number; stderr: string }, calls: number) {
  expect(ran.code).toBe(2)
  expect(calls).toBe(0)
  expect(ran.stderr).not.toMatch(/unknown command/i)
}

describe('proof-first implement', () => {
  it('[IMPL-1] starts one implementer session on a signed approval at HEAD', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(implementers(fake)).toHaveLength(1)
    expect(fake.calls()[0]!.role).toBe('implementer')
    expect(ran.code).toBe(0)
  })

  it('[IMPL-1] a change outside the protected files does not stop it', async () => {
    const p = approved()
    p.write({ 'README.md': '# Adding, changed\n', 'notes.txt': 'mine\n' })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(implementers(fake)).toHaveLength(1)
    expect(ran.code).toBe(0)
  })

  it('[IMPL-1] is refused when HEAD is not an approval commit, even with one just before it', async () => {
    const p = approved()
    p.write({ 'src/other.js': 'export const other = 3\n' })
    p.commit('Something after the approval')
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toMatch(/approval commit/i)
    expect(ran.stderr).not.toMatch(/hash|approvers/i)
  })

  it('[IMPL-1] is refused when the approval at HEAD is not signed', async () => {
    const p = approved({ sign: false })
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toMatch(/signed/i)
    expect(ran.stderr).not.toMatch(/hash/i)
  })

  it('[IMPL-1] is refused when the approval at HEAD is signed with a key not in approvers', async () => {
    const p = approved({ sign: 'stranger' })
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toMatch(/approvers/i)
    expect(ran.stderr).not.toMatch(/hash/i)
  })

  it("[IMPL-1] is refused when the approval's hash isn't the hash of the protected files at HEAD", async () => {
    const p = approved({ hash: '0'.repeat(64) })
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toMatch(/hash/i)
    expect(ran.stderr).not.toMatch(/approvers|not signed|isn't signed/i)
  })

  it('[IMPL-1] is refused when protected files in the working tree differ from HEAD, naming each one', async () => {
    const p = approved()
    p.write({ 'test/run.mjs': RUNNER + '// changed after approval\n', 'test/new.mjs': '// new\n' })
    p.remove('proof/criteria/add.md')
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    for (const path of ['test/run.mjs', 'test/new.mjs', 'proof/criteria/add.md']) expect(ran.stderr).toContain(path)
  })

  it('[IMPL-1] is refused when a protected file was changed and staged after the approval', async () => {
    const p = approved()
    p.write({ 'test/run.mjs': RUNNER + '// staged after approval\n' })
    p.git('add', 'test/run.mjs')
    const fake = fakeClaude()
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toContain('test/run.mjs')
  })

  it('[IMPL-1] judges by the settings committed at HEAD', async () => {
    const p = approved()
    // Protecting src/ in the working tree's settings would make src/add.js count; HEAD's settings don't protect it.
    p.write({ [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/'] }), null, 2) + '\n', 'src/add.js': STUB + '// note\n' })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stderr).toContain(CONFIG)
    expect(ran.stderr).not.toContain('src/add.js')
    refused(ran, fake.calls().length)
  })

  it('[IMPL-1] is refused outside a git repository, and with no settings at HEAD', async () => {
    const fake = fakeClaude()
    const outside = await cli(tempDir('proof-first-no-repo-'), ['implement'])
    refused(outside, fake.calls().length)
    expect(outside.stderr).toMatch(/git repository/i)
    const p = loopProject({ settings: null })
    p.write({ [CONFIG]: JSON.stringify(settings(), null, 2) + '\n' })
    const ran = await cli(p.dir, ['implement'])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toContain(CONFIG)
  })

  it('[IMPL-1] takes --permission-mode as the loop does', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement', '--permission-mode', 'manual'])
    expect(implementers(fake)).toHaveLength(1)
    expect(fake.calls()[0]!.options.permissionMode).toBe('default')
  })

  it('[IMPL-1] runs with acceptEdits when no mode is given', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    expect(implementers(fake)).toHaveLength(1)
    expect(fake.calls()[0]!.options.permissionMode).toBe('acceptEdits')
  })

  it.each([['--permission-mode', 'reckless'], ['--spec', 'add.md'], ['now']])('[IMPL-1] refuses an argument, naming it, where it would otherwise start: %s', async (...args) => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement', ...args])
    refused(ran, fake.calls().length)
    expect(ran.stderr).toContain(args[args.length - 1] === 'reckless' ? 'reckless' : args[0])
    // The same project, with no bad argument, starts the implementer.
    expect((await cli(p.dir, ['implement'])).code).toBe(0)
    expect(implementers(fake)).toHaveLength(1)
  })

  it('[IMPL-1] shows the spinner in a terminal while it works, and stops it at the end', async () => {
    const p = approved()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const t = fakeTerminal()
    const ran = await cli(p.dir, ['implement'], t.terminal)
    expect(ran.code).toBe(0)
    expect(t.spinner.events.some((e) => e.kind === 'start')).toBe(true)
    expect(t.spinner.on()).toBe(false)
  })

  it('[IMPL-1] is listed in the help', async () => {
    const ran = await cli(tempDir(), ['--help'])
    expect(ran.stdout).toContain('proof-first implement')
  })

  it('[IMPL-2] the session works at the top of the working tree, even from a subfolder, with the skill in its prompt', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(join(p.dir, 'src'), ['implement'])
    expect(implementers(fake)).toHaveLength(1)
    const call = fake.calls()[0]!
    expect(realpathSync(call.cwd)).toBe(realpathSync(p.dir))
    const skill = skillOrNull('implementer')
    expect(skill).not.toBeNull()
    expect(call.prompt).toContain(skill!)
  })

  it('[IMPL-2] the task names the criteria folder, test paths, protected paths and test command', async () => {
    const p = approved({ settings: settings({ protectedPaths: ['src/contract.js'] }) })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    expect(implementers(fake)).toHaveLength(1)
    for (const part of ['proof/criteria/', 'test/', 'src/contract.js', 'node test/run.mjs']) expect(fake.calls()[0]!.prompt).toContain(part)
  })

  it('[IMPL-3] says every test passes and exits 0 when the implementer makes them pass', async () => {
    const p = approved()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.code).toBe(0)
  })

  it('[IMPL-3] names each failing test and exits 1 when tests still fail', async () => {
    const p = approved()
    fakeClaude({ implementation: { 'src/add.js': WRONG.subtract } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('[ADD-1] adds two numbers')
    expect(ran.stdout).toContain('[ADD-1] adds negatives')
    expect(ran.stdout).toContain('Tests passing: 0 of 2')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] puts back a protected file the implementer changed, names it, and exits 1', async () => {
    const p = approved()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'proof/criteria/add.md': CRITERIA + '\nEasier now.\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(readFileSync(join(p.dir, 'proof/criteria/add.md'), 'utf8')).toBe(CRITERIA)
    expect(ran.stdout).toContain('proof/criteria/add.md')
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] makes no commit and stages nothing', async () => {
    const p = approved()
    const head = p.git('rev-parse', 'HEAD')
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(p.git('rev-parse', 'HEAD')).toBe(head)
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
    expect(existsSync(join(p.dir, 'src/add.js'))).toBe(true)
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toBe(' M src/add.js')
  })
})
