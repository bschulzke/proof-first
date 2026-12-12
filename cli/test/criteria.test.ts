import { describe, expect, it } from 'vitest'
import { CriteriaError, parseCriteria } from '../src/criteria.js'

describe('criteria files', () => {
  it('[CRIT-1] reads one criterion per ## heading', () => {
    const criteria = parseCriteria([
      {
        path: 'proof/criteria/add.md',
        content: '# Adding\n\nIntro text.\n\n## ADD-1: Adding two numbers\n\n2 plus 3 is 5.\n\n## ADD-2: Adding negatives\n\n-2 plus -3 is -5.\n',
      },
    ])
    expect(criteria).toEqual([
      { id: 'ADD-1', title: 'Adding two numbers', description: '2 plus 3 is 5.', file: 'proof/criteria/add.md' },
      { id: 'ADD-2', title: 'Adding negatives', description: '-2 plus -3 is -5.', file: 'proof/criteria/add.md' },
    ])
  })

  it('[CRIT-1] keeps other heading levels as part of the description', () => {
    const [criterion] = parseCriteria([
      { path: 'a.md', content: '## ADD-1: Adding\n\nFirst.\n\n### Example\n\n2 plus 3 is 5.\n' },
    ])
    expect(criterion?.description).toBe('First.\n\n### Example\n\n2 plus 3 is 5.')
  })

  it('[CRIT-1] reads criteria from several files in order', () => {
    const criteria = parseCriteria([
      { path: 'a.md', content: '## A-1: First\n' },
      { path: 'b.md', content: '## B-1: Second\n' },
    ])
    expect(criteria.map((c) => [c.id, c.file])).toEqual([
      ['A-1', 'a.md'],
      ['B-1', 'b.md'],
    ])
  })

  it('[CRIT-1] reads a file with no criteria as none', () => {
    expect(parseCriteria([{ path: 'notes.md', content: '# Notes\n\nNothing here yet.\n' }])).toEqual([])
  })

  it('[CRIT-1] accepts IDs with digits after the first letter', () => {
    const [criterion] = parseCriteria([{ path: 'a.md', content: '## V2-10: Tenth\n' }])
    expect(criterion?.id).toBe('V2-10')
  })

  it.each(['## add one: Adding', '## ADD1: Adding', '## 1ADD-1: Adding', '## ADD-1 Adding', '## ADD-x: Adding'])(
    '[CRIT-2] refuses the heading "%s", naming the file and heading',
    (heading) => {
      const files = [{ path: 'proof/criteria/add.md', content: `${heading}\n\nText.\n` }]
      expect(() => parseCriteria(files)).toThrow(CriteriaError)
      expect(() => parseCriteria(files)).toThrow(/proof\/criteria\/add\.md/)
      expect(() => parseCriteria(files)).toThrow(new RegExp(escape(heading.slice(3))))
    },
  )

  it('[CRIT-3] refuses the same ID twice, naming both files', () => {
    const files = [
      { path: 'a.md', content: '## ADD-1: Adding\n' },
      { path: 'b.md', content: '## ADD-1: Adding again\n' },
    ]
    expect(() => parseCriteria(files)).toThrow(CriteriaError)
    expect(() => parseCriteria(files)).toThrow(/a\.md/)
    expect(() => parseCriteria(files)).toThrow(/b\.md/)
  })

  it('[CRIT-3] refuses the same ID twice in one file', () => {
    const files = [{ path: 'a.md', content: '## ADD-1: Adding\n\n## ADD-1: Again\n' }]
    expect(() => parseCriteria(files)).toThrow(CriteriaError)
  })
})

describe('criteria files, edge cases', () => {
  it('[CRIT-1] keeps colons after the first in the title', () => {
    const [criterion] = parseCriteria([{ path: 'a.md', content: '## ADD-1: Ratio: 2 to 1\n\nText.\n' }])
    expect(criterion?.title).toBe('Ratio: 2 to 1')
  })

  it('[CRIT-1] keeps a level-one heading inside the description', () => {
    const [criterion] = parseCriteria([{ path: 'a.md', content: '## ADD-1: Adding\n\nFirst.\n\n# Aside\n\nSecond.\n' }])
    expect(criterion?.description).toBe('First.\n\n# Aside\n\nSecond.')
  })

  it.each(['## Add-1: Adding', '## ADD-1:', '## ADD-1: ', '## ADD-1:Adding', '## aDD-1: Adding'])(
    '[CRIT-2] refuses the heading "%s"',
    (heading) => {
      const files = [{ path: 'proof/criteria/add.md', content: `${heading}\n\nText.\n` }]
      expect(() => parseCriteria(files)).toThrow(CriteriaError)
      expect(() => parseCriteria(files)).toThrow(/proof\/criteria\/add\.md/)
    },
  )

  it('[CRIT-2] checks every heading, not only the first', () => {
    const files = [{ path: 'b.md', content: '## ADD-1: Adding\n\nText.\n\n## add two: Again\n\nMore.\n' }]
    expect(() => parseCriteria(files)).toThrow(CriteriaError)
    expect(() => parseCriteria(files)).toThrow(/add two/)
  })

  it('[CRIT-2] checks headings in every file', () => {
    const files = [
      { path: 'a.md', content: '## ADD-1: Adding\n' },
      { path: 'b.md', content: '## SUB-1: Taking away\n\n## sub 2: Again\n' },
    ]
    expect(() => parseCriteria(files)).toThrow(/b\.md/)
  })

  it('[CRIT-3] refuses a duplicate between any two files', () => {
    const files = [
      { path: 'a.md', content: '## ADD-1: Adding\n' },
      { path: 'b.md', content: '## SUB-1: Taking away\n' },
      { path: 'c.md', content: '## SUB-1: Taking away, again\n' },
    ]
    expect(() => parseCriteria(files)).toThrow(CriteriaError)
    expect(() => parseCriteria(files)).toThrow(/b\.md/)
    expect(() => parseCriteria(files)).toThrow(/c\.md/)
  })

  it('[CRIT-3] refuses a duplicate even with the same title', () => {
    const files = [
      { path: 'a.md', content: '## ADD-1: Adding\n' },
      { path: 'b.md', content: '## ADD-1: Adding\n' },
    ]
    expect(() => parseCriteria(files)).toThrow(CriteriaError)
  })
})

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
