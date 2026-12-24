import { describe, it, expect } from 'vitest'
import { scanBibtexEntries } from '../../lib/bibtex-scanner.ts'

/** The entries `text` declares, as plain objects. */
function scan(text: string) {
  return Array.from(scanBibtexEntries(text))
}

/** The keys `text` declares, which is all most cases care about. */
function keys(text: string) {
  return scan(text).map(entry => entry.key)
}

/** The slice of `text` an entry was found at, to pin its extent. */
function extents(text: string) {
  return scan(text).map(entry => text.slice(entry.start, entry.end))
}

describe('BibtexScanner', () => {
  describe('scanBibtexEntries', () => {
    it('finds nothing in an empty string', () => {
      expect(scan('')).to.deep.equal([])
    })

    it('reports an entry with its key and extent', () => {
      const text = '@article{smith2020,\n  title = {A paper},\n}'
      expect(scan(text)).to.deep.equal([
        {
          key: 'smith2020',
          start: 0,
          end: text.length,
          keyStart: 9,
          keyEnd: 18,
        },
      ])
    })

    it('reports the extent from the @ to past the closing brace', () => {
      const text = 'junk @misc{a,} trailing junk'
      expect(extents(text)).to.deep.equal(['@misc{a,}'])
    })

    it('reports an entry with no fields', () => {
      expect(keys('@misc{a}')).to.deep.equal(['a'])
    })

    it('reports several entries in order', () => {
      expect(keys('@misc{a,}\n@book{b,}\n@article{c,}')).to.deep.equal([
        'a',
        'b',
        'c',
      ])
    })

    it('reports entries sharing a key separately', () => {
      expect(keys('@misc{dup,}\n@misc{dup,}')).to.deep.equal(['dup', 'dup'])
    })

    it('accepts a parenthesised body', () => {
      expect(extents('@article(a, title = {x})')).to.deep.equal([
        '@article(a, title = {x})',
      ])
    })

    it('does not end a parenthesised body at a brace', () => {
      expect(extents('@article(a, title = {x}) @misc{b,}')).to.deep.equal([
        '@article(a, title = {x})',
        '@misc{b,}',
      ])
    })

    it('ignores the case of the entry type', () => {
      expect(keys('@ARTICLE{a,}')).to.deep.equal(['a'])
    })

    it('keeps the case of the citation key', () => {
      expect(keys('@misc{MixedCase,}')).to.deep.equal(['MixedCase'])
    })

    it('accepts a key starting with a digit', () => {
      expect(keys('@misc{1984orwell,}')).to.deep.equal(['1984orwell'])
    })

    it('accepts a non-ascii key', () => {
      expect(keys('@misc{grüße,}')).to.deep.equal(['grüße'])
    })

    it('reports no entry when the key is missing', () => {
      expect(keys('@article{,\n  title = {x},\n}')).to.deep.equal([])
    })
  })

  describe('entry types without a citation key', () => {
    it('reports no entry for @string', () => {
      expect(keys('@string{jcp = "J. Comp. Phys."}')).to.deep.equal([])
    })

    it('reports no entry for @preamble', () => {
      expect(keys('@preamble{"\\newcommand{\\x}{y}"}')).to.deep.equal([])
    })

    it('reports no entry for @comment', () => {
      expect(keys('@comment{anything at all}')).to.deep.equal([])
    })

    it('ignores the case of those types', () => {
      expect(keys('@sTrInG{jcp = "x"}')).to.deep.equal([])
    })

    it('swallows an entry written inside a @comment', () => {
      expect(keys('@comment{@article{hidden,}}\n@misc{a,}')).to.deep.equal([
        'a',
      ])
    })

    it('resumes after a @string', () => {
      expect(keys('@string{jcp = "x"}\n@misc{a,}')).to.deep.equal(['a'])
    })
  })

  describe('field values', () => {
    it('skips nested braces', () => {
      expect(
        extents('@misc{a, title = {The {Riemann} {{H}ypothesis}}}')
      ).to.deep.equal(['@misc{a, title = {The {Riemann} {{H}ypothesis}}}'])
    })

    it('skips a quoted value', () => {
      expect(extents('@misc{a, title = "quoted"}')).to.deep.equal([
        '@misc{a, title = "quoted"}',
      ])
    })

    it('does not end a quoted value at a brace', () => {
      expect(extents('@misc{a, title = "a {brace} here"}')).to.deep.equal([
        '@misc{a, title = "a {brace} here"}',
      ])
    })

    it('ends a literal at its first unnested closing brace', () => {
      // "{a }" closes there, leaving "b" as a syntax error that costs the
      // entry.
      expect(extents('@misc{a, title = {a } b}} @misc{b,}')).to.deep.equal([
        '@misc{b,}',
      ])
    })

    it('skips a numeric value', () => {
      expect(extents('@misc{a, year = 2020}')).to.deep.equal([
        '@misc{a, year = 2020}',
      ])
    })

    it('skips a named string reference', () => {
      expect(extents('@misc{a, journal = jcp}')).to.deep.equal([
        '@misc{a, journal = jcp}',
      ])
    })

    it('skips concatenated values', () => {
      expect(extents('@misc{a, title = "x" # jcp # {y}}')).to.deep.equal([
        '@misc{a, title = "x" # jcp # {y}}',
      ])
    })

    it('accepts a field with no value', () => {
      expect(extents('@misc{a, title = , year = 2020}')).to.deep.equal([
        '@misc{a, title = , year = 2020}',
      ])
    })

    it('accepts a trailing comma', () => {
      expect(extents('@misc{a, year = 2020,}')).to.deep.equal([
        '@misc{a, year = 2020,}',
      ])
    })

    it('accepts a value spanning several lines', () => {
      const text = '@misc{a,\n  title = {one\n  two\n  three},\n}'
      expect(extents(text)).to.deep.equal([text])
    })
  })

  describe('comments and junk', () => {
    it('skips a % comment line', () => {
      expect(keys('% @misc{commented,}\n@misc{a,}')).to.deep.equal(['a'])
    })

    it('ends a % comment at a carriage return', () => {
      expect(keys('% commented\r@misc{a,}')).to.deep.equal(['a'])
    })

    it('skips a % comment inside an entry', () => {
      const text = '@misc{a,\n  % a note\n  year = 2020,\n}'
      expect(extents(text)).to.deep.equal([text])
    })

    it('does not open a comment at a % in the middle of a word', () => {
      expect(keys('Junk% @misc{a,}')).to.deep.equal(['a'])
    })

    it('opens a comment at a % that starts a word', () => {
      expect(keys('Junk % @misc{a,}')).to.deep.equal([])
    })

    it('starts an entry at an @ in the middle of a word', () => {
      expect(keys('junk@misc{a,}')).to.deep.equal(['a'])
    })

    it('skips free text between entries', () => {
      expect(keys('@misc{a,}\nSome prose here.\n@misc{b,}')).to.deep.equal([
        'a',
        'b',
      ])
    })
  })

  describe('malformed input', () => {
    it('discards an entry left unterminated at the end of the text', () => {
      expect(scan('@misc{a, title = {unclosed')).to.deep.equal([])
    })

    it('discards an entry that is never closed', () => {
      expect(keys('@misc{a, title = {x}\n@misc{b,}')).to.deep.equal(['b'])
    })

    it('discards an entry stopped by a character the grammar disallows', () => {
      expect(extents('@misc{a !\n@misc{b,}')).to.deep.equal(['@misc{b,}'])
    })

    it('hands the next @ to a fresh entry', () => {
      expect(keys('@misc{a, title = @misc{b,}')).to.deep.equal(['b'])
    })

    it('reports no entry for a bare @', () => {
      expect(keys('@')).to.deep.equal([])
    })

    it('makes progress through a run of bare @ signs', () => {
      expect(keys('@@@@misc{a,}')).to.deep.equal(['a'])
    })

    it('reports no entry when the body never opens', () => {
      expect(keys('@article\n@misc{a,}')).to.deep.equal(['a'])
    })

    it('discards an entry with an unopened brace in a quoted value', () => {
      expect(extents('@misc{a, title = "x } y"}')).to.deep.equal([])
    })

    it('does not let an unclosed quoted value swallow the next entry', () => {
      const text =
        '@misc{a, title = "unclosed},\n}\n@misc{b,}\n% 6", approx}\n@misc{c,}'
      expect(extents(text)).to.deep.equal(['@misc{b,}', '@misc{c,}'])
    })

    it('discards a parenthesised @comment with an unopened brace', () => {
      expect(keys('@comment( } @misc{a,} )')).to.deep.equal(['a'])
    })
  })
})
