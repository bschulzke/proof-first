import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { approvalHash, approvalTrailer } from '../src/approval.js'

// APPROVE-2's definition, written out independently of the code under test.
function expectedHash(files: { path: string; content: string }[]): string {
  const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
  const lines = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.path}\0${sha(f.content)}\n`)
    .join('')
  return sha(lines)
}

describe('approval hash', () => {
  const files = [
    { path: 'test/run.mjs', content: 'run' },
    { path: 'proof/criteria/add.md', content: '## ADD-1: Adding\n' },
    { path: 'proof-first.config.json', content: '{}' },
  ]

  it('[APPROVE-2] hashes the protected files as the criteria define it', () => {
    expect(approvalHash(files)).toBe(expectedHash(files))
  })

  it('[APPROVE-2] does not depend on the order the files come in', () => {
    expect(approvalHash([...files].reverse())).toBe(approvalHash(files))
  })

  it('[APPROVE-2] changes when any file changes, is added or is renamed', () => {
    const base = approvalHash(files)
    expect(approvalHash([{ ...files[0]!, content: 'run!' }, files[1]!, files[2]!])).not.toBe(base)
    expect(approvalHash([...files, { path: 'test/more.mjs', content: '' }])).not.toBe(base)
    expect(approvalHash([{ ...files[0]!, path: 'test/run2.mjs' }, files[1]!, files[2]!])).not.toBe(base)
  })

  it('[APPROVE-2] hashes bytes as given', () => {
    const bytes = new Uint8Array([0xff, 0x00, 0x41])
    const sha = (d: Uint8Array | string) => createHash('sha256').update(d).digest('hex')
    expect(approvalHash([{ path: 'bin.dat', content: bytes }])).toBe(sha(`bin.dat\0${sha(bytes)}\n`))
  })

  it('[APPROVE-2] sorts paths by their bytes, not by locale', () => {
    const mixed = [
      { path: 'test/a.mjs', content: 'a' },
      { path: 'test/B.mjs', content: 'B' },
      { path: 'test/_x.mjs', content: '_' },
      { path: 'test/é.mjs', content: 'e' },
      { path: 'Test.md', content: 'T' },
    ]
    expect(approvalHash(mixed)).toBe(expectedHash(mixed))
  })

  it('[APPROVE-2] is a 64-character lowercase hex string', () => {
    expect(approvalHash(files)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('approval line', () => {
  const hash = 'a'.repeat(64)

  it('[APPROVE-1] reads the hash from a Proof-Approved line', () => {
    expect(approvalTrailer(`Approve the adding criteria\n\nProof-Approved: ${hash}\n`)).toBe(hash)
  })

  it('[APPROVE-1] finds no approval in an ordinary message', () => {
    expect(approvalTrailer('Implement adding\n\nCloses #3\n')).toBeNull()
  })

  it('[APPROVE-1] needs the line to start with Proof-Approved', () => {
    expect(approvalTrailer(`Mention of Proof-Approved: ${hash} in passing\n`)).toBeNull()
  })

  it('[APPROVE-1] ignores a Proof-Approved line without a full hash', () => {
    expect(approvalTrailer('Proof-Approved: abc123\n')).toBeNull()
    expect(approvalTrailer('Proof-Approved: \n')).toBeNull()
  })
})
