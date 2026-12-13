import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  BASE_SHA,
  HEAD_SHA,
  OTHER_REF,
  REF,
  type Workflow,
  allSteps,
  gate,
  isCheckout,
  isolateHome,
  project,
  pubFile,
  readWorkflow,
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
const pinned = (wf: Workflow) =>
  allSteps(wf).filter(({ step }) => isCheckout(step) && String(step.with?.repository) === 'bschulzke/proof-first')

describe('the workflow', () => {
  it('[CI-1] runs on every pull request, with no branch or path filters', async () => {
    const wf = await workflow()
    const on = triggers(wf)
    expect(has(on, 'pull_request')).toBe(true)
    const filters = on.pull_request
    for (const name of ['branches', 'branches-ignore', 'paths', 'paths-ignore', 'types']) {
      expect(filters !== null && typeof filters === 'object' && has(filters, name), name).toBe(false)
    }
    expect(wf.text).not.toMatch(/pull_request_target|workflow_run/)
  })

  it('[CI-1] checks the project out with its full history before the check', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    const own = (g.job.steps ?? []).slice(0, g.index).filter((s) => isCheckout(s) && s.with?.repository === undefined)
    expect(own).toHaveLength(1)
    const w = own[0]!.with ?? {}
    expect(w.path === undefined || w.path === '.').toBe(true)
    expect(String(w['fetch-depth'])).toBe('0')
  })

  it('[CI-1] checks proof-first out at the commit --ref gives, into a folder of its own', async () => {
    const wf = await workflow()
    const found = pinned(wf)
    expect(found).toHaveLength(1)
    expect(found[0]!.step.with?.ref).toBe(REF)
    expect(String(found[0]!.step.with?.path ?? '')).toMatch(/^(?!\.?\/?$)(?!\/|\.\.)\S+$/)
    const other = await workflow(OTHER_REF)
    expect(pinned(other)[0]?.step.with?.ref).toBe(OTHER_REF)
    expect(other.text).not.toContain(REF)
  })

  it('[CI-1] runs check from that checkout with the pull request base as --base and its head as --head', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    const p = pinned(wf)[0]!
    const folder = String(p.step.with?.path).replace(/^\.\//, '').replace(/\/$/, '')
    expect(p.jobName).toBe(g.jobName)
    expect(p.index).toBeLessThan(g.index)
    expect(g.line).toContain(`${folder}/`)
    expect(g.line).toMatch(new RegExp(`--base(?:\\s+|=)${BASE_SHA.source}`))
    expect(g.line).toMatch(new RegExp(`--head(?:\\s+|=)${HEAD_SHA.source}`))
  })

  it('[CI-1] lets nothing skip or excuse the check, and makes its exit code the job’s', async () => {
    const wf = await workflow()
    const g = theGate(wf)
    for (const part of [g.step, g.job]) for (const k of ['if', 'continue-on-error']) expect(has(part, k), k).toBe(false)
    expect(g.lines.at(-1)).toBe(g.line)
    const at = g.line.search(/(?:proof-first|bin\.js)\s+check\b/)
    expect(g.line.slice(at)).not.toMatch(/[|;&`]|\$\(/)
    expect(g.line.slice(0, at)).not.toMatch(/[|;&`!]|\$\(/)
  })

  it('[CI-1] grants only read access to contents and uses no secrets', async () => {
    const wf = await workflow()
    expect(wf.doc.permissions).toBeDefined()
    for (const block of [wf.doc.permissions, ...Object.values(wf.doc.jobs).map((j) => j.permissions)]) {
      if (block === undefined) continue
      expect(typeof block).toBe('object')
      for (const [scope, level] of Object.entries(block as object)) expect(`${scope}: ${String(level)}`).toMatch(/^contents: (read|none)$/)
    }
    expect(wf.text).not.toMatch(/secrets|github\.token|GITHUB_TOKEN/i)
  })

  it('[CI-1] drops checkout credentials, pins every action to a commit SHA and keeps ${{ }} out of run scripts', async () => {
    const wf = await workflow()
    const steps = allSteps(wf).map(({ step }) => step)
    for (const step of steps.filter(isCheckout)) expect(String(step.with?.['persist-credentials'])).toBe('false')
    for (const step of steps) {
      if (step.uses !== undefined) expect(step.uses).toMatch(/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/)
      if (step.run !== undefined) expect(step.run).not.toContain('${{')
    }
  })

  it('[CI-1] without --ref, pins the commit of the proof-first that is running', async () => {
    const cli = fileURLToPath(new URL('..', import.meta.url))
    const running = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cli, encoding: 'utf8' }).trim()
    const p = project()
    const ran = await runInit(p.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile())
    expect(ran.code).toBe(0)
    const found = pinned(readWorkflow(p.dir))
    expect(found).toHaveLength(1)
    expect(found[0]!.step.with?.ref).toBe(running)
    expect(running).toMatch(/^[0-9a-f]{40}$/)
  })

  it.each([
    ['a branch name', 'main'],
    ['a short SHA', REF.slice(0, 7)],
    ['in capitals', REF.toUpperCase()],
  ])('[CI-1] refuses a --ref that is %s, naming --ref', async (_, ref) => {
    const p = project()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', ref)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--ref')
    expect(snapshot(p.dir)).toEqual(before)
  })
})
