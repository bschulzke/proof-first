export interface Io {
  cwd: string
  stdout: (text: string) => void
  stderr: (text: string) => void
}

/** Runs "proof-first <command> ...". Resolves to the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  throw new Error('proof-first: not implemented')
}
