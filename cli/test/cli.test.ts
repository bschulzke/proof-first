import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { CHEATS, CONFIG, type Fixture, STUB, story } from './helpers/fixture.js'

const made: Fixture[] = []
afterEach(() => {
  for (const fixture of made.splice(0)) fixture.cleanup()
})

async function run(dir: string, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd: dir, stdout: (t) => out.push(t), stderr: (t) => err.push(t) })
  return { code, stdout: out.join(''), stderr: err.join('') }
}

function make(...args: Parameters<typeof story>) {
  const s = story(...args)
  made.push(s.fixture)
  return s
}

describe('proof-first check', () => {
  it('[CLI-1] exits 0 when there are no findings', async () => {
    const s = make()
    const { code } = await run(s.fixture.dir, 'check', '--base', s.base, '--head', s.head)
    expect(code).toBe(0)
  })

  it('[CLI-1] exits 1 and prints each finding with its criterion ID', async () => {
    const s = make({ implementation: STUB, approvals: [{ sign: false }] })
    const { code, stdout } = await run(s.fixture.dir, 'check', '--base', s.base, '--head', s.head)
    expect(code).toBe(1)
    expect(stdout).toContain('GREEN-1')
    expect(stdout).toContain('APPROVE-1')
    expect(stdout).toContain('[ADD-1] adds negatives')
  })

  it('[CLI-1] uses HEAD when --head is left out', async () => {
    const s = make({ implementation: STUB })
    const { code, stdout } = await run(s.fixture.dir, 'check', '--base', s.base)
    expect(code).toBe(1)
    expect(stdout).toContain('GREEN-1')
  })

  it('[CLI-1] exits 2 when a ref is missing', async () => {
    const s = make()
    const { code, stderr } = await run(s.fixture.dir, 'check', '--base', 'no-such-ref')
    expect(code).toBe(2)
    expect(stderr).toContain('no-such-ref')
  })

  it('[CLI-1] checks the commit given by --head', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': CHEATS.subtract })
    s.fixture.commit('Break adding after the checked commit')
    const { code } = await run(s.fixture.dir, 'check', '--base', s.base, '--head', s.head)
    expect(code).toBe(0)
  })

  it('[CLI-1] exits 2 when the settings cannot be read', async () => {
    const s = make()
    s.fixture.write({ [CONFIG]: '{ not json' })
    const broken = s.fixture.commit('Break the settings')
    const { code } = await run(s.fixture.dir, 'check', '--base', broken, '--head', broken)
    expect(code).toBe(2)
  })

  it('[CLI-1] exits 2 without --base', async () => {
    const s = make()
    const { code } = await run(s.fixture.dir, 'check')
    expect(code).toBe(2)
  })
})

describe('proof-first hash', () => {
  it('[CLI-2] prints the approval hash at HEAD', async () => {
    const s = make()
    const { code, stdout } = await run(s.fixture.dir, 'hash')
    expect(code).toBe(0)
    expect(stdout.trim()).toBe(s.fixture.hash('HEAD'))
  })

  it('[CLI-2] prints the committed hash when there are uncommitted changes', async () => {
    const s = make()
    const committed = s.fixture.hash('HEAD')
    s.fixture.write({ 'test/run.mjs': '// edited\n' })
    const { stdout } = await run(s.fixture.dir, 'hash')
    expect(stdout.trim()).toBe(committed)
  })
})
