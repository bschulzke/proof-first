import { createHash } from 'node:crypto'
import type { SourceFile } from './types.js'

/** The approval hash of the protected files, as APPROVE-2 defines it. */
export function approvalHash(files: SourceFile[]): string {
  const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
  const lines = files
    .map((file) => ({ path: Buffer.from(file.path, 'utf8'), content: file.content }))
    .sort((a, b) => Buffer.compare(a.path, b.path))
    .map((file) => Buffer.concat([file.path, Buffer.from(`\0${sha(file.content)}\n`, 'utf8')]))
  return sha(Buffer.concat(lines))
}

/** The hash on a commit message's "Proof-Approved:" line, or null. */
export function approvalTrailer(message: string): string | null {
  return /^Proof-Approved: ([0-9a-f]{64})[ \t]*$/m.exec(message)?.[1] ?? null
}
