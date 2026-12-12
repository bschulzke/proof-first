'use strict'

const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const config = require('./config.cjs')

describe('globToRegExp', () => {
  test('`*` stays within one folder; `**/` spans any number, including none', () => {
    assert.ok(config.globToRegExp('src/*.ts').test('src/a.ts'))
    assert.ok(!config.globToRegExp('src/*.ts').test('src/x/a.ts'))
    assert.ok(config.globToRegExp('**/x.json').test('x.json'))
    assert.ok(config.globToRegExp('**/x.json').test('a/b/x.json'))
    assert.ok(!config.globToRegExp('**/x.json').test('a/bx.json'))
  })

  test('a trailing slash covers everything below the folder, and dots are literal', () => {
    assert.ok(config.globToRegExp('tests/fixtures/').test('tests/fixtures/a/b.json'))
    assert.ok(!config.globToRegExp('tests/fixtures/').test('tests/fixtures'))
    assert.ok(!config.globToRegExp('CLAUDE.md').test('CLAUDExmd'))
  })
})

describe('normalize', () => {
  test('fills in defaults for an empty config', () => {
    const cfg = config.normalize({})
    assert.equal(cfg.defaultBranch, 'main')
    assert.deepEqual(cfg.tests.paths, ['tests/'])
    assert.equal(cfg.mutation, null)
    assert.equal(cfg.renovate, null)
  })

  test('rejects a misspelled setting instead of silently ignoring it', () => {
    assert.throws(() => config.normalize({ protectedPath: ['x/'] }), /unknown setting\(s\): protectedPath/)
  })

  test('rejects settings that would leave nothing to check', () => {
    assert.throws(() => config.normalize({ tests: { paths: [] } }), /tests\.paths/)
    assert.throws(() => config.normalize({ mutation: { report: 'r.json', threshold: 120 } }), /threshold/)
    assert.throws(() => config.normalize({ mutation: { threshold: 80 } }), /mutation\.report/)
    assert.throws(() => config.normalize({ adversary: { reports: 'docs/adversary/' } }), /unknown setting\(s\): adversary/)
    assert.throws(() => config.normalize({ tests: { paths: ['tests/'], specs: ['tests/**'] } }), /unknown setting\(s\): tests\.specs/)
    assert.throws(() => config.normalize({ defaultBranch: 'main; rm -rf /' }), /defaultBranch/)
  })

  test('isn’t valid JSON: says so', () => {
    assert.throws(() => config.parse('{'), /isn't valid JSON/)
  })
})

test('protected globs always include CI, the rules for agents, the config, and the tests', () => {
  const globs = config.protectedGlobs(config.normalize({ tests: { paths: ['test/'] }, protectedPaths: ['Dockerfile'] }))
  for (const g of ['.github/', '.claude/', 'CLAUDE.md', 'proof.config.json', 'test/', 'Dockerfile']) assert.ok(globs.includes(g), g)
})
