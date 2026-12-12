import { describe, it, expect } from 'vitest'
import { parseRewCsv, parseSquigRew, parseAutoeqCsv, bookToModels, squigBookToModels } from '../src/main/parsers'

describe('measurement parsers', () => {
  it('parseRewCsv accepts the old comma format and the new tab format (Crinacle 711 regression)', () => {
    expect(parseRewCsv('* header\n20,1.5\n100,2.0\n')).toEqual([[20, 1.5], [100, 2]])
    expect(parseRewCsv('Frequency\tdB\tUnweighted\n20.0\t1.5\t0\n100\t2.0\t0\n')).toEqual([[20, 1.5], [100, 2]])
    expect(parseRewCsv('20; 1.5\n')).toEqual([[20, 1.5]])
  })
  it('ignores comments, blank lines and non-numeric rows', () => {
    expect(parseRewCsv('! c\n\n   \nabc def\n1000 3\n')).toEqual([[1000, 3]])
    expect(parseSquigRew('* REW\n\n20 1 -30\n1000\t2\t5\n')).toEqual([[20, 1], [1000, 2]])
  })
  it('parseAutoeqCsv skips the header and reads frequency,raw', () => {
    expect(parseAutoeqCsv('frequency,raw\n20,1.5\n\n1000,0\nbad,line\n')).toEqual([[20, 1.5], [1000, 0]])
    expect(parseAutoeqCsv('')).toEqual([])
  })
})

describe('phone book flattening', () => {
  it('handles plain strings, single files, suffix variants and multi-channel file arrays', () => {
    const book = [
      { name: 'Moondrop', phones: ['Aria', { name: 'Blessing 3', file: 'Moondrop Blessing 3' }, { name: 'Kato', file: ['Kato A.txt', 'Kato B.txt'], suffix: ['(A)', '(B)'] }] },
      { name: 'Sennheiser', suffix: 'Co', phones: [{ name: 'IE200', file: ['IE200 L.txt', 'IE200 R.txt'] }] },
      { name: 'Variants', phones: [{ name: 'X', file: ['X one.txt', 'X two.txt'] }] }
    ]
    const m = bookToModels(book, '711')
    expect(m.map((x) => x.name)).toEqual(['Moondrop Aria', 'Moondrop Blessing 3', 'Moondrop Kato (A)', 'Moondrop Kato (B)', 'Sennheiser Co IE200', 'Variants X (X one)', 'Variants X (X two)'])
    expect(m[5].files).toEqual(['X one.txt'])
    expect(m.every((x) => x.rig === '711')).toBe(true)
  })
  it('does not throw on malformed entries (a bad site must not break the whole database)', () => {
    expect(bookToModels(null, '711')).toEqual([])
    expect(bookToModels([null, { name: 'NoPhones' }, { name: 'Ok', phones: ['A'] }], '711').map((x) => x.name)).toEqual(['Ok A'])
    expect(squigBookToModels({ not: 'an array' })).toEqual([])
  })
  it('squig.link books flatten with suffixes and drop entries without a file', () => {
    const out = squigBookToModels([{ name: 'Brand', phones: ['Plain', { name: 'Two', file: ['a', 'b'], suffix: ['x', 'y'] }, { name: 'Gone', file: '' }] }])
    expect(out.map((x) => [x.name, x.file])).toEqual([['Brand Plain', 'Plain'], ['Brand Two x', 'a'], ['Brand Two y', 'b'], ['Brand Gone', 'Gone']])
  })
})
