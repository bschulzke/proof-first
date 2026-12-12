import type { Cheat, CheatRun, Criterion, Finding } from './types.js'

/** The cheat patches among a list of repository paths. */
export function findCheats(paths: string[], cheatsFolder: string): Cheat[] {
  throw new Error('proof-first: not implemented')
}

/** CHEAT-1 and CHEAT-2 findings: patches filed under unknown IDs, criteria with too few cheats. */
export function checkCheatLayout(criteria: Criterion[], cheats: Cheat[], perCriterion: number): Finding[] {
  throw new Error('proof-first: not implemented')
}

/** The paths a patch changes, from its diff headers. */
export function patchedFiles(patch: string): string[] {
  throw new Error('proof-first: not implemented')
}

/** CHEAT-3, CHEAT-4 and CHEAT-5 findings for one tried cheat. */
export function judgeCheatRun(cheat: Cheat, run: CheatRun): Finding[] {
  throw new Error('proof-first: not implemented')
}
