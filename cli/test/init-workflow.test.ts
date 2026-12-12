import { describe, expect, it } from 'vitest'
import {
  BASE_SHA,
  HEAD_SHA,
  OTHER_REF,
  REF,
  type Job,
  type Step,
  type Workflow,
  allSteps,
  gate,
  isCheckout,
  isolateHome,
  project,
  pubFile,
  readWorkflow,
  resolvedRun,
  runInit,
  snapshot,
  triggers,
} from './helpers/init.js'

isolateHome()

async function workflow(ref = REF): Promise<Workflow> {
  const p = project()
  const ran = await runInit(p.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', ref)
  expect(ran.code).toBe(0)
  return readWorkflow(p.dir)
}

function theGate(wf: Workflow) {
  const g = gate(wf)
  if (!g) throw new Error('No step runs proof-first check')
  return g
}

const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)

describe('running check on pull requests', () => {
  it('[CI-1] is written where GitHub reads workflows', async () => {
    const wf = await workflow()
    expect(Object.keys(wf.doc.jobs).length).toBeGreaterThan(0)
  })

  it('[CI-1] runs on every pull request, with no branch or path filters', async () => {
    const wf = await workflow()
    const on = triggers(wf)
    expect(has(on, 'pull_request')).toBe(true)
    const filters = on.pull_request
    if (filters !== null && filters !== undefined) {
      expect(typeof filters).toBe('object')
      for (const name of ['branches', 'branches-ignore', 'paths', 'paths-ignore']) {
        expect(has(filters as object, name), name).toBe(false)
      }
      const types = (filters as { types?: unknown }).types
      if (types !== undefined) {
        const list = Array.isArray(types) ? types : [types]
        for (const type of ['opened', 'synchronize', 'reopened']) expect(list).toContain(type)
      }
    }
  })

  it('[CI-1] runs proof-first check with the pull request base as --base and its head as --head', async () => {
    const g = theGate(await workflow())
    const args = g.line.slice(g.line.search(/\bcheck\b/))
    expect(args).toMatch(new RegExp(`--base(?:\\s+|=)${BASE_SHA.source}`))
    expect(args).toMatch(new RegExp(`--head(?:\\s+|=)${HEAD_SHA.source}`))
  })

  it('[CI-1] checks the project out at the workspace root with its full history, before the check', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    const before = (g.job.steps ?? []).slice(0, g.index)
    const own = before.filter(
      (s) => isCheckout(s) && (s.with?.repository === undefined || /^\$\{\{\s*github\.repository\s*\}\}$/.test(String(s.with.repository))),
    )
    expect(own).toHaveLength(1)
    const w = own[0]!.with ?? {}
    expect(w.path === undefined || w.path === '' || w.path === '.').toBe(true)
    expect(String(w['fetch-depth'])).toBe('0')
    expect(w.ref === undefined || HEAD_SHA.test(String(w.ref))).toBe(true)
  })

  it('[CI-1] runs the check from the project, not from another folder', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    expect(g.step['working-directory']).toBeUndefined()
    const defaults = (g.job.defaults as { run?: Record<string, unknown> } | undefined)?.run
    expect(defaults?.['working-directory']).toBeUndefined()
    const topDefaults = (wf.doc.defaults as { run?: Record<string, unknown> } | undefined)?.run
    expect(topDefaults?.['working-directory']).toBeUndefined()
    expect(g.lines.some((l) => /(^|[;&|]\s*)(cd|pushd)\s/.test(l))).toBe(false)
  })

  it('[CI-1] makes the check the last command of its step, with nothing to swallow its exit code', async () => {
    const g = theGate(await workflow())
    expect(g.lines.at(-1)).toBe(g.line)
    const at = g.line.search(/(?:proof-first|bin\.js)\s+check\b/)
    const before = g.line.slice(0, at)
    const after = g.line.slice(at)
    expect(after).not.toMatch(/[|;&`]|\$\(/)
    expect(before).not.toMatch(/\|\||^\s*!|[;`]|\$\(|\b(if|then|while|until|exit|true|time|nohup|timeout|xargs)\b/)
    expect(before.replace(/&&/g, '')).not.toMatch(/[|&]/)
  })

  it('[CI-1] lets nothing skip or excuse the check', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    expect(has(g.step, 'if')).toBe(false)
    expect(has(g.step, 'continue-on-error')).toBe(false)
    expect(has(g.job, 'if')).toBe(false)
    expect(has(g.job, 'continue-on-error')).toBe(false)
    const shell = g.step.shell ?? (g.job.defaults as { run?: { shell?: unknown } } | undefined)?.run?.shell
    if (shell !== undefined) expect(String(shell)).toMatch(/^(bash|sh)$/)
    // A job that waits on others is skipped when one of them fails or is skipped.
    for (const name of [g.jobName]) {
      const needs = wf.doc.jobs[name]!.needs
      for (const other of needs === undefined ? [] : Array.isArray(needs) ? needs : [needs]) {
        const job = wf.doc.jobs[String(other)]!
        expect(has(job, 'if'), `job ${String(other)}`).toBe(false)
      }
    }
  })
})

describe('what the workflow may touch', () => {
  it('[CI-2] never runs on pull_request_target or workflow_run', async () => {
    const wf = await workflow()
    const on = triggers(wf)
    expect(has(on, 'pull_request_target')).toBe(false)
    expect(has(on, 'workflow_run')).toBe(false)
    expect(wf.text).not.toMatch(/pull_request_target|workflow_run/)
  })

  it('[CI-2] grants nothing at the top level', async () => {
    const wf = await workflow()
    expect(wf.doc.permissions).toEqual({})
  })

  it('[CI-2] lets a job read contents and nothing more', async () => {
    const wf = await workflow()
    for (const [name, job] of Object.entries(wf.doc.jobs)) {
      const p = (job as Job).permissions
      if (p === undefined) continue
      expect(typeof p, name).toBe('object')
      for (const [scope, level] of Object.entries(p as object)) {
        expect(`${scope}: ${String(level)}`, name).toMatch(/^contents: (read|none)$/)
      }
    }
  })

  it('[CI-2] uses no secrets', async () => {
    const wf = await workflow()
    expect(wf.text).not.toMatch(/secrets/i)
    expect(wf.text).not.toMatch(/github\.token|GITHUB_TOKEN/)
  })

  it('[CI-2] drops the credentials of every checkout', async () => {
    const wf = await workflow()
    const checkouts = allSteps(wf).filter(({ step }) => isCheckout(step))
    expect(checkouts.length).toBeGreaterThan(0)
    for (const { step } of checkouts) expect(String(step.with?.['persist-credentials'])).toBe('false')
  })

  it('[CI-2] pins every action to a full commit SHA', async () => {
    const wf = await workflow()
    const uses = allSteps(wf).map(({ step }) => step.uses).filter((u): u is string => u !== undefined)
    expect(uses.length).toBeGreaterThan(0)
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/)
    for (const job of Object.values(wf.doc.jobs)) expect(has(job, 'uses')).toBe(false)
  })

  it('[CI-2] keeps ${{ }} out of every run script', async () => {
    const wf = await workflow()
    const runs = allSteps(wf).map(({ step }) => step.run).filter((r): r is string => r !== undefined)
    expect(runs.length).toBeGreaterThan(0)
    for (const r of runs) expect(r).not.toContain('${{')
  })
})

describe('the pinned proof-first', () => {
  const pinned = (wf: Workflow) =>
    allSteps(wf).filter(({ step }) => isCheckout(step) && String(step.with?.repository) === 'bschulzke/proof-first')

  it('[CI-3] checks proof-first out at exactly the commit given by --ref', async () => {
    const wf = await workflow()
    const found = pinned(wf)
    expect(found).toHaveLength(1)
    expect(found[0]!.step.with?.ref).toBe(REF)
  })

  it('[CI-3] follows --ref, not a commit of its own', async () => {
    const wf = await workflow(OTHER_REF)
    expect(pinned(wf)[0]?.step.with?.ref).toBe(OTHER_REF)
    expect(wf.text).not.toContain(REF)
  })

  it('[CI-3] puts proof-first in its own folder beside the project', async () => {
    const wf = await workflow()
    const path = pinned(wf)[0]?.step.with?.path
    expect(typeof path).toBe('string')
    expect(['', '.', './'].includes(String(path))).toBe(false)
    expect(String(path)).not.toMatch(/^\.\.|^\//)
  })

  it('[CI-3] runs check from that pinned checkout', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    const p = pinned(wf)[0]!
    const path = String(p.step.with?.path).replace(/^\.\//, '').replace(/\/$/, '')
    expect(p.jobName).toBe(g.jobName)
    expect(p.index).toBeLessThan(g.index)
    // The check runs that folder's code: its path is in the check line, or an earlier step builds or installs from it.
    const earlier = (g.job.steps ?? []).slice(p.index + 1, g.index) as Step[]
    const mentions = (text: string) => text.includes(path)
    const fromIt =
      mentions(g.line) ||
      earlier.some((s) => mentions(resolvedRun(wf, g.job, s)) || mentions(String(s['working-directory'] ?? '')))
    expect(fromIt).toBe(true)
    expect(g.line).not.toMatch(/npx\s+(-y\s+|--yes\s+)?proof-first|npm\s+exec\s+proof-first|proof-first@/)
  })

  it.each([
    ['missing', null],
    ['a branch name', 'main'],
    ['a short SHA', REF.slice(0, 7)],
    ['in capitals', REF.toUpperCase()],
    ['one character too long', `${REF}0`],
    ['not hex', `${REF.slice(0, 39)}g`],
  ])('[CI-3] refuses a --ref that is %s, naming --ref', async (_, ref) => {
    const p = project()
    const before = snapshot(p.dir)
    const args = ['--test-command', 'node test/run.mjs', '--approver', pubFile(), ...(ref === null ? [] : ['--ref', ref])]
    const ran = await runInit(p.dir, ...args)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--ref')
    expect(snapshot(p.dir)).toEqual(before)
  })
})
