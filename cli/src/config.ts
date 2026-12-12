import type { ProofConfig } from './types.js'

export const CONFIG_FILE = 'proof-first.config.json'

/** Thrown for settings that can't be used. The message names the setting. */
export class ConfigError extends Error {
  override name = 'ConfigError'
}

/** Reads proof-first.config.json, filling in defaults. Throws ConfigError. */
export function parseConfig(text: string): ProofConfig {
  throw new Error('proof-first: not implemented')
}

/** Whether a path, from the repository root, is a protected file. */
export function isProtected(config: ProofConfig, path: string): boolean {
  throw new Error('proof-first: not implemented')
}
