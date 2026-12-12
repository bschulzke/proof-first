import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseConfig } from '../src/config.js'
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
  goodArgs,
  isolateHome,
  keyWithPassphrase,
  lonePublicKey,
  project,
  pubFile,
  read,
  runInit,
  runTestCommand,
  snapshot,
  tempDir,
} from './helpers/init.js'

const { home } = isolateHome()

const approverLine = () => key('approver').pub

describe('where init runs', () => {
  it('[INIT-1] sets up the repository it runs in and exits 0', async () => {
    const p = project()
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    for (const file of [SETTINGS, WORKFLOW, 'CLAUDE.md']) expect(existsSync(join(p.dir, file)), file).toBe(true)
  })

  it('[INIT-1] writes to the repository root when run from a subfolder', async () => {
    const p = project({ 'src/deep/more/x.js': '// x\n' })
    p.commit('Add a deep folder')
    const ran = await runInit(join(p.dir, 'src/deep/more'), ...goodArgs())
    expect(ran.code).toBe(0)
    expect(existsSync(join(p.dir, SETTINGS))).toBe(true)
    expect(existsSync(join(p.dir, WORKFLOW))).toBe(true)
    expect(existsSync(join(p.dir, 'src/deep/more', SETTINGS))).toBe(false)
    expect(existsSync(join(p.dir, 'src/deep/more/.github'))).toBe(false)
    expect(existsSync(join(p.dir, 'src/deep/more/CLAUDE.md'))).toBe(false)
  })

  it('[INIT-1] prints every file it wrote', async () => {
    const p = project()
    const ran = await runInit(p.dir, ...goodArgs())
    for (const file of [SETTINGS, WORKFLOW, 'CLAUDE.md']) expect(ran.stdout).toContain(file)
  })

  it('[INIT-1] prints the files it merged and left alone', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n', [WORKFLOW]: 'name: mine\non: push\njobs: {}\n' })
    p.commit('Existing agent notes and workflow')
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('CLAUDE.md')
    expect(ran.stdout).toContain(WORKFLOW)
    expect(ran.stdout).toContain(SETTINGS)
  })

  it('[INIT-1] is refused outside a git repository', async () => {
    const dir = tempDir()
    const ran = await runInit(dir, ...goodArgs())
    expect(ran.code).toBe(2)
    expect(ran.stderr).not.toBe('')
    expect(snapshot(dir)).toEqual({})
  })

  it('[INIT-1] refuses an option it does not know, naming it', async () => {
    const p = project()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, ...goodArgs(['--approvers', pubFile()]))
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--approvers')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[INIT-1] is listed in the help', async () => {
    const ran = await cli(project().dir, '--help')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toMatch(/proof-first init/)
  })
})

describe('git', () => {
  it('[INIT-2] leaves commits, branches, index, refs, stash, settings and worktrees as they were', async () => {
    const p = project()
    p.git('branch', 'feature')
    p.git('tag', 'v1')
    p.write({ 'src/wip.js': '// work in progress\n' })
    p.git('stash', 'push', '-u', '-m', 'wip')
    p.write({ 'src/staged.js': '// staged\n' })
    p.git('add', 'src/staged.js')
    const before = repoState(p)
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    const after = repoState(p)
    const { status: _b, ...restBefore } = before
    const { status: _a, ...restAfter } = after
    expect(restAfter).toEqual(restBefore)
  })

  it('[INIT-2] leaves what it wrote as new, uncommitted, unstaged files', async () => {
    const p = project()
    await runInit(p.dir, ...goodArgs())
    const status = p.git('status', '--porcelain=v1', '--untracked-files=all')
    expect(status).toContain(`?? ${SETTINGS}`)
    expect(status).toContain(`?? ${WORKFLOW}`)
    expect(status).toContain('?? CLAUDE.md')
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
  })

  it('[INIT-2] leaves a merged CLAUDE.md as an unstaged change', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n' })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    expect(p.git('status', '--porcelain=v1')).toContain(' M CLAUDE.md')
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
  })
})

describe('the settings file', () => {
  it('[SET-1] is one check accepts, with the command, the approver and the protected paths', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    expect({ ...config, protectedPaths: [...config.protectedPaths].sort() }).toEqual({
      criteria: 'proof/criteria/',
      cheats: 'proof/cheats/',
      cheatsPerCriterion: 3,
      tests: { paths: ['test/'], command: 'node test/run.mjs' },
      red: { failureTypes: ['AssertionError'], stubMarker: 'proof-first: not implemented' },
      protectedPaths: ['.claude/', '.github/', 'AGENTS.md', 'CLAUDE.md'],
      approvers: [approverLine()],
      mutation: null,
    })
  })

  it('[SET-1] keeps the test command exactly as given', async () => {
    const p = project()
    const command = `npm test -- --reporter=junit --outputFile="$PROOF_FIRST_JUNIT" && echo 'done'`
    expect((await runInit(p.dir, '--test-command', command, '--approver', pubFile(), '--ref', REF)).code).toBe(0)
    expect(parseConfig(read(p.dir, SETTINGS)).tests.command).toBe(command)
  })

  it('[SET-1] puts the given key in, not some other one', async () => {
    const p = project()
    expect((await runInit(p.dir, '--test-command', 'make test', '--approver', pubFile('stranger'), '--ref', REF)).code).toBe(0)
    const config = parseConfig(read(p.dir, SETTINGS))
    expect(config.approvers).toEqual([key('stranger').pub])
    expect(config.tests.command).toBe('make test')
  })

  it('[SET-2] is refused without a test command, naming --test-command', async () => {
    const p = project()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--test-command')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
  ])('[SET-2] refuses a test command that is %s', async (_, command) => {
    const p = project()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', command, '--approver', pubFile(), '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--test-command')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[SET-2] refuses a Node project without Vitest when no command is given', async () => {
    const p = project({ 'package.json': JSON.stringify({ name: 'x', devDependencies: { jest: '^29.0.0' } }), 'package-lock.json': '{"lockfileVersion":3}\n' })
    p.commit('A Jest project')
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--test-command')
    expect(snapshot(p.dir)).toEqual(before)
  })
})

describe('the Vitest default', () => {
  const vitestProject = (where: 'devDependencies' | 'dependencies') => {
    const p = project({
      'package.json': JSON.stringify({ name: 'adding', type: 'module', [where]: { vitest: '^3.2.0' } }, null, 2) + '\n',
      'package-lock.json': JSON.stringify({ name: 'adding', lockfileVersion: 3, packages: {} }) + '\n',
    })
    p.commit('A Vitest project')
    return p
  }

  it.each(['devDependencies', 'dependencies'] as const)('[SET-3] gives a project with vitest in %s a command that works on a bare copy', async (where) => {
    const p = vitestProject(where)
    const ran = await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    expect(ran.code).toBe(0)
    const command = parseConfig(read(p.dir, SETTINGS)).tests.command
    const result = runTestCommand(command, bareCopy(p), fakeTools())
    expect(result.results).toContain('[FAKE-1] ran through vitest')
    expect(result.status).toBe(0)
  })

  it('[SET-3] installs exactly the locked dependencies before running Vitest', async () => {
    const p = vitestProject('devDependencies')
    await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    const command = parseConfig(read(p.dir, SETTINGS)).tests.command
    const result = runTestCommand(command, bareCopy(p), fakeTools())
    const install = result.calls.findIndex((c) => /^npm .*"(ci|clean-install)"/.test(c))
    const vitest = result.calls.findIndex((c) => c.startsWith('vitest '))
    expect(install).toBeGreaterThanOrEqual(0)
    expect(vitest).toBeGreaterThan(install)
    expect(result.calls.some((c) => /^npm .*"(install|i|add)"/.test(c))).toBe(false)
  })

  it('[SET-3] runs Vitest once, never in watch mode', async () => {
    const p = vitestProject('devDependencies')
    await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    const command = parseConfig(read(p.dir, SETTINGS)).tests.command
    const result = runTestCommand(command, bareCopy(p), fakeTools())
    const calls = result.calls.filter((c) => c.startsWith('vitest '))
    expect(calls).toHaveLength(1)
    const args = JSON.parse(calls[0]!.slice('vitest '.length)) as string[]
    expect(args.includes('run') || args.includes('--run')).toBe(true)
    expect(args).not.toContain('--watch')
  })

  it('[SET-3] writes the results where $PROOF_FIRST_JUNIT says, even with spaces in the path', async () => {
    const p = vitestProject('devDependencies')
    await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    const command = parseConfig(read(p.dir, SETTINGS)).tests.command
    expect(command).not.toMatch(/results here|junit\.xml/)
    const result = runTestCommand(command, bareCopy(p), fakeTools())
    expect(result.results).not.toBeNull()
  })

  it('[SET-3] refuses a Vitest project without package-lock.json, naming --test-command', async () => {
    const p = project({ 'package.json': JSON.stringify({ name: 'adding', devDependencies: { vitest: '^3.2.0' } }) })
    p.commit('Vitest without a lockfile')
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--approver', pubFile(), '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--test-command')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[SET-3] keeps a test command that is given, even in a Vitest project', async () => {
    const p = vitestProject('devDependencies')
    await runInit(p.dir, '--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', REF)
    expect(parseConfig(read(p.dir, SETTINGS)).tests.command).toBe('node test/run.mjs')
  })
})

describe('the approver key', () => {
  const settingsKey = (dir: string) => parseConfig(read(dir, SETTINGS)).approvers

  it('[KEY-1] reads --approver relative to the folder init runs in', async () => {
    const p = project({ 'src/notes.md': 'notes\n' })
    p.commit('Notes')
    mkdirSync(join(p.dir, 'src/keys'))
    copyFileSync(pubFile(), join(p.dir, 'src/keys/me.pub'))
    const ran = await runInit(join(p.dir, 'src'), '--test-command', 'make test', '--approver', 'keys/me.pub', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([approverLine()])
  })

  it('[KEY-1] writes the key as one line: type, key data and comment', async () => {
    const p = project()
    const file = join(tempDir(), 'messy.pub')
    const [type, data] = approverLine().split(' ')
    writeFileSync(file, `\n${type} ${data} dev@laptop\n\n`)
    expect((await runInit(p.dir, '--test-command', 'make test', '--approver', file, '--ref', REF)).code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([`${type} ${data} dev@laptop`])
  })

  it('[KEY-1] uses git signing key given as key::', async () => {
    const p = project()
    p.git('config', 'user.signingkey', `key::${approverLine()}`)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([approverLine()])
  })

  it('[KEY-1] uses git signing key given as the public key file', async () => {
    const p = project()
    p.git('config', 'user.signingkey', lonePublicKey('stranger'))
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([key('stranger').pub])
  })

  it('[KEY-1] uses git signing key given as the private key file, reading the .pub beside it', async () => {
    const p = project()
    p.git('config', 'user.signingkey', key('approver').file)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([approverLine()])
  })

  it('[KEY-1] reads a signing key path starting with ~/ from the home folder', async () => {
    const p = project()
    mkdirSync(join(home(), '.ssh'))
    copyFileSync(pubFile('stranger'), join(home(), '.ssh/signing.pub'))
    p.git('config', 'user.signingkey', '~/.ssh/signing.pub')
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([key('stranger').pub])
  })

  it('[KEY-1] uses a signing key from the global git settings', async () => {
    const p = project()
    writeFileSync(join(home(), '.gitconfig'), `[gpg]\n\tformat = ssh\n[user]\n\tsigningkey = ${lonePublicKey('stranger')}\n`)
    p.git('config', '--unset', 'gpg.format')
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([key('stranger').pub])
  })

  it('[KEY-1] prefers --approver over git signing key', async () => {
    const p = project()
    p.git('config', 'user.signingkey', `key::${key('stranger').pub}`)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--approver', pubFile('approver'), '--ref', REF)
    expect(ran.code).toBe(0)
    expect(settingsKey(p.dir)).toEqual([approverLine()])
  })

  it('[KEY-1] is refused with no key at all, naming --approver', async () => {
    const p = project()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--approver')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it.each([
    ['a private key', () => key('approver').file],
    ['plain text', () => {
      const file = join(tempDir(), 'notes.pub')
      writeFileSync(file, 'this is not a key\n')
      return file
    }],
    ['a broken key', () => {
      const file = join(tempDir(), 'broken.pub')
      writeFileSync(file, `${approverLine().split(' ')[0]} not-base64-at-all!! dev\n`)
      return file
    }],
    ['a file that does not exist', () => join(tempDir(), 'missing.pub')],
  ])('[KEY-2] refuses %s as --approver, naming the file', async (_, make) => {
    const p = project()
    const file = make()
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--approver', file, '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(file)
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[KEY-2] does not take a signing key while gpg.format is openpgp', async () => {
    const p = project()
    p.git('config', 'gpg.format', 'openpgp')
    p.git('config', 'user.signingkey', `key::${approverLine()}`)
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--approver')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[KEY-2] does not take a signing key while gpg.format is not set', async () => {
    const p = project()
    p.git('config', '--unset', 'gpg.format')
    p.git('config', 'user.signingkey', pubFile())
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--approver')
    expect(snapshot(p.dir)).toEqual(before)
  })

  it('[KEY-2] refuses a signing key that names a private key with no .pub beside it', async () => {
    const p = project()
    const dir = tempDir()
    copyFileSync(key('approver').file, join(dir, 'alone'))
    p.git('config', 'user.signingkey', join(dir, 'alone'))
    const before = snapshot(p.dir)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(2)
    expect(snapshot(p.dir)).toEqual(before)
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

  it('[KEY-3] warns when the key came from git signing key too', async () => {
    const p = project()
    p.git('config', 'user.signingkey', key('approver').file)
    const ran = await runInit(p.dir, '--test-command', 'make test', '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).toContain('without a passphrase')
  })

  it('[KEY-3] does not warn about a key with a passphrase', async () => {
    const p = project()
    const locked = keyWithPassphrase()
    const ran = await runInit(p.dir, '--test-command', 'make test', '--approver', `${locked}.pub`, '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).not.toContain('without a passphrase')
  })

  it('[KEY-3] does not warn about a public key with no private key beside it', async () => {
    const p = project()
    const ran = await runInit(p.dir, '--test-command', 'make test', '--approver', lonePublicKey(), '--ref', REF)
    expect(ran.code).toBe(0)
    expect(ran.output).not.toContain('without a passphrase')
  })
})

describe('CLAUDE.md', () => {
  const block = (text: string) => text.slice(text.indexOf(START), text.indexOf(END) + END.length)
  const count = (text: string, part: string) => text.split(part).length - 1

  it('[AGENT-1] writes a CLAUDE.md holding the rules block when there is none', async () => {
    const p = project()
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(count(text, START)).toBe(1)
    expect(count(text, END)).toBe(1)
    expect(text.indexOf(END)).toBeGreaterThan(text.indexOf(START))
  })

  it('[AGENT-1] tells agents where the protected files are listed and that approval is the developer\u2019s', async () => {
    const p = project()
    await runInit(p.dir, ...goodArgs())
    const rules = block(read(p.dir, 'CLAUDE.md'))
    expect(rules).toContain('proof-first.config.json')
    expect(rules).toContain('Proof-Approved:')
  })

  it('[AGENT-1] keeps every byte of an existing CLAUDE.md and adds the block after it', async () => {
    const own = '\n  # My project\n\nUse tabs, not spaces.\n\n## Commands\n\n- `make test`\n\n\n'
    const p = project({ 'CLAUDE.md': own })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(own)).toBe(true)
    expect(text.indexOf(START)).toBeGreaterThanOrEqual(own.length)
    expect(count(text, START)).toBe(1)
  })

  it('[AGENT-1] keeps an existing CLAUDE.md with no final newline', async () => {
    const own = '# My project\n\nNo newline at the end'
    const p = project({ 'CLAUDE.md': own })
    p.commit('Agent notes')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(own)).toBe(true)
    expect(text.slice(own.length)).toContain(START)
  })

  it('[AGENT-1] replaces a block that is already there, where it stands', async () => {
    const before = '# My project\n\nIntro.\n\n'
    const after = '\n\n## Later notes\n\nKeep these.\n'
    const p = project({ 'CLAUDE.md': `${before}${START}\nOld rules that say nothing useful.\n${END}${after}` })
    p.commit('Agent notes with an old block')
    await runInit(p.dir, ...goodArgs())
    const text = read(p.dir, 'CLAUDE.md')
    expect(text.startsWith(before + START)).toBe(true)
    expect(text.endsWith(END + after)).toBe(true)
    expect(text).not.toContain('Old rules that say nothing useful.')
    expect(count(text, START)).toBe(1)
    expect(block(text)).toContain('Proof-Approved:')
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
    expect(existsSync(join(p.dir, WORKFLOW))).toBe(true)
    expect(read(p.dir, 'CLAUDE.md')).toContain(START)
    expect(ran.stdout).toContain(SETTINGS)
  })

  it('[KEEP-1] leaves an existing settings file alone even when a command and key are given', async () => {
    const mine = '{"tests":{"command":"make test"},"approvers":[]}'
    const p = project({ [SETTINGS]: mine })
    p.commit('Our own settings')
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(read(p.dir, SETTINGS)).toBe(mine)
  })

  it('[KEEP-1] leaves an existing workflow alone and still writes the rest', async () => {
    const mine = 'name: Ours\non: push\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n'
    const p = project({ [WORKFLOW]: mine })
    p.commit('Our own workflow')
    const ran = await runInit(p.dir, ...goodArgs())
    expect(ran.code).toBe(0)
    expect(read(p.dir, WORKFLOW)).toBe(mine)
    expect(existsSync(join(p.dir, SETTINGS))).toBe(true)
    expect(ran.stdout).toContain(WORKFLOW)
  })

  it('[KEEP-1] changes nothing when run a second time', async () => {
    const p = project({ 'CLAUDE.md': '# Notes\n' })
    p.commit('Agent notes')
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const first = snapshot(p.dir)
    const again = await runInit(p.dir, ...goodArgs())
    expect(again.code).toBe(0)
    expect(snapshot(p.dir)).toEqual(first)
  })

  it('[KEEP-1] changes nothing when run a second time with other options', async () => {
    const p = project()
    expect((await runInit(p.dir, ...goodArgs())).code).toBe(0)
    const first = snapshot(p.dir)
    const again = await runInit(p.dir, '--test-command', 'make test', '--approver', pubFile('stranger'), '--ref', REF)
    expect(again.code).toBe(0)
    expect(snapshot(p.dir)).toEqual(first)
  })
})
