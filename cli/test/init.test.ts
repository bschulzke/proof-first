import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isProtected, matches, parseConfig } from '../src/config.js'
import { key, repoState } from './helpers/fixture.js'
import {
  END,
  REF,
  SETTINGS,
  START,
  WORKFLOW,
  bareCopy,
  cli,
  fakeTools,
  gitState,
  goodArgs,
  isolateHome,
  lonePublicKey,
  makeKey,
  printed,
  project,
  pubFile,
  read,
  rulesBlock,
  runInit,
  runTestCommand,
  snapshot,
  tempDir,
} from './helpers/init.js'

const { home } = isolateHome()

const approverLine = () => key('approver').pub
const ALL_WROTE = { [SETTINGS]: ['Wrote'], [WORKFLOW]: ['Wrote'], 'CLAUDE.md': ['Wrote'] }

/** Runs init expecting a refusal that names `named` and changes no file. */
async function expectRefused(dir: string, args: string[], named: string) {
  const before = snapshot(dir)
  const ran = await runInit(dir, ...args)
  expect(ran.code).toBe(2)
  expect(ran.stderr).toContain(named)
  expect(snapshot(dir)).toEqual(before)
}

describe('where init runs', () => {
  it('[INIT-1] sets up the repository it runs in, prints a line per file and exits 0', async () => {
    const p = project()
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    for (const file of [SETTINGS, WORKFLOW, 'CLAUDE.md']) expect(existsSync(join(p.dir, file)), file).toBe(true)
    expect(printed(ran)).toEqual(ALL_WROTE)
  })

  it('[INIT-1] writes to the repository root when run from a subfolder', async () => {
    const p = project({ 'src/deep/x.js': '// x\n' })
    p.commit('Add a deep folder')
    const ran = await runInit(join(p.dir, 'src/deep'), ...goodArgs())
    expect(ran.code).toBe(0)
    expect(printed(ran)).toEqual(ALL_WROTE)
    for (const file of [SETTINGS, WORKFLOW, 'CLAUDE.md']) {
      expect(existsSync(join(p.dir, file)), file).toBe(true)
      expect(existsSync(join(p.dir, 'src/deep', file)), file).toBe(false)
    }
  })

  it('[INIT-1] sets up a worktree, where .git is a file', async () => {
    const p = project()
    const worktree = join(tempDir(), 'wt')
    p.git('worktree', 'add', '-q', '-b', 'side', worktree)
    const ran = await runInit(worktree, ...goodArgs())
    expect(ran.code).toBe(0)
    for (const file of [SETTINGS, WORKFLOW, 'CLAUDE.md']) expect(existsSync(join(worktree, file)), file).toBe(true)
    expect(existsSync(join(p.dir, SETTINGS))).toBe(false)
  })

  it('[INIT-1] prints Updated and Kept for files it changed or left alone', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n', [WORKFLOW]: 'name: mine\non: push\njobs: {}\n' })
    p.commit('Existing agent notes and workflow')
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(printed(ran)).toEqual({ [SETTINGS]: ['Wrote'], [WORKFLOW]: ['Kept'], 'CLAUDE.md': ['Updated'] })
  })

  it('[INIT-1] is refused outside a git repository', async () => {
    const dir = tempDir()
    const ran = await runInit(dir, ...goodArgs())
    expect(ran.code).toBe(2)
    expect(ran.stderr).not.toBe('')
    expect(snapshot(dir)).toEqual({})
  })

  it.each([['--approvers', 'x.pub'], ['-y'], ['now']])('[INIT-1] refuses an argument it does not know: %s', async (unknown, ...rest) => {
    await expectRefused(project().dir, goodArgs([unknown, ...rest]), unknown)
  })

  it('[INIT-1] is listed in the help', async () => {
    const ran = await cli(project().dir, '--help')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toMatch(/proof-first init/)
  })
})

describe('git', () => {
  it('[INIT-2] changes nothing in git: commits, branches, index, refs, stash, settings or hooks', async () => {
    const p = project()
    p.git('branch', 'feature')
    p.write({ 'src/staged.js': '// staged\n' })
    p.git('add', 'src/staged.js')
    const before = { state: repoState(p), files: gitState(p) }
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const { status: _b, ...stateBefore } = before.state
    const { status: _a, ...stateAfter } = repoState(p)
    expect(stateAfter).toEqual(stateBefore)
    expect(gitState(p)).toEqual(before.files)
  })

  it('[INIT-2] leaves what it wrote as uncommitted, unstaged changes', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n' })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    const status = p.git('status', '--porcelain=v1', '--untracked-files=all')
    expect(status).toContain(`?? ${SETTINGS}`)
    expect(status).toContain(`?? ${WORKFLOW}`)
    expect(status).toContain(' M CLAUDE.md')
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
  })
})

describe('the settings file', () => {
  it('[SET-1][SET-4] is one check accepts, with the command, the approver, the protected and the exempt paths', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    expect({ ...config, protectedPaths: [...config.protectedPaths].sort(), exemptPaths: [...config.exemptPaths].sort() }).toEqual({
      criteria: 'proof/criteria/',
      tests: { paths: ['test/'], command: 'node test/run.mjs' },
      red: { failureTypes: ['AssertionError'], stubMarker: 'proof-first: not implemented' },
      protectedPaths: [
        '**/.stryker.conf.*',
        '**/.stryker.config.*',
        '**/jest.config.*',
        '**/jest.setup.*',
        '**/setupTests.*',
        '**/stryker.conf.*',
        '**/stryker.config.*',
        '**/vite.config.*',
        '**/vitest.config.*',
        '**/vitest.setup.*',
        '**/vitest.workspace.*',
        '.claude/',
        '.github/',
        'AGENTS.md',
        'CLAUDE.md',
      ],
      exemptPaths: ['**/*.md', '.github/workflows/proof-first.yml', 'docs/', 'proof-first.config.json'],
      approvers: [approverLine()],
      gates: [{ name: 'secrets', command: 'npx --yes secretlint@14 "**/*"' }],
      mutation: null,
    })
  })

  it('[SET-4] exempts what init writes, and leaves files that change the build as app code', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    const exempt = (path: string) => config.exemptPaths.some((pattern) => matches(pattern, path))
    for (const path of [SETTINGS, WORKFLOW, 'CLAUDE.md', 'README.md', 'docs/guide/usage.md', 'docs/diagram.png', 'src/notes/design.md']) expect(exempt(path), path).toBe(true)
    for (const path of ['package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', '.github/workflows/deploy.yml', '.env', 'src/add.js']) expect(exempt(path), path).toBe(false)
  })

  it('[SET-5] protects the test runner settings and setup files, wherever they sit, and not app code', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    const runnerFiles = [
      'vitest.config.ts',
      'vitest.config.mts',
      'web/vite.config.mts',
      'vite.config.js',
      'vitest.workspace.ts',
      'jest.config.cjs',
      'packages/api/jest.config.json',
      'vitest.setup.ts',
      'jest.setup.js',
      'src/setupTests.ts',
      'stryker.config.mjs',
      'web/.stryker.conf.json',
    ]
    for (const path of runnerFiles) expect(isProtected(config, path), path).toBe(true)
    for (const path of ['src/add.js', 'package.json', 'package-lock.json', 'src/vite-env.d.ts', 'src/config.ts']) expect(isProtected(config, path), path).toBe(false)
  })

  it('[SET-5] protects the runner files in a Vitest project that has no runner config yet', async () => {
    const p = project({
      'package.json': JSON.stringify({ name: 'app', type: 'module', devDependencies: { vitest: '^3.2.0' } }, null, 2) + '\n',
      'package-lock.json': '{"lockfileVersion": 3}\n',
    })
    expect((await runInit(p.dir, '--approver', pubFile(), '--ref', REF)).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    for (const path of ['vitest.config.ts', 'vite.config.ts', 'vitest.setup.ts', 'src/setupTests.ts']) expect(isProtected(config, path), path).toBe(true)
    expect(isProtected(config, 'package.json')).toBe(false)
  })

  it('[SET-1] keeps the test command exactly as given', async () => {
    const p = project()
    const command = `npm test --  --reporter=junit\t--outputFile="$PROOF_FIRST_JUNIT" && echo 'done' `
    expect((await runInit(p.dir, '--test-command', command, '--approver', pubFile('stranger'), '--ref', REF)).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    expect(config.tests.command).toBe(command)
    expect(config.approvers).toEqual([key('stranger').pub])
  })

  it('[SET-2] is refused without a test command, naming --test-command', async () => {
    await expectRefused(project().dir, ['--approver', pubFile(), '--ref', REF], '--test-command')
  })

  it.each([['empty', ''], ['whitespace', ' \t\n ']])('[SET-2] refuses a test command that is %s', async (_, command) => {
    await expectRefused(project().dir, ['--test-command', command, '--approver', pubFile(), '--ref', REF], '--test-command')
  })
})

describe('the Vitest default', () => {
  const vitestProject = (where: 'devDependencies' | 'dependencies' = 'devDependencies', lock = true) => {
    const p = project({
      'package.json': JSON.stringify({ name: 'adding', type: 'module', [where]: { vitest: '^3.2.0' } }, null, 2) + '\n',
      ...(lock ? { 'package-lock.json': JSON.stringify({ name: 'adding', lockfileVersion: 3, packages: {} }) + '\n' } : {}),
    })
    p.commit('A Vitest project')
    return p
  }
  const defaultCommand = async (p: ReturnType<typeof project>) => {
    expect((await runInit(p.dir, '--approver', pubFile(), '--ref', REF)).code).toBe(0)
    return parseConfig(read(p.dir, SETTINGS)).tests.command
  }

  it.each(['devDependencies', 'dependencies'] as const)('[SET-3] gives vitest in %s a command that installs, then runs Vitest once on a bare copy', async (where) => {
    const p = vitestProject(where)
    const result = runTestCommand(await defaultCommand(p), bareCopy(p), fakeTools())
    expect(result.status).toBe(0)
    expect(result.results).toContain('[FAKE-1] ran through vitest')
    const install = result.calls.findIndex((c) => /^npm .*"(ci|clean-install)"/.test(c))
    const runs = result.calls.filter((c) => c.startsWith('vitest '))
    expect(install).toBeGreaterThanOrEqual(0)
    expect(result.calls.findIndex((c) => c.startsWith('vitest '))).toBeGreaterThan(install)
    expect(runs).toHaveLength(1)
  })

  it('[SET-3] stops without running Vitest when the install fails', async () => {
    const p = vitestProject()
    const result = runTestCommand(await defaultCommand(p), bareCopy(p), fakeTools(), { FAKE_NPM_FAIL: '1' })
    expect(result.status).not.toBe(0)
    expect(result.results).toBeNull()
    expect(result.calls.some((c) => c.startsWith('vitest '))).toBe(false)
  })

  it('[SET-3] refuses a Vitest project without package-lock.json, naming --test-command', async () => {
    await expectRefused(vitestProject('devDependencies', false).dir, ['--approver', pubFile(), '--ref', REF], '--test-command')
  })

  const mutationFor = async (p: ReturnType<typeof project>, args: string[] = ['--approver', pubFile(), '--ref', REF]) => {
    expect((await runInit(p.dir, ...args)).code).toBe(0)
    return parseConfig(read(p.dir, SETTINGS)).mutation
  }

  it.each(['devDependencies', 'dependencies'] as const)('[SET-7] gives vitest in %s mutation testing with StrykerJS, its Vitest runner and its JSON report, threshold 80', async (where) => {
    const mutation = await mutationFor(vitestProject(where))
    expect(mutation).not.toBeNull()
    expect(mutation!.report).toBe('reports/mutation/mutation.json')
    expect(mutation!.threshold).toBe(80)
    expect(mutation!.command).toMatch(/^npm ci && /)
    expect(mutation!.command).toContain('@stryker-mutator/vitest-runner')
    expect(mutation!.command).toMatch(/stryker run/)
    expect(mutation!.command).toMatch(/--reporters[ =]\S*json/)
  })

  it('[SET-7] sets mutation testing in a Vitest project even when a test command is given', async () => {
    const mutation = await mutationFor(vitestProject(), goodArgs())
    expect(mutation).not.toBeNull()
    expect(mutation!.threshold).toBe(80)
  })

  it('[SET-7] leaves mutation testing off in a project without Vitest', async () => {
    expect(await mutationFor(project(), goodArgs())).toBeNull()
  })

  it('[SET-3] keeps a test command that is given, even in a Vitest project', async () => {
    const p = vitestProject()
    await runInit(p.dir, ...goodArgs())
    expect(parseConfig(read(p.dir, SETTINGS)).tests.command).toBe('node test/run.mjs')
  })
})

describe('the approver key', () => {
  const settingsKey = (dir: string) => parseConfig(read(dir, SETTINGS)).approvers
  const fromGit = (dir: string) => runInit(dir, '--test-command', 'make test', '--ref', REF)

  it('[KEY-1] reads --approver relative to the folder init runs in, as one line', async () => {
    const p = project({ 'src/notes.md': 'notes\n' })
    p.commit('Notes')
    mkdirSync(join(p.dir, 'src/keys'))
    const [type, data] = approverLine().split(' ')
    writeFileSync(join(p.dir, 'src/keys/me.pub'), `\n${type} ${data} dev@laptop\n\n`)
    const ran = await runInit(join(p.dir, 'src'), '--test-command', 'make test', '--approver', 'keys/me.pub', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([`${type} ${data} dev@laptop`])
  })

  it.each([
    ['key::', () => `key::${key('stranger').pub}`],
    ['the public key file', () => lonePublicKey('stranger')],
    ['the private key file', () => key('stranger').file],
  ])('[KEY-1] uses git signing key given as %s', async (_, value) => {
    const p = project()
    p.git('config', 'user.signingkey', value())
    expect((await fromGit(p.dir)).code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([key('stranger').pub])
  })

  it('[KEY-1] reads a signing key path starting with ~/ from the home folder', async () => {
    const p = project()
    mkdirSync(join(home(), 'keys'))
    copyFileSync(pubFile('stranger'), join(home(), 'keys/signing.pub'))
    p.git('config', 'user.signingkey', '~/keys/signing.pub')
    expect((await fromGit(p.dir)).code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([key('stranger').pub])
  })

  it('[KEY-1] takes a signing key whose private key has a passphrase, without a warning', async () => {
    const p = project()
    const locked = makeKey({ passphrase: 'correct horse battery', comment: 'locked' })
    p.git('config', 'user.signingkey', locked)
    const ran = await fromGit(p.dir)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([readFileSync(`${locked}.pub`, 'utf8').trim()])
    expect(ran.output).not.toContain('without a passphrase')
  })

  it('[KEY-1] prefers --approver over git signing key', async () => {
    const p = project()
    p.git('config', 'user.signingkey', `key::${key('stranger').pub}`)
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([approverLine()])
  })

  it('[KEY-1] is refused with no key at all, naming --approver', async () => {
    await expectRefused(project().dir, ['--test-command', 'make test', '--ref', REF], '--approver')
  })

  it.each([
    ['a private key', () => key('approver').file],
    ['plain text', () => {
      const file = join(tempDir(), 'notes.pub')
      writeFileSync(file, 'this is not a key\n')
      return file
    }],
    ['base64 that is not a key', () => {
      const file = join(tempDir(), 'hello.pub')
      writeFileSync(file, `ssh-ed25519 ${Buffer.from('hello world').toString('base64')} dev\n`)
      return file
    }],
    ['a file that does not exist', () => join(tempDir(), 'missing.pub')],
  ])('[KEY-2] refuses %s as --approver, naming the file', async (_, make) => {
    const file = make()
    await expectRefused(project().dir, ['--test-command', 'make test', '--approver', file, '--ref', REF], file)
  })

  it.each([['openpgp'], [null]])('[KEY-2] does not take a signing key while gpg.format is %s', async (format) => {
    const p = project()
    if (format === null) p.git('config', '--unset', 'gpg.format')
    else p.git('config', 'gpg.format', format)
    p.git('config', 'user.signingkey', pubFile())
    await expectRefused(p.dir, ['--test-command', 'make test', '--ref', REF], '--approver')
  })
})

describe('keys without a passphrase', () => {
  it('[KEY-3] warns about a key whose private half opens without a passphrase, and still finishes', async () => {
    const p = project()
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(ran.output).toContain('without a passphrase')
    expect(existsSync(join(p.dir, SETTINGS))).toBe(true)
  })

  it.each([
    ['the private key file', () => key('approver').file],
    ['the .pub file', () => pubFile('approver')],
  ])('[KEY-3] warns when git signing key is %s', async (_, value) => {
    const p = project()
    p.git('config', 'user.signingkey', value())
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).toContain('without a passphrase')
  })

  it('[KEY-3] does not warn about a key with a passphrase, whatever its comment', async () => {
    const locked = makeKey({ passphrase: 'correct horse battery', comment: 'approver' })
    const ran = await runInit(project().dir, '--test-command', 'make test', '--approver', `${locked}.pub`, '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).not.toContain('without a passphrase')
  })

  it('[KEY-3] does not warn about a public key with no private key beside it', async () => {
    const ran = await runInit(project().dir, '--test-command', 'make test', '--approver', lonePublicKey(), '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).not.toContain('without a passphrase')
  })
})

describe('CLAUDE.md', () => {
  const count = (text: string, part: string) => text.split(part).length - 1

  it('[AGENT-1] writes a CLAUDE.md holding the rules block when there is none', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const block = rulesBlock()
    expect(block.startsWith(START) && block.endsWith(END)).toBe(true)
    expect(read(p.dir, 'CLAUDE.md').trim()).toBe(block)
  })

  it('[AGENT-1] keeps every byte of an existing CLAUDE.md and adds the block after it', async () => {
    const own = '\n  # My project\n\nUse tabs, not spaces.\n\n- `make test`\n\n\n'
    const p = project({ 'CLAUDE.md': own })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(own)).toBe(true)
    expect(text.slice(own.length).trim()).toBe(rulesBlock())
  })

  it('[AGENT-1] keeps an existing CLAUDE.md with no final newline', async () => {
    const own = '# My project\n\nNo newline at the end'
    const p = project({ 'CLAUDE.md': own })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(own)).toBe(true)
    expect(text.slice(own.length).trim()).toBe(rulesBlock())
  })

  it('[AGENT-1] replaces a block that is already there, where it stands', async () => {
    const before = '# My project\n\nIntro.\n\n'
    const after = '\n\n## Later notes\n\nKeep these.\n'
    const p = project({ 'CLAUDE.md': `${before}${START}\nOld rules.\n${END}${after}` })
    p.commit('Agent notes with an old block')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text).toBe(`${before}${rulesBlock()}${after}`)
    expect(count(text, START)).toBe(1)
  })
})

describe('existing files', () => {
  it('[KEEP-1] leaves an existing settings file alone and still writes the rest', async () => {
    const mine = '{\n  "tests": { "command": "make test" }\n}\n'
    const p = project({ [SETTINGS]: mine })
    p.commit('Our own settings')
    const ran = await runInit(p.dir, '--ref', REF)
    expect(ran.code).toBe(0)
    expect(read(p.dir, SETTINGS)).toBe(mine)
    expect(printed(ran)).toEqual({ [SETTINGS]: ['Kept'], [WORKFLOW]: ['Wrote'], 'CLAUDE.md': ['Wrote'] })
  })

  it('[KEEP-1] leaves an existing workflow alone and still writes the rest', async () => {
    const mine = 'name: Ours\non: push\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n'
    const p = project({ [WORKFLOW]: mine })
    p.commit('Our own workflow')
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(read(p.dir, WORKFLOW)).toBe(mine)
    expect(printed(ran)).toEqual({ [SETTINGS]: ['Wrote'], [WORKFLOW]: ['Kept'], 'CLAUDE.md': ['Wrote'] })
  })

  it('[KEEP-1] changes nothing when run a second time, even with other options', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n' })
    p.commit('Agent notes')
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const first = snapshot(p.dir)
    const again = await runInit(p.dir, '--test-command', 'make test', '--approver', pubFile('stranger'), '--ref', REF.replace(/^3/, 'a'))
    expect(again.code).toBe(0)
    expect(snapshot(p.dir)).toEqual(first)
    expect(printed(again)).toEqual({ [SETTINGS]: ['Kept'], [WORKFLOW]: ['Kept'], 'CLAUDE.md': ['Kept'] })
  })

  it('[KEEP-1] refuses a CLAUDE.md that links outside the repository, naming it', async () => {
    const p = project()
    const outside = join(tempDir(), 'notes.md')
    writeFileSync(outside, '# Somewhere else\n')
    symlinkSync(outside, join(p.dir, 'CLAUDE.md'))
    await expectRefused(p.dir, goodArgs(), 'CLAUDE.md')
    expect(readFileSync(outside, 'utf8')).toBe('# Somewhere else\n')
  })

  it('[KEEP-1] refuses a .github folder that links outside the repository, naming it', async () => {
    const p = project()
    const outside = tempDir()
    symlinkSync(outside, join(p.dir, '.github'))
    await expectRefused(p.dir, goodArgs(), '.github')
    expect(snapshot(outside)).toEqual({})
  })
})

describe('the gates init writes', () => {
  const LOCK = { 'package-lock.json': JSON.stringify({ name: 'adding', lockfileVersion: 3, packages: {} }) + '\n' }
  const TSCONFIG = { 'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n' }
  const pkg = (deps: Record<string, Record<string, string>>) => ({ 'package.json': JSON.stringify({ name: 'adding', type: 'module', ...deps }, null, 2) + '\n' })
  const TYPECHECK = { name: 'typecheck', command: 'npm ci && npx tsc --noEmit' }
  const LINT = { name: 'lint', command: 'npm ci && npx eslint .' }
  const AUDIT = { name: 'audit', command: 'npm audit --audit-level=high' }
  const SECRETS = { name: 'secrets', command: 'npx --yes secretlint@14 "**/*"' }

  async function gatesFor(files: Record<string, string>, args: string[] = goodArgs()) {
    const p = project(files)
    p.commit('The project')
    expect((await runInit(p.dir, ...args)).code).toBe(0)
    return { gates: parseConfig(read(p.dir, SETTINGS)).gates, raw: JSON.parse(read(p.dir, SETTINGS)) as Record<string, unknown> }
  }

  it('[SET-6] a TypeScript project with ESLint and a lock file gets typecheck, lint, audit and secrets, in that order', async () => {
    const { gates } = await gatesFor({ ...pkg({ devDependencies: { typescript: '^5.9.0', eslint: '^9.0.0' } }), ...LOCK, ...TSCONFIG })
    expect(gates).toEqual([TYPECHECK, LINT, AUDIT, SECRETS])
  })

  it('[SET-6] typescript and eslint count in dependencies as well as devDependencies', async () => {
    const { gates } = await gatesFor({ ...pkg({ dependencies: { typescript: '^5.9.0', eslint: '^9.0.0' } }), ...LOCK, ...TSCONFIG })
    expect(gates).toEqual([TYPECHECK, LINT, AUDIT, SECRETS])
  })

  it('[SET-6] typescript and eslint named anywhere else in package.json count for nothing', async () => {
    const elsewhere = pkg({
      devDependencies: { '@typescript-eslint/parser': '^8.0.0', 'eslint-config-prettier': '^9.0.0' },
      peerDependencies: { typescript: '>=5', eslint: '>=9' },
    })
    const { gates } = await gatesFor({ ...elsewhere, ...LOCK, ...TSCONFIG })
    expect(gates).toEqual([AUDIT, SECRETS])
  })

  it('[SET-6] without a tsconfig.json at the root there is no typecheck gate', async () => {
    const { gates } = await gatesFor({ ...pkg({ devDependencies: { typescript: '^5.9.0', eslint: '^9.0.0' } }), ...LOCK, 'web/tsconfig.json': '{}\n' })
    expect(gates).toEqual([LINT, AUDIT, SECRETS])
  })

  it('[SET-6] without package-lock.json there are no npm gates, only secrets', async () => {
    const { gates } = await gatesFor({ ...pkg({ devDependencies: { typescript: '^5.9.0', eslint: '^9.0.0' } }), ...TSCONFIG })
    expect(gates).toEqual([SECRETS])
  })

  it('[SET-6] a project with no package.json gets the secrets gate, written in the settings file', async () => {
    const { raw } = await gatesFor({})
    expect(raw.gates).toEqual([SECRETS])
  })

})
