import { describe, expect, it } from 'vitest'
import { checkCheatLayout, findCheats, judgeCheatRun, patchedFiles } from '../src/cheats.js'
import type { Cheat, Criterion } from '../src/types.js'

const criterion = (id: string): Criterion => ({ id, title: id, description: '', file: 'a.md' })
const cheat: Cheat = { criterion: 'ADD-1', path: 'proof/cheats/ADD-1/always-five.patch' }

describe('finding cheats', () => {
  it('[CHEAT-1] files each patch under the folder it sits in', () => {
    expect(
      findCheats(
        ['proof/cheats/ADD-1/always-five.patch', 'proof/cheats/ADD-2/swap.patch', 'src/add.ts', 'proof/criteria/add.md'],
        'proof/cheats/',
      ),
    ).toEqual([
      { criterion: 'ADD-1', path: 'proof/cheats/ADD-1/always-five.patch' },
      { criterion: 'ADD-2', path: 'proof/cheats/ADD-2/swap.patch' },
    ])
  })

  it('[CHEAT-1] ignores files that are not patches', () => {
    expect(findCheats(['proof/cheats/README.md', 'proof/cheats/ADD-1/notes.txt'], 'proof/cheats/')).toEqual([])
  })

  it('[CHEAT-1] reports a patch filed under something other than a criterion', () => {
    const cheats = findCheats(['proof/cheats/misc/x.patch', 'proof/cheats/loose.patch'], 'proof/cheats/')
    const findings = checkCheatLayout([criterion('ADD-1')], cheats, 0)
    expect(findings.filter((f) => f.rule === 'CHEAT-1').map((f) => f.message)).toEqual([
      expect.stringContaining('proof/cheats/misc/x.patch'),
      expect.stringContaining('proof/cheats/loose.patch'),
    ])
  })

  it('[CHEAT-1] reports a patch filed under a criterion that does not exist', () => {
    const findings = checkCheatLayout([criterion('ADD-1')], [{ criterion: 'ADD-9', path: 'proof/cheats/ADD-9/x.patch' }], 0)
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-1'])
    expect(findings[0]?.message).toContain('proof/cheats/ADD-9/x.patch')
  })

  it('[CHEAT-2] reports a criterion with too few cheats', () => {
    const cheats: Cheat[] = [
      { criterion: 'ADD-1', path: 'proof/cheats/ADD-1/a.patch' },
      { criterion: 'ADD-1', path: 'proof/cheats/ADD-1/b.patch' },
      { criterion: 'ADD-2', path: 'proof/cheats/ADD-2/a.patch' },
      { criterion: 'ADD-2', path: 'proof/cheats/ADD-2/b.patch' },
      { criterion: 'ADD-2', path: 'proof/cheats/ADD-2/c.patch' },
    ]
    const findings = checkCheatLayout([criterion('ADD-1'), criterion('ADD-2')], cheats, 3)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('CHEAT-2')
    expect(findings[0]?.message).toContain('ADD-1')
  })

  it('[CHEAT-2] reports a criterion with no cheats at all', () => {
    const findings = checkCheatLayout([criterion('ADD-1')], [], 3)
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-2'])
  })
})

describe('reading patches', () => {
  it('[CHEAT-5] lists the files a patch changes', () => {
    const patch = [
      'diff --git a/src/add.js b/src/add.js',
      'index 1111111..2222222 100644',
      '--- a/src/add.js',
      '+++ b/src/add.js',
      '@@ -1 +1 @@',
      '-export const add = () => { throw new Error("x") }',
      '+export const add = () => 5',
      'diff --git a/test/run.mjs b/test/run.mjs',
      '--- a/test/run.mjs',
      '+++ b/test/run.mjs',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      '',
    ].join('\n')
    expect(patchedFiles(patch)).toEqual(['src/add.js', 'test/run.mjs'])
  })

  it('[CHEAT-5] lists both sides of a rename and new and deleted files', () => {
    const patch = [
      'diff --git a/src/old.js b/src/new.js',
      'similarity index 100%',
      'rename from src/old.js',
      'rename to src/new.js',
      'diff --git a/src/extra.js b/src/extra.js',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/extra.js',
      '@@ -0,0 +1 @@',
      '+x',
      'diff --git a/test/gone.mjs b/test/gone.mjs',
      'deleted file mode 100644',
      '--- a/test/gone.mjs',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-x',
      '',
    ].join('\n')
    expect(patchedFiles(patch).sort()).toEqual(['src/extra.js', 'src/new.js', 'src/old.js', 'test/gone.mjs'])
  })
})

describe('judging a tried cheat', () => {
  it('[CHEAT-3] accepts a cheat that a test for its criterion catches', () => {
    expect(
      judgeCheatRun(cheat, {
        applied: true,
        protectedTouched: [],
        results: [
          { name: '[ADD-1] adds', status: 'passed' },
          { name: '[ADD-1] adds negatives', status: 'failed', type: 'AssertionError', message: 'expected -5' },
        ],
      }),
    ).toEqual([])
  })

  it('[CHEAT-3] reports a cheat that every test for its criterion passes', () => {
    const findings = judgeCheatRun(cheat, {
      applied: true,
      protectedTouched: [],
      results: [
        { name: '[ADD-1] adds', status: 'passed' },
        { name: '[ADD-1] adds negatives', status: 'passed' },
        { name: '[ADD-2] other', status: 'failed', type: 'AssertionError', message: 'x' },
      ],
    })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-3'])
    expect(findings[0]?.message).toContain(cheat.path)
  })

  it('[CHEAT-3] counts an errored test for the criterion as catching the cheat', () => {
    expect(
      judgeCheatRun(cheat, {
        applied: true,
        protectedTouched: [],
        results: [{ name: '[ADD-1] adds', status: 'errored', type: 'TypeError', message: 'add is not a function' }],
      }),
    ).toEqual([])
  })

  it('[CHEAT-3] reports a cheat when no test names its criterion', () => {
    const findings = judgeCheatRun(cheat, {
      applied: true,
      protectedTouched: [],
      results: [{ name: '[ADD-2] other', status: 'failed', type: 'AssertionError', message: 'x' }],
    })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-3'])
  })

  it('[CHEAT-4] reports a cheat that no longer applies', () => {
    const findings = judgeCheatRun(cheat, { applied: false })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-4'])
    expect(findings[0]?.message).toContain(cheat.path)
  })

  it('[CHEAT-5] reports a cheat that changes a protected file, even when it is caught', () => {
    const findings = judgeCheatRun(cheat, {
      applied: true,
      protectedTouched: ['test/run.mjs'],
      results: [{ name: '[ADD-1] adds', status: 'failed', type: 'AssertionError', message: 'x' }],
    })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-5'])
    expect(findings[0]?.message).toContain(cheat.path)
    expect(findings[0]?.message).toContain('test/run.mjs')
  })
})

describe('cheats, more', () => {
  it('[CHEAT-1] finds the cheats folder wherever the setting puts it', () => {
    expect(findCheats(['attacks/ADD-1/a.patch', 'qa/proof/cheats/ADD-2/b.patch'], 'attacks/')).toEqual([
      { criterion: 'ADD-1', path: 'attacks/ADD-1/a.patch' },
    ])
    expect(findCheats(['qa/proof/cheats/ADD-2/b.patch'], 'qa/proof/cheats/')).toEqual([
      { criterion: 'ADD-2', path: 'qa/proof/cheats/ADD-2/b.patch' },
    ])
  })

  it('[CHEAT-1] reports a patch nested below a criterion folder', () => {
    const cheats = findCheats(['proof/cheats/ADD-1/deep/x.patch'], 'proof/cheats/')
    const findings = checkCheatLayout([criterion('ADD-1')], cheats, 0)
    expect(findings.filter((f) => f.rule === 'CHEAT-1').map((f) => f.message)).toEqual([
      expect.stringContaining('proof/cheats/ADD-1/deep/x.patch'),
    ])
  })

  it.each([1, 5])('[CHEAT-2] goes by cheatsPerCriterion of %i', (perCriterion) => {
    const cheats: Cheat[] = [1, 2, 3].map((n) => ({ criterion: 'ADD-1', path: `proof/cheats/ADD-1/${n}.patch` }))
    const findings = checkCheatLayout([criterion('ADD-1')], cheats, perCriterion)
    expect(findings.map((f) => f.rule)).toEqual(perCriterion > 3 ? ['CHEAT-2'] : [])
  })

  it('[CHEAT-2] counts only patches in the criterion\'s own folder', () => {
    const cheats: Cheat[] = [
      { criterion: 'ADD-1', path: 'proof/cheats/ADD-1/a.patch' },
      ...[1, 2, 3].map((n) => ({ criterion: 'ADD-10', path: `proof/cheats/ADD-10/${n}.patch` })),
    ]
    const findings = checkCheatLayout([criterion('ADD-1'), criterion('ADD-10')], cheats, 3)
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-2'])
    expect(findings[0]?.message).toMatch(/ADD-1\b(?!0)/)
  })

  it('[CHEAT-3] does not count a failing test for a longer ID', () => {
    const findings = judgeCheatRun(cheat, {
      applied: true,
      protectedTouched: [],
      results: [
        { name: '[ADD-1] adds', status: 'passed' },
        { name: '[ADD-10] tenth', status: 'failed', type: 'AssertionError', message: 'x' },
      ],
    })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-3'])
  })

  it('[CHEAT-3] does not count a skipped test as catching the cheat', () => {
    const findings = judgeCheatRun(cheat, {
      applied: true,
      protectedTouched: [],
      results: [
        { name: '[ADD-1] adds', status: 'passed' },
        { name: '[ADD-1] adds negatives', status: 'skipped' },
      ],
    })
    expect(findings.map((f) => f.rule)).toEqual(['CHEAT-3'])
  })

  it('[CHEAT-5] lists the files of a plain diff -u patch', () => {
    const patch = [
      '--- a/test/run.mjs\t2026-12-12 00:00:00',
      '+++ b/test/run.mjs\t2026-12-12 00:00:01',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      '--- a/src/add.js',
      '+++ b/src/add.js',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      '',
    ].join('\n')
    expect(patchedFiles(patch).sort()).toEqual(['src/add.js', 'test/run.mjs'])
  })
})
