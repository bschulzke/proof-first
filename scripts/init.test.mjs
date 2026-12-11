import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { init, listFiles, mergeBlock, validateOptions } from './init.mjs'

const OPTS = { repo: 'owner/proof-template', ref: 'c'.repeat(40), version: 'v1', defaultBranch: 'master' }

test('copies every template file with the shared checks pinned and no placeholder left', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-'))
  const r = init(dir, OPTS)
  assert.ok(r.written.includes('proof.config.json'))
  assert.ok(r.written.includes('.github/workflows/verification-guard.yml'))
  for (const f of listFiles(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /__TEMPLATE_/, f)
  assert.match(fs.readFileSync(path.join(dir, '.github/workflows/proof-checks.yml'), 'utf8'), /owner\/proof-template\/actions\/adversary-report@c{40} # v1/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'proof.config.json'), 'utf8')).defaultBranch, 'master')
})

test('never overwrites a project file, but merges the rules block into CLAUDE.md, once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-'))
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# My project\n\nKeep this.\n')
  fs.mkdirSync(path.join(dir, '.github'))
  fs.writeFileSync(path.join(dir, '.github/pull_request_template.md'), 'mine')
  const r = init(dir, OPTS)
  assert.deepEqual(r.merged, ['CLAUDE.md'])
  assert.ok(r.skipped.includes('.github/pull_request_template.md'))
  assert.equal(fs.readFileSync(path.join(dir, '.github/pull_request_template.md'), 'utf8'), 'mine')
  const once = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8')
  assert.match(once, /^# My project\n\nKeep this\.\n\n<!-- proof-template:start -->/)
  init(dir, OPTS)
  assert.equal(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), once)
})

test('mergeBlock replaces an older block in place', () => {
  const old = 'a\n<!-- proof-template:start -->\nold\n<!-- proof-template:end -->\nb\n'
  assert.equal(mergeBlock(old, '<!-- proof-template:start -->\nnew\n<!-- proof-template:end -->\n'), 'a\n<!-- proof-template:start -->\nnew\n<!-- proof-template:end -->\nb\n')
})

test('refuses a ref that isn’t a full commit SHA, so a tag or branch can’t move the checks', () => {
  assert.match(validateOptions({ ...OPTS, ref: 'v1' }).join(), /40-character/)
  assert.match(validateOptions({ ...OPTS, repo: 'nope' }).join(), /owner\/name/)
  assert.deepEqual(validateOptions(OPTS), [])
})
