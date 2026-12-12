import { describe, expect, it } from 'vitest'
import {
  BASE_SHA,
  HEAD_SHA,
  OTHER_REF,
  REF,
  type Job,
  type Map,
  type Step,
  type Workflow,
  allSteps,
  commandLines,
  folder,
  isBase,
  isCheckout,
  isHead,
  isNpmCi,
  isolateHome,
  onlyJob,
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

const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)
const keysOf = (value: unknown) => (value && typeof value === 'object' ? Object.keys(value) : [])
const PINNED = /^actions\/checkout@[0-9a-f]{40}$/
const SETUP_NODE = /^actions\/setup-node@[0-9a-f]{40}$/
const isSetupNode = (step: Step | undefined) => typeof step?.uses === 'string' && /^actions\/setup-node@/.test(step.uses)

/** The job's steps, sorted into the parts CI-1 lists, in its order. */
function parts(wf: Workflow) {
  const { name, job, steps } = onlyJob(wf)
  expect(steps.length).toBeGreaterThanOrEqual(4)
  const [own, pinned] = steps
  let next = 2
  const setupNode = isSetupNode(steps[next]) ? steps[next++] : undefined
  const build = steps.slice(next, -1)
  const gate = steps.at(-1)!
  return { name, job, steps, own: own!, pinned: pinned!, setupNode, build, gate, pinnedFolder: folder(pinned!.with?.path) }
}

/** The gate's one command, with the base and head expressions shown as @BASE@ and @HEAD@. */
function gateWords(wf: Workflow, job: Job, step: Step): string[] {
  const lines = commandLines(resolvedRun(wf, job, step))
  expect(lines).toHaveLength(1)
  const line = lines[0]!.replace(new RegExp(BASE_SHA.source, 'g'), '@BASE@').replace(new RegExp(HEAD_SHA.source, 'g'), '@HEAD@')
  return line.split(/\s+/).flatMap((w) => (/^--(base|head)=/.test(w) ? [w.slice(0, 6), w.slice(7)] : [w]))
}

/** Every map key and string value in the workflow, with where it is. */
function everything(value: unknown, path: (string | number)[] = []): { path: (string | number)[]; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }]
  if (Array.isArray(value)) return value.flatMap((v, i) => everything(v, [...path, i]))
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [{ path: [...path, `(key) ${k}`], text: k }, ...everything(v, [...path, k])])
  }
  return []
}

/** Every env map in the workflow: the workflow's, the job's and each step's. */
function envs(wf: Workflow): Map[] {
  const found: unknown[] = [wf.doc.env]
  for (const job of Object.values(wf.doc.jobs)) {
    found.push(job.env)
    for (const step of job.steps ?? []) found.push(step.env)
  }
  return found.filter((e): e is Map => e !== undefined && e !== null)
}

describe('running check on pull requests', () => {
  it('[CI-1] runs on pull_request and nothing else, with no filters', async () => {
    const wf = await workflow()
    const on = triggers(wf)
    expect(Object.keys(on)).toEqual(['pull_request'])
    const filters = on.pull_request
    expect(filters === null || filters === undefined || (typeof filters === 'object' && keysOf(filters).length === 0)).toBe(true)
  })

  it('[CI-1] has one job that nothing can skip or excuse, on a GitHub-hosted Ubuntu runner', async () => {
    const wf = await workflow()
    const { job } = onlyJob(wf)
    for (const k of keysOf(job)) expect(['name', 'runs-on', 'permissions', 'steps', 'env', 'defaults', 'timeout-minutes'], `job key ${k}`).toContain(k)
    expect(job['runs-on']).toMatch(/^ubuntu-[\w.-]+$/)
  })

  it('[CI-1] has the steps in order and nothing else: project, proof-first, Node, build, gate', async () => {
    const wf = await workflow()
    const { own, pinned, setupNode, build, gate } = parts(wf)
    expect(isCheckout(own) && own.with?.repository === undefined).toBe(true)
    expect(isCheckout(pinned) && pinned.with?.repository === 'bschulzke/proof-first').toBe(true)
    if (setupNode) expect(setupNode.uses).toMatch(SETUP_NODE)
    expect(build.length).toBeGreaterThan(0)
    for (const step of [...build, gate]) {
      expect(step.uses, 'a step after the checkouts that uses an action').toBeUndefined()
      expect(typeof step.run).toBe('string')
    }
  })

  it('[CI-1] checks the project out at the root with its full history and nothing else', async () => {
    const { own } = parts(await workflow())
    expect(own.uses).toMatch(PINNED)
    const w = own.with ?? {}
    for (const k of keysOf(w)) expect(['fetch-depth', 'persist-credentials', 'ref'], `checkout input ${k}`).toContain(k)
    expect(String(w['fetch-depth'])).toBe('0')
    expect(String(w['persist-credentials'])).toBe('false')
    if (has(w, 'ref')) expect(isHead(w.ref)).toBe(true)
    for (const k of keysOf(own)) expect(['name', 'id', 'uses', 'with'], `step key ${k}`).toContain(k)
  })

  it('[CI-1] sets up Node with only a version, if at all', async () => {
    const { setupNode } = parts(await workflow())
    if (!setupNode) return
    for (const k of keysOf(setupNode)) expect(['name', 'id', 'uses', 'with'], `step key ${k}`).toContain(k)
    expect(keysOf(setupNode.with)).toEqual(['node-version'])
    expect(['string', 'number']).toContain(typeof setupNode.with?.['node-version'])
    expect(String(setupNode.with?.['node-version'])).not.toContain('${{')
  })

  it('[CI-1] makes the gate a step whose whole script runs check with the base and head commits', async () => {
    const wf = await workflow()
    const { job, gate, pinnedFolder } = parts(wf)
    for (const k of keysOf(gate)) expect(['name', 'id', 'run', 'env', 'shell'], `gate key ${k}`).toContain(k)
    expect(gate.run).not.toContain('${{')
    const words = gateWords(wf, job, gate)
    expect(words[0]).toBe('node')
    expect(folder(words[1])).toBe(`${pinnedFolder}/cli/dist/bin.js`)
    expect(words[2]).toBe('check')
    const rest = words.slice(3).join(' ')
    expect(['--base @BASE@ --head @HEAD@', '--head @HEAD@ --base @BASE@']).toContain(rest)
  })

  it('[CI-1] runs every script in a shell that stops at the first failure', async () => {
    const wf = await workflow()
    const { job, steps } = onlyJob(wf)
    for (const defaults of [wf.doc.defaults, job.defaults]) {
      if (defaults === undefined) continue
      expect(keysOf(defaults)).toEqual(['run'])
      expect(keysOf((defaults as Map).run)).toEqual(['shell'])
      expect(String(((defaults as Map).run as Map).shell)).toMatch(/^(bash|sh)$/)
    }
    for (const step of steps) if (has(step, 'shell')) expect(String(step.shell)).toMatch(/^(bash|sh)$/)
  })
})

describe('what the workflow may touch', () => {
  it('[CI-2] never runs on pull_request_target or workflow_run', async () => {
    const wf = await workflow()
    expect(wf.text).not.toMatch(/pull_request_target|workflow_run/)
  })

  it('[CI-2] grants nothing at the top level and lets the job read contents and nothing more', async () => {
    const wf = await workflow()
    expect(wf.doc.permissions).toEqual({})
    const { job } = onlyJob(wf)
    if (job.permissions !== undefined) {
      expect(typeof job.permissions).toBe('object')
      for (const [scope, level] of Object.entries(job.permissions as object)) {
        expect(`${scope}: ${String(level)}`).toMatch(/^contents: (read|none)$/)
      }
    }
  })

  it('[CI-2] uses no secrets and no token', async () => {
    const wf = await workflow()
    expect(wf.text).not.toMatch(/secrets|github\.token|GITHUB_TOKEN|\btoken\b/i)
  })

  it('[CI-2] drops the credentials of every checkout', async () => {
    const wf = await workflow()
    const checkouts = allSteps(wf).filter(({ step }) => isCheckout(step))
    expect(checkouts).toHaveLength(2)
    for (const { step } of checkouts) expect(String(step.with?.['persist-credentials'])).toBe('false')
  })

  it('[CI-2] uses only actions/checkout and actions/setup-node, each pinned to a full commit SHA', async () => {
    const wf = await workflow()
    for (const { step } of allSteps(wf)) {
      if (step.uses === undefined) continue
      expect(PINNED.test(String(step.uses)) || SETUP_NODE.test(String(step.uses)), String(step.uses)).toBe(true)
    }
    for (const job of Object.values(wf.doc.jobs)) expect(has(job, 'uses')).toBe(false)
  })

  it('[CI-2] has no ${{ }} but the base and head commits, and those only as env values or the project ref', async () => {
    const wf = await workflow()
    const expressions = wf.text.match(/\$\{\{[\s\S]*?\}\}/g) ?? []
    expect(expressions.length).toBeGreaterThan(0)
    for (const e of expressions) expect(isBase(e) || isHead(e), e).toBe(true)
    for (const { path, text } of everything(wf.doc)) {
      if (!text.includes('${{')) continue
      const where = path.join('.')
      const asEnv = path.at(-2) === 'env' && !String(path.at(-1)).startsWith('(key)')
      const asRef = /^jobs\.[^.]+\.steps\.0\.with\.ref$/.test(where)
      expect(asEnv || asRef, `\${{ }} at ${where}`).toBe(true)
      expect(isBase(text) || isHead(text), where).toBe(true)
    }
  })

  it('[CI-2] sets no variable that tools read, only the base and head commits under its own names', async () => {
    const wf = await workflow()
    const all = envs(wf)
    expect(all.length).toBeGreaterThan(0)
    for (const env of all) {
      expect(typeof env).toBe('object')
      for (const [name, value] of Object.entries(env)) {
        expect(name).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/)
        expect(name).not.toMatch(/^(PATH|HOME|BASH_ENV|ENV|SHELL|SHELLOPTS|BASHOPTS|IFS|CDPATH|NODE_OPTIONS|NODE_PATH|LD_PRELOAD|LD_LIBRARY_PATH)$/i)
        expect(name).not.toMatch(/^(GIT_|GITHUB_|RUNNER_|NPM_CONFIG_|PROOF_FIRST_)/i)
        expect(isBase(value) || isHead(value), `${name}: ${String(value)}`).toBe(true)
      }
    }
  })

  it('[CI-2] keeps ${{ }} out of every run script', async () => {
    const wf = await workflow()
    const runs = allSteps(wf).map(({ step }) => step.run).filter((r): r is string => r !== undefined)
    expect(runs.length).toBeGreaterThan(0)
    for (const r of runs) expect(r).not.toContain('${{')
  })

  it('[CI-2] holds no keys beyond the ones the criteria list', async () => {
    const wf = await workflow()
    for (const k of keysOf(wf.doc)) expect(['name', 'on', 'permissions', 'jobs', 'env', 'defaults'], `top-level key ${k}`).toContain(k)
    for (const { step } of allSteps(wf)) {
      for (const k of keysOf(step)) expect(['name', 'id', 'uses', 'with', 'run', 'env', 'working-directory', 'shell'], `step key ${k}`).toContain(k)
      if (step.uses !== undefined) for (const k of ['run', 'working-directory', 'shell']) expect(has(step, k), k).toBe(false)
    }
  })
})

describe('the pinned proof-first', () => {
  it('[CI-3] checks proof-first out at exactly the commit given by --ref, into a folder of its own', async () => {
    const { pinned, pinnedFolder } = parts(await workflow())
    expect(pinned.uses).toMatch(PINNED)
    for (const k of keysOf(pinned)) expect(['name', 'id', 'uses', 'with'], `step key ${k}`).toContain(k)
    const w = pinned.with ?? {}
    expect(keysOf(w).sort()).toEqual(['path', 'persist-credentials', 'ref', 'repository'])
    expect(w.repository).toBe('bschulzke/proof-first')
    expect(w.ref).toBe(REF)
    expect(String(w['persist-credentials'])).toBe('false')
    expect(typeof w.path).toBe('string')
    expect(['', '.']).not.toContain(pinnedFolder)
    expect(pinnedFolder).not.toMatch(/^\/|(^|\/)\.\.(\/|$)|\$|\s/)
  })

  it('[CI-3] follows --ref, not a commit of its own', async () => {
    const wf = await workflow(OTHER_REF)
    expect(parts(wf).pinned.with?.ref).toBe(OTHER_REF)
    expect(wf.text).not.toContain(REF)
  })

  it('[CI-3] builds in the pinned folder’s cli folder with only npm ci and then npm run build', async () => {
    const wf = await workflow()
    const { job, build, pinnedFolder } = parts(wf)
    const commands: string[] = []
    for (const step of build) {
      for (const k of keysOf(step)) expect(['name', 'id', 'run', 'env', 'working-directory', 'shell'], `build key ${k}`).toContain(k)
      expect(folder(step['working-directory'])).toBe(`${pinnedFolder}/cli`)
      for (const line of commandLines(resolvedRun(wf, job, step))) commands.push(...line.split('&&').map((c) => c.trim()))
    }
    for (const c of commands) expect(isNpmCi(c) || c === 'npm run build', c).toBe(true)
    const firstBuild = commands.indexOf('npm run build')
    expect(commands.findIndex(isNpmCi)).toBeGreaterThanOrEqual(0)
    expect(firstBuild).toBeGreaterThan(commands.findIndex(isNpmCi))
    expect(commands.slice(firstBuild).some(isNpmCi)).toBe(false)
  })

  it('[CI-3] runs the gate from that build', async () => {
    const wf = await workflow()
    const { job, gate, pinnedFolder } = parts(wf)
    expect(has(gate, 'working-directory')).toBe(false)
    expect(folder(gateWords(wf, job, gate)[1])).toBe(`${pinnedFolder}/cli/dist/bin.js`)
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
