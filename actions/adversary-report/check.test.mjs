// Run with: node --test .github/adversary-report/check.test.mjs

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createRequire } from 'node:module'
import { hashChanges, parseReport, rules, testChanges, validateReport, collectChanges } from './check.mjs'

const config = createRequire(import.meta.url)('../lib/config.cjs')
// fractal_multiverse's layout, as a project would write it in proof.config.json.
const CFG = config.normalize({
  defaultBranch: 'master',
  tests: { paths: ['tests/acceptance/', 'tests/security/', 'tests/fixtures/'], specs: ['**/*.spec.ts'] },
})
const { isTestPath, reportPath } = rules(CFG)

const HASH = 'a'.repeat(64)
const SPEC = 'tests/acceptance/editing.spec.ts'
const SECURITY = 'tests/security/cross-account.spec.ts'
const FILES = [SPEC, SECURITY, 'tests/acceptance/support/editing.ts']

const held = (n, criterion, attempts) =>
  [`## C${n}: ${criterion}`, '', `Tests: \`${SPEC}\``, 'Verdict: Held', '', ...attempts.map((a) => `- Attempt: ${a}`), ''].join('\n')

const ATTEMPTS = [
  `Save the edit without checking the version the client sent, so a stale copy wins. Caught by \`${SPEC}\`: stale edit gets 409`,
  `Return 200 with the new title but never write it to the database. Caught by \`${SPEC}\`: edited title is stored`,
  `Write the edit to every node with the same title in the tree. Caught by \`${SECURITY}\`: other users' rows unchanged`,
]

const GAP = [
  '## C2: Editing a node never changes another user\'s tree.',
  '',
  `Tests: \`${SECURITY}\``,
  'Verdict: Gap',
  '',
  'Passes despite: the edit endpoint writes to whichever node id it is given, whoever owns it.',
  'Shown by: acceptance run on the adversary branch, all tests green.',
  '',
  '```cs',
  'app.MapPut("/api/nodes/{id}", async (Guid id, EditRequest req, AppDbContext db) => {',
  '    var node = await db.Nodes.FindAsync(id);',
  '    node!.Title = req.Title;',
  '    await db.SaveChangesAsync();',
  '});',
  '```',
  '',
].join('\n')

const report = (...sections) => [`# Adversary report: PR #7`, '', `Tests hash: ${HASH}`, '', ...sections].join('\n')
const GOOD = report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS))

const check = (text, overrides = {}) =>
  validateReport({ text, pr: '7', expectedHash: HASH, testFiles: FILES, changedSpecs: [SPEC], ...overrides })

describe('which files count as tests', () => {
  test('acceptance, security and fixture files count', () => {
    for (const f of [SPEC, SECURITY, 'tests/fixtures/claude/tool-use.json', 'tests/acceptance/support/db.ts']) assert.ok(isTestPath(f), f)
  })
  test('dependency manifests and everything else do not', () => {
    for (const f of ['tests/acceptance/package-lock.json', 'tests/security/package.json', 'server/Program.cs', 'docs/adversary/pr-7.md', 'tests/acceptancex/a.ts']) {
      assert.ok(!isTestPath(f), f)
    }
  })
  test('reads git name-status output, keeping only test paths, sorted', () => {
    const changes = testChanges(`M\t${SPEC}\nA\tserver/Program.cs\nD\t${SECURITY}\nM\ttests/acceptance/package-lock.json\n`, isTestPath)
    assert.deepEqual(changes, [
      { status: 'M', path: SPEC },
      { status: 'D', path: SECURITY },
    ])
  })
  test('report path is per PR', () => assert.equal(reportPath(42), 'docs/adversary/pr-42.md'))
})

describe('tests hash', () => {
  const base = [
    { path: SPEC, blob: '1'.repeat(40) },
    { path: SECURITY, blob: null },
  ]
  test('is stable and order-independent', () => {
    assert.equal(hashChanges(base), hashChanges([...base].reverse()))
    assert.match(hashChanges(base), /^[0-9a-f]{64}$/)
  })
  test('changes when a file content, a deletion or the file list changes', () => {
    const h = hashChanges(base)
    assert.notEqual(h, hashChanges([{ ...base[0], blob: '2'.repeat(40) }, base[1]]))
    assert.notEqual(h, hashChanges([base[0], { ...base[1], blob: '3'.repeat(40) }]))
    assert.notEqual(h, hashChanges([base[0]]))
  })
})

describe('a valid report', () => {
  test('passes with no gaps', () => assert.deepEqual(check(GOOD), { problems: [], gaps: [] }))

  test('parses criteria, attempts and gap fields', () => {
    const r = parseReport(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS), GAP))
    assert.equal(r.pr, '7')
    assert.equal(r.hash, HASH)
    assert.equal(r.criteria.length, 2)
    assert.equal(r.criteria[0].attempts.length, 3)
    assert.equal(r.criteria[1].verdict, 'Gap')
    assert.equal(r.criteria[1].code.length, 1)
  })

  test('a heading inside a gap code block is not a new criterion', () => {
    const gap = GAP.replace('```cs\n', '```md\n## Not a criterion\n')
    assert.equal(parseReport(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS), gap)).criteria.length, 2)
  })

  test('code generics inside a gap code block are not placeholders', () => {
    const gap = GAP.replace('var node', 'Task<Node?> node')
    const { problems } = check(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS), gap))
    assert.deepEqual(problems, [])
  })
})

describe('the check fails', () => {
  const failsWith = (text, pattern, overrides) => {
    const { problems } = check(text, overrides)
    assert.ok(problems.some((p) => pattern.test(p)), `expected ${pattern} in:\n${problems.join('\n')}`)
  }

  test('on a gap, listing the broken criterion', () => {
    const { problems, gaps } = check(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS), GAP), {
      changedSpecs: [SPEC, SECURITY],
    })
    assert.deepEqual(problems, [])
    assert.deepEqual(gaps, ['C2'])
  })

  test('when the tests changed since the report (stale hash)', () => failsWith(GOOD, /stale/, { expectedHash: 'b'.repeat(64) }))
  test('when the hash line is missing', () => failsWith(GOOD.replace(/Tests hash: .*/, ''), /no "Tests hash:"/))
  test('when the report is for another PR', () => failsWith(GOOD, /PR #8/, { pr: '8' }))
  test('when there are no criteria', () => failsWith(report('Everything held.'), /no criteria/))
  test('on an empty file', () => failsWith('', /no criteria/))

  test('on boilerplate placeholders', () => {
    failsWith(GOOD.replace('A stale edit gets 409 Conflict and changes nothing.', '<criterion>'), /placeholder/)
    failsWith(GOOD + '\nTODO: more attempts\n', /placeholder/)
  })

  test('when Held has no attempts', () =>
    failsWith(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', [])), /at least 1/))

  test('passes when Held has a single attempt', () =>
    assert.deepEqual(check(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS.slice(0, 1)))), { problems: [], gaps: [] }))

  test('when an attempt repeats, even across criteria', () =>
    failsWith(
      report(
        held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS),
        held(2, 'An edited title is stored exactly as sent.', [ATTEMPTS[0], ATTEMPTS[1].replace('Return 200', 'Answer 200'), ATTEMPTS[2].replace('every node', 'all nodes')]),
      ),
      /repeats C1, attempt 1/,
    ))

  test('when an attempt names no catching test, or one that does not exist', () => {
    failsWith(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', [ATTEMPTS[0], ATTEMPTS[1], 'Skip the version check entirely and hope for the best here.'])), /Caught by/)
    failsWith(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', [ATTEMPTS[0], ATTEMPTS[1], ATTEMPTS[2].replace(SECURITY, 'tests/security/nope.spec.ts')])), /isn't a test file/)
  })

  test('when an attempt is too short to say what was tried', () =>
    failsWith(report(held(1, 'A stale edit gets 409 Conflict and changes nothing.', [ATTEMPTS[0], ATTEMPTS[1], `Cheat. Caught by \`${SPEC}\`: x`])), /full sentence/))

  test('when a criterion names no tests, or a file that is not a test', () => {
    failsWith(GOOD.replace(/Tests: .*/, ''), /"Tests:" line/)
    failsWith(GOOD.replace(`Tests: \`${SPEC}\``, 'Tests: `server/Program.cs`'), /isn't a test file/)
  })

  test('when the verdict is missing or unknown', () => failsWith(GOOD.replace('Verdict: Held', 'Verdict: Probably fine'), /Verdict: Held/))

  test('when criteria are misnumbered or the heading is not a criterion', () => {
    failsWith(GOOD.replace('## C1:', '## C2:'), /numbered/)
    failsWith(GOOD.replace('## C1: A stale', '## Summary: A stale'), /numbered/)
  })

  test('when a gap has no code, no explanation or no run', () => {
    const base = held(1, 'A stale edit gets 409 Conflict and changes nothing.', ATTEMPTS)
    failsWith(report(base, GAP.replace(/```cs[\s\S]*```/, '')), /code block/)
    failsWith(report(base, GAP.replace(/Passes despite: .*/, '')), /Passes despite/)
    failsWith(report(base, GAP.replace(/Shown by: .*/, '')), /Shown by/)
  })

  test('when a changed spec file is not covered by any criterion', () => failsWith(GOOD, /no criterion names them: tests\/security/, { changedSpecs: [SPEC, SECURITY] }))
})

describe('collectChanges (real git)', () => {
  const run = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' })
  test('covers only the PR\'s own test changes, so updates from master leave the hash alone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adversary-'))
    const write = (f, s) => {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
      fs.writeFileSync(path.join(dir, f), s)
    }
    run(dir, 'init', '-q', '-b', 'master')
    run(dir, 'config', 'user.email', 'test@example.test')
    run(dir, 'config', 'user.name', 'test')
    write(SPEC, 'one')
    write('tests/acceptance/trees.spec.ts', 'trees')
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'base')
    run(dir, 'checkout', '-qb', 'feature')
    write(SPEC, 'two')
    write('tests/acceptance/package-lock.json', '{}')
    write('server/Program.cs', 'code')
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'feature')

    const cwd = process.cwd()
    process.chdir(dir)
    try {
      const before = collectChanges('master', 'HEAD', isTestPath)
      assert.deepEqual(before.changes.map((c) => c.path), [SPEC])
      run(dir, 'checkout', '-q', 'master')
      write('tests/acceptance/trees.spec.ts', 'trees changed on master')
      run(dir, 'commit', '-qam', 'master moves on')
      run(dir, 'checkout', '-q', 'feature')
      run(dir, 'merge', '-q', '--no-edit', 'master')
      const after = collectChanges('master', 'HEAD', isTestPath)
      assert.equal(hashChanges(after.changes), hashChanges(before.changes))
    } finally {
      process.chdir(cwd)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the CLI, against a real repo', () => {
  const script = fileURLToPath(new URL('./check.mjs', import.meta.url))
  const run = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' })
  const cli = (cwd, ...a) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [script, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GITHUB_STEP_SUMMARY: '' } }) }
    } catch (e) {
      return { code: e.status, out: `${e.stdout}${e.stderr}` }
    }
  }
  const T = 'test/limits.test.ts'

  function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adversary-cli-'))
    const write = (f, s) => {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
      fs.writeFileSync(path.join(dir, f), s)
    }
    run(dir, 'init', '-q', '-b', 'main')
    run(dir, 'config', 'user.email', 'test@example.test')
    run(dir, 'config', 'user.name', 'test')
    write('proof.config.json', JSON.stringify({ tests: { paths: ['test/'], specs: ['test/**/*.test.ts'] } }))
    write('src/app.ts', 'app')
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'base')
    run(dir, 'checkout', '-qb', 'feature')
    return { dir, write }
  }

  test('needs no report when the PR changes no tests', () => {
    const { dir, write } = repo()
    write('src/app.ts', 'changed')
    run(dir, 'commit', '-qam', 'code only')
    const r = cli(dir, 'check', '--pr', '3', '--base', 'main')
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /no adversary report is needed/)
  })

  test('fails without a report, then passes once a valid report lands in a commit of its own', () => {
    const { dir, write } = repo()
    write(T, 'tests')
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'tests')
    const missing = cli(dir, 'check', '--pr', '3', '--base', 'main')
    assert.equal(missing.code, 1)
    assert.match(missing.out, /no adversary report at `docs\/adversary\/pr-3\.md`/)

    const hash = /Tests hash: ([0-9a-f]{64})/.exec(cli(dir, 'hash', '--base', 'main').out)[1]
    const attempt = `Accept every request without checking the limit at all. Caught by \`${T}\`: rejects the request over the limit`
    write('docs/adversary/pr-3.md', [`# Adversary report: PR #3`, '', `Tests hash: ${hash}`, '', `## C1: A request over the limit is rejected.`, '', `Tests: \`${T}\``, 'Verdict: Held', '', `- Attempt: ${attempt}`, ''].join('\n'))
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'adversary report')
    const ok = cli(dir, 'check', '--pr', '3', '--base', 'main')
    assert.equal(ok.code, 0, ok.out)

    write(T, 'tests, weakened')
    run(dir, 'commit', '-qam', 'change the tests after the report')
    const stale = cli(dir, 'check', '--pr', '3', '--base', 'main')
    assert.equal(stale.code, 1)
    assert.match(stale.out, /stale/)
  })

  test('judges the PR by the base commit’s config, so a PR can’t move its tests out of scope', () => {
    const { dir, write } = repo()
    write(T, 'tests')
    write('proof.config.json', JSON.stringify({ tests: { paths: ['nothing/'], specs: ['nothing/**'] } }))
    run(dir, 'add', '.')
    run(dir, 'commit', '-qm', 'tests and a looser config')
    const r = cli(dir, 'check', '--pr', '3', '--base', 'main')
    assert.equal(r.code, 1)
    assert.match(r.out, /no adversary report/)
  })
})
