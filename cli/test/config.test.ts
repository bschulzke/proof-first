import { describe, expect, it } from 'vitest'
import { CONFIG_FILE, ConfigError, isProtected, parseConfig } from '../src/config.js'

const minimal = JSON.stringify({ tests: { command: 'npm test' } })

describe('settings', () => {
  it('[CFG-1] fills in every default', () => {
    expect(parseConfig(minimal)).toEqual({
      criteria: 'proof/criteria/',
      cheats: 'proof/cheats/',
      cheatsPerCriterion: 3,
      tests: { paths: ['test/'], command: 'npm test' },
      red: { failureTypes: ['AssertionError'], stubMarker: 'proof-first: not implemented' },
      protectedPaths: [],
      approvers: [],
      mutation: null,
    })
  })

  it('[CFG-1] keeps settings that are given', () => {
    const config = parseConfig(
      JSON.stringify({
        criteria: 'spec/criteria/',
        cheats: 'spec/cheats/',
        cheatsPerCriterion: 5,
        tests: { paths: ['tests/'], command: 'pytest' },
        red: { failureTypes: ['AssertionError', 'ExpectationFailed'], stubMarker: 'TODO' },
        protectedPaths: ['src/types.ts'],
        approvers: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample dev'],
        mutation: { command: 'npx stryker run', report: 'reports/mutation.json', threshold: 80 },
      }),
    )
    expect(config.criteria).toBe('spec/criteria/')
    expect(config.cheats).toBe('spec/cheats/')
    expect(config.cheatsPerCriterion).toBe(5)
    expect(config.tests).toEqual({ paths: ['tests/'], command: 'pytest' })
    expect(config.red).toEqual({ failureTypes: ['AssertionError', 'ExpectationFailed'], stubMarker: 'TODO' })
    expect(config.protectedPaths).toEqual(['src/types.ts'])
    expect(config.approvers).toEqual(['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample dev'])
    expect(config.mutation).toEqual({ command: 'npx stryker run', report: 'reports/mutation.json', threshold: 80 })
  })

  it('[CFG-1] fills in a partly given section', () => {
    const config = parseConfig(JSON.stringify({ tests: { command: 'npm test' }, red: { stubMarker: 'TODO' } }))
    expect(config.red).toEqual({ failureTypes: ['AssertionError'], stubMarker: 'TODO' })
  })

  it('[CFG-2] refuses an unknown setting by name', () => {
    const text = JSON.stringify({ tests: { command: 'npm test' }, cheatsPerCriteria: 3 })
    expect(() => parseConfig(text)).toThrow(ConfigError)
    expect(() => parseConfig(text)).toThrow(/cheatsPerCriteria/)
  })

  it('[CFG-2] refuses an unknown setting inside a section by name', () => {
    const text = JSON.stringify({ tests: { command: 'npm test', path: ['test/'] } })
    expect(() => parseConfig(text)).toThrow(ConfigError)
    expect(() => parseConfig(text)).toThrow(/path/)
  })

  it('[CFG-2] refuses a wrongly typed setting by name', () => {
    const text = JSON.stringify({ tests: { command: 'npm test' }, cheatsPerCriterion: '3' })
    expect(() => parseConfig(text)).toThrow(ConfigError)
    expect(() => parseConfig(text)).toThrow(/cheatsPerCriterion/)
  })

  it.each([
    ['approvers', { approvers: 'ssh-ed25519 AAAA dev' }],
    ['protectedPaths', { protectedPaths: [1] }],
    ['threshold', { mutation: { command: 'x', report: 'r.json', threshold: '80' } }],
    ['cheatsPerCriterion', { cheatsPerCriterion: 0 }],
  ])('[CFG-2] refuses a bad %s', (name, extra) => {
    const text = JSON.stringify({ tests: { command: 'npm test' }, ...extra })
    expect(() => parseConfig(text)).toThrow(ConfigError)
    expect(() => parseConfig(text)).toThrow(new RegExp(name))
  })

  it('[CFG-2] refuses text that is not JSON', () => {
    expect(() => parseConfig('{ tests: ')).toThrow(ConfigError)
  })

  it('[CFG-3] requires the test command', () => {
    expect(() => parseConfig('{}')).toThrow(ConfigError)
    expect(() => parseConfig('{}')).toThrow(/tests\.command/)
  })

  it('[CFG-3] refuses an empty test command', () => {
    expect(() => parseConfig(JSON.stringify({ tests: { command: '' } }))).toThrow(/tests\.command/)
  })
})

describe('protected files', () => {
  const config = parseConfigSafe({ tests: { command: 'npm test' }, protectedPaths: ['src/types.ts'] })

  it.each([
    'test/add.test.ts',
    'test/deep/nested/case.test.ts',
    'proof/criteria/add.md',
    'proof/cheats/ADD-1/a.patch',
    'src/types.ts',
    CONFIG_FILE,
  ])('[CFG-4] %s is protected', (path) => {
    expect(isProtected(config(), path)).toBe(true)
  })

  it.each(['src/add.ts', 'README.md', 'testing/notes.md', 'src/types.tsx'])('[CFG-4] %s is not protected', (path) => {
    expect(isProtected(config(), path)).toBe(false)
  })

  it('[CFG-4] matches * within one folder and ** across folders', () => {
    const globs = parseConfigSafe({
      tests: { command: 'npm test', paths: ['src/**/*.spec.ts'] },
      protectedPaths: ['contracts/*.ts'],
    })
    expect(isProtected(globs(), 'src/add.spec.ts')).toBe(true)
    expect(isProtected(globs(), 'src/math/add.spec.ts')).toBe(true)
    expect(isProtected(globs(), 'src/add.ts')).toBe(false)
    expect(isProtected(globs(), 'contracts/add.ts')).toBe(true)
    expect(isProtected(globs(), 'contracts/math/add.ts')).toBe(false)
  })

  it('[CFG-4] protects the criteria and cheats folders wherever they are set', () => {
    const moved = parseConfigSafe({ tests: { command: 'npm test' }, criteria: 'spec/', cheats: 'attacks/' })
    expect(isProtected(moved(), 'spec/add.md')).toBe(true)
    expect(isProtected(moved(), 'attacks/ADD-1/a.patch')).toBe(true)
    expect(isProtected(moved(), 'proof/criteria/add.md')).toBe(false)
  })
})

// Builds the settings when a test runs, not when the file loads, so one
// broken parser fails each test on its own instead of the whole file.
function parseConfigSafe(raw: unknown) {
  return () => parseConfig(JSON.stringify(raw))
}
