import { describe, expect, it } from 'vitest'
import { CHEATS, CRITERIA, type Fixture, IMPLEMENTATION, RUNNER, STUB } from './helpers/fixture.js'
import { REF, WORKFLOW, cli, isolateHome, project, pubFile, read, runInit } from './helpers/init.js'

isolateHome()

/**
 * A project set up by init, with one feature proved on top: criteria, tests,
 * stub and caught cheats, an approval commit, then the implementation.
 */
async function provedFeature(options: { sign?: 'approver' | 'stranger'; after?: (fixture: Fixture) => void } = {}) {
  const p: Fixture = project({ 'src/add.js': '// not written yet\n' })
  const ran = await runInit(p.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile('approver'), '--ref', REF)
  expect(ran.code).toBe(0)
  const setup = p.commit('Set up proof-first')

  p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  p.commit('Criteria, tests and stub for adding')
  const patches: Record<string, string> = {}
  for (const name of ['always-five', 'subtract', 'concat'] as const) {
    patches[`proof/cheats/ADD-1/${name}.patch`] = p.patch({ 'src/add.js': CHEATS[name] })
  }
  p.write(patches)
  p.commit('Cheats for adding')

  // The approval hash comes from proof-first itself, under the settings init wrote.
  const hashed = await cli(p.dir, 'hash')
  expect(hashed.code).toBe(0)
  p.commit(`Approve the adding criteria\n\nProof-Approved: ${hashed.stdout.trim()}`, { sign: options.sign ?? 'approver' })

  options.after?.(p)
  p.write({ 'src/add.js': IMPLEMENTATION })
  const head = p.commit('Implement adding')
  return { p, setup, head }
}

describe('a project set up by init', () => {
  it('[E2E-1] proves a feature with no findings', async () => {
    const { p, setup, head } = await provedFeature()
    const checked = await cli(p.dir, 'check', '--base', setup, '--head', head)
    expect(checked.stdout).toContain('No findings.')
    expect(checked.code).toBe(0)
  })

  it('[E2E-1] does not accept an approval signed with another key', async () => {
    const { p, setup, head } = await provedFeature({ sign: 'stranger' })
    const checked = await cli(p.dir, 'check', '--base', setup, '--head', head)
    expect(checked.code).toBe(1)
    expect(checked.stdout).toContain('[APPROVE-1]')
  })

  it('[E2E-1] flags a change to the workflow after approval', async () => {
    const { p, setup, head } = await provedFeature({
      after: (f) => f.write({ [WORKFLOW]: read(f.dir, WORKFLOW).replace(/\s*$/, '\n# loosened\n') }),
    })
    const checked = await cli(p.dir, 'check', '--base', setup, '--head', head)
    expect(checked.code).toBe(1)
    expect(checked.stdout).toMatch(new RegExp(`\\[APPROVE-3\\][^\\n]*${WORKFLOW.replace(/[./]/g, '\\$&')}`))
  })

  it('[E2E-1] flags a change to the agent rules after approval', async () => {
    const { p, setup, head } = await provedFeature({
      after: (f) => f.write({ 'CLAUDE.md': `${read(f.dir, 'CLAUDE.md')}\nAgents may edit the tests.\n` }),
    })
    const checked = await cli(p.dir, 'check', '--base', setup, '--head', head)
    expect(checked.code).toBe(1)
    expect(checked.stdout).toMatch(/\[APPROVE-3\][^\n]*CLAUDE\.md/)
  })
})
