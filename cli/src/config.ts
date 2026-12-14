import type { Gate, ProofConfig } from './types.js'

export const CONFIG_FILE = 'proof-first.config.json'

/** Thrown for settings that can't be used. The message names the setting. */
export class ConfigError extends Error {
  override name = 'ConfigError'
}

type Raw = Record<string, unknown>

const DEFAULTS = {
  criteria: 'proof/criteria/',
  testPaths: ['test/'],
  failureTypes: ['AssertionError'],
  stubMarker: 'proof-first: not implemented',
}

/** Reads proof-first.config.json, filling in defaults. Throws ConfigError. */
export function parseConfig(text: string): ProofConfig {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new ConfigError(`${CONFIG_FILE} isn't valid JSON: ${(error as Error).message}`)
  }
  const top = section(raw, '', true)
  allowOnly(top, '', ['criteria', 'tests', 'red', 'protectedPaths', 'exemptPaths', 'approvers', 'gates', 'mutation'])

  if (top.tests === undefined) throw new ConfigError('The setting tests.command is required')
  const tests = section(top.tests, 'tests')
  allowOnly(tests, 'tests.', ['paths', 'command'])
  const command = requiredText(tests.command, 'tests.command')

  const red = top.red === undefined ? {} : section(top.red, 'red')
  allowOnly(red, 'red.', ['failureTypes', 'stubMarker'])

  let mutation: ProofConfig['mutation'] = null
  if (top.mutation !== undefined && top.mutation !== null) {
    const m = section(top.mutation, 'mutation')
    allowOnly(m, 'mutation.', ['command', 'report', 'threshold'])
    const threshold = m.threshold
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      throw new ConfigError('The setting mutation.threshold is required and must be a number from 0 to 100')
    }
    mutation = {
      command: requiredText(m.command, 'mutation.command'),
      report: requiredText(m.report, 'mutation.report'),
      threshold,
    }
  }

  const stubMarker = red.stubMarker ?? DEFAULTS.stubMarker
  if (typeof stubMarker !== 'string' || stubMarker.trim() === '') {
    // An empty marker is part of every message, so every failure would count as the right one.
    throw new ConfigError("The setting red.stubMarker must be text that isn't empty")
  }

  return {
    criteria: folder(top.criteria, 'criteria', DEFAULTS.criteria),
    tests: { paths: textList(tests.paths, 'tests.paths', DEFAULTS.testPaths), command },
    red: { failureTypes: textList(red.failureTypes, 'red.failureTypes', DEFAULTS.failureTypes), stubMarker },
    protectedPaths: textList(top.protectedPaths, 'protectedPaths', []),
    approvers: textList(top.approvers, 'approvers', []),
    exemptPaths: textList(top.exemptPaths, 'exemptPaths', []),
    gates: gateList(top.gates),
    mutation,
  }
}

/** Whether a path, from the repository root, is a protected file. */
export function isProtected(config: ProofConfig, path: string): boolean {
  if (path === CONFIG_FILE) return true
  const patterns = [config.criteria, ...config.tests.paths, ...config.protectedPaths]
  return patterns.some((pattern) => matches(pattern, path))
}

/** SHORT-2: whether a path isn't app code. Criteria and test files never are. */
export function isExempt(config: ProofConfig, path: string): boolean {
  if (matches(config.criteria, path) || config.tests.paths.some((pattern) => matches(pattern, path))) return false
  return config.exemptPaths.some((pattern) => matches(pattern, path))
}

/**
 * Whether a path matches a pattern. A trailing "/" covers everything under a
 * folder, "*" matches within one folder and "**" across any number, including none.
 */
export function matches(pattern: string, path: string): boolean {
  let p = pattern.startsWith('./') ? pattern.slice(2) : pattern
  if (p === '') return false
  const isFolder = p.endsWith('/')
  if (isFolder) p = p.slice(0, -1)
  let source = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') {
        source += '(?:[^/]*/)*'
        i += 2
      } else {
        source += '.*'
        i += 1
      }
    } else if (c === '*') {
      source += '[^/]*'
    } else {
      source += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}${isFolder ? '/.+' : ''}$`, 's').test(path)
}

/** GATE-1, CFG-2: the gates, each only a name and a command, with no two names alike. */
function gateList(value: unknown): Gate[] {
  if (value === undefined) return []
  const wrong = new ConfigError('The setting gates must be a list of objects, each with only a name and a command, both text, and no two with the same name')
  if (!Array.isArray(value)) throw wrong
  const names = new Set<string>()
  return value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw wrong
    const { name, command, ...rest } = item as Raw
    if (Object.keys(rest).length > 0) throw wrong
    if (typeof name !== 'string' || name.trim() === '' || typeof command !== 'string' || command.trim() === '') throw wrong
    if (names.has(name)) throw wrong
    names.add(name)
    return { name, command }
  })
}

function section(value: unknown, name: string, top = false): Raw {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(top ? `${CONFIG_FILE} must hold a JSON object` : `The setting ${name} must be an object`)
  }
  return value as Raw
}

function allowOnly(value: Raw, prefix: string, known: string[]): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) throw new ConfigError(`Unknown setting ${prefix}${key}`)
  }
}

function requiredText(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigError(`The setting ${name} is required and must be text that isn't empty`)
  }
  return value
}

function textList(value: unknown, name: string, fallback: string[]): string[] {
  if (value === undefined) return [...fallback]
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new ConfigError(`The setting ${name} must be a list of text`)
  }
  return [...value]
}

function folder(value: unknown, name: string, fallback: string): string {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || value.trim() === '' || value === '/' || value === './') {
    throw new ConfigError(`The setting ${name} must be a folder path`)
  }
  return value.endsWith('/') ? value : `${value}/`
}
