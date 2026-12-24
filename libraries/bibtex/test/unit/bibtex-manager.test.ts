import { describe, it, expect } from 'vitest'
import {
  addBibtexEntries,
  computeBibtexAppend,
  editBibtexEntry,
  deleteBibtexEntries,
  findBibtexEntriesInContent,
} from '../../lib/bibtex-manager.ts'
import { DuplicateCitationKeyError } from '../../lib/errors.ts'

/** The file as it stands afterwards, for readability in expectations. */
function appended(text: string, bibtex: string) {
  return addBibtexEntries(text, bibtex).content
}

describe('BibtexManager', () => {
  describe('addBibtexEntries', () => {
    it('writes an entry into an empty file without a leading blank line', () => {
      expect(addBibtexEntries('', '@misc{a,\n  year = 2020,\n}')).to.deep.equal(
        {
          content: '@misc{a,\n  year = 2020,\n}',
          keys: ['a'],
        }
      )
    })

    it('treats a file holding only whitespace as empty', () => {
      expect(addBibtexEntries('\n  \n', '@misc{a,}').content).to.equal(
        '@misc{a,}'
      )
    })

    it('separates the entry from a file that has content', () => {
      expect(addBibtexEntries('@misc{existing,}', '@misc{a,}')).to.deep.equal({
        content: '@misc{existing,}\n\n@misc{a,}',
        keys: ['a'],
      })
    })

    it('keeps the newline a file ended with', () => {
      expect(addBibtexEntries('@misc{existing,}\n', '@misc{a,}')).to.deep.equal(
        {
          content: '@misc{existing,}\n\n@misc{a,}\n',
          keys: ['a'],
        }
      )
    })

    it('does not add to the blank lines a file ended with', () => {
      expect(appended('@misc{existing,}\n\n\n', '@misc{a,}')).to.equal(
        '@misc{existing,}\n\n@misc{a,}\n'
      )
    })

    it('separates entries from each other with a blank line', () => {
      expect(addBibtexEntries('', '@misc{a,} @misc{b,}')).to.deep.equal({
        content: '@misc{a,}\n\n@misc{b,}',
        keys: ['a', 'b'],
      })
    })

    it('writes an entry as it was given, apart from its key', () => {
      const entry = '@article{a,\n\tTITLE  =  {Spaced   out},\n}'
      expect(addBibtexEntries('', entry).content).to.equal(entry)
    })

    it('leaves the file alone when there are no entries', () => {
      expect(addBibtexEntries('@misc{existing,}', '')).to.deep.equal({
        content: '@misc{existing,}',
        keys: [],
      })
    })

    it('leaves the file alone when the text declares no entry', () => {
      expect(
        addBibtexEntries('@misc{existing,}', 'not bibtex at all')
      ).to.deep.equal({
        content: '@misc{existing,}',
        keys: [],
      })
    })
  })

  describe('computeBibtexAppend', () => {
    /** The content after applying the edit, as the caller's history would. */
    function applied(content: string, bibtex: string) {
      const { edit } = computeBibtexAppend(content, bibtex)
      if (edit == null) {
        return content
      }
      return content.slice(0, edit.start) + edit.text + content.slice(edit.end)
    }

    it('writes over an empty file, without a leading blank line', () => {
      expect(computeBibtexAppend('', '@misc{a,}')).to.deep.equal({
        keys: ['a'],
        edit: { start: 0, end: 0, text: '@misc{a,}' },
      })
    })

    it('writes over a file holding only whitespace', () => {
      expect(computeBibtexAppend('\n  \n', '@misc{a,}')).to.deep.equal({
        keys: ['a'],
        edit: { start: 0, end: 4, text: '@misc{a,}' },
      })
    })

    it('appends after a file that has content, with a blank line between', () => {
      const content = '@misc{existing,}'
      expect(computeBibtexAppend(content, '@misc{a,}')).to.deep.equal({
        keys: ['a'],
        edit: {
          start: content.length,
          end: content.length,
          text: '\n\n@misc{a,}',
        },
      })
    })

    it('keeps the newline a file ended with', () => {
      const content = '@misc{existing,}\n'
      expect(computeBibtexAppend(content, '@misc{a,}')).to.deep.equal({
        keys: ['a'],
        edit: {
          start: '@misc{existing,}'.length,
          end: content.length,
          text: '\n\n@misc{a,}\n',
        },
      })
    })

    it('replaces the blank lines a file ended with instead of adding to them', () => {
      expect(applied('@misc{existing,}\n\n\n', '@misc{a,}')).to.equal(
        '@misc{existing,}\n\n@misc{a,}\n'
      )
    })

    it('separates several entries from each other with a blank line', () => {
      expect(applied('', '@misc{a,} @misc{b,}')).to.equal(
        '@misc{a,}\n\n@misc{b,}'
      )
      expect(computeBibtexAppend('', '@misc{a,} @misc{b,}').keys).to.deep.equal(
        ['a', 'b']
      )
    })

    it('reports no edit and no keys when there are no entries', () => {
      expect(computeBibtexAppend('@misc{existing,}', '')).to.deep.equal({
        keys: [],
        edit: null,
      })
    })

    it('reports no edit and no keys when the text declares no entry', () => {
      expect(
        computeBibtexAppend('@misc{existing,}', 'not bibtex at all')
      ).to.deep.equal({ keys: [], edit: null })
    })

    it('renames a key the file already uses', () => {
      const { keys, edit } = computeBibtexAppend(
        '@misc{a,}',
        '@misc{a, year = 2020}'
      )
      expect(keys).to.have.length(1)
      expect(keys[0]).to.not.equal('a')
      expect(edit?.text).to.include(`@misc{${keys[0]},`)
    })

    it('counts the file and the appended text together when renaming', () => {
      const { keys } = computeBibtexAppend('@misc{a,}', '@misc{a,} @misc{a,}')
      expect(new Set([...keys, 'a']).size).to.equal(3)
    })

    it('reads a key declared inside a @comment as free', () => {
      expect(
        computeBibtexAppend('@comment{@misc{a,}}', '@misc{a,}').keys
      ).to.deep.equal(['a'])
    })

    describe('agreeing with addBibtexEntries', () => {
      const contents = [
        '',
        '\n',
        '@misc{existing,}',
        '@misc{existing,}\n',
        '@misc{existing,}\n\n\n',
        '% a comment\n@misc{a,}\n',
        '@misc{a,}\n\n@misc{b,}\n',
      ]
      const additions = [
        '@misc{a,}',
        '@misc{a,} @misc{a,}',
        '@article{c,\n  title = {T},\n}',
        'not bibtex at all',
        '',
      ]

      for (const content of contents) {
        for (const bibtex of additions) {
          it(`for ${JSON.stringify(content)} and ${JSON.stringify(bibtex)}`, () => {
            const expected = addBibtexEntries(content, bibtex)
            expect(applied(content, bibtex)).to.equal(expected.content)
            expect(computeBibtexAppend(content, bibtex).keys).to.deep.equal(
              expected.keys
            )
          })
        }
      }
    })
  })

  describe('editBibtexEntry', () => {
    it('replaces the entry under the old key', () => {
      expect(
        editBibtexEntry(
          '@misc{a,\n  year = 2020,\n}',
          '@misc{a,\n  year = 2021,\n}',
          'a'
        )
      ).to.deep.equal({
        content: '@misc{a,\n  year = 2021,\n}',
        key: 'a',
        start: 0,
        end: 25,
        text: '@misc{a,\n  year = 2021,\n}',
      })
    })

    it('leaves the other entries and the text between them alone', () => {
      const file =
        '@misc{a,}\n\n% a note\n@misc{b,\n  year = 2020,\n}\n\n@misc{c,}'
      expect(
        editBibtexEntry(file, '@misc{b,\n  year = 2021,\n}', 'b').content
      ).to.equal(
        '@misc{a,}\n\n% a note\n@misc{b,\n  year = 2021,\n}\n\n@misc{c,}'
      )
    })

    it('renames the entry when the key was changed', () => {
      expect(
        editBibtexEntry('@misc{a,}\n@misc{b,}', '@misc{c,}', 'a')
      ).to.deep.equal({
        content: '@misc{c,}\n@misc{b,}',
        key: 'c',
        start: 0,
        end: 9,
        text: '@misc{c,}',
      })
    })

    it('throws when the new key belongs to another entry', () => {
      expect(() => editBibtexEntry('@misc{a,}\n@misc{b,}', '@misc{b,}', 'a'))
        .to.throw(DuplicateCitationKeyError)
        .with.property('info')
        .that.deep.includes({ key: 'b' })
    })

    it('does not throw when the key is unchanged and the file has other entries', () => {
      expect(
        editBibtexEntry('@misc{a,}\n@misc{b,}', '@misc{a, year = 2021}', 'a')
          .key
      ).to.equal('a')
    })

    it('matches keys case-sensitively when looking for duplicates', () => {
      expect(
        editBibtexEntry('@misc{a,}\n@misc{B,}', '@misc{b,}', 'a').key
      ).to.equal('b')
    })

    it('reports no key and leaves the file alone when the old key is not in it', () => {
      expect(
        editBibtexEntry('@misc{a,}', '@misc{b,}', 'missing')
      ).to.deep.equal({
        content: '@misc{a,}',
        key: null,
      })
    })

    it('reports no key and leaves the file alone when the edit holds no entry', () => {
      expect(
        editBibtexEntry('@misc{a,}', 'not bibtex at all', 'a')
      ).to.deep.equal({
        content: '@misc{a,}',
        key: null,
      })
    })

    it('ignores a key declared inside a @comment', () => {
      expect(
        editBibtexEntry('@comment{@misc{b,}}\n@misc{a,}', '@misc{b,}', 'a').key
      ).to.equal('b')
    })
  })

  describe('deleteBibtexEntries', () => {
    it('removes the entry with the key', () => {
      expect(deleteBibtexEntries('@misc{a,}\n@misc{b,}', ['a'])).to.deep.equal({
        content: '\n@misc{b,}',
        keys: ['a'],
      })
    })

    it('removes only that entry, whole', () => {
      const file = '@misc{a,}\n@misc{b,\n  year = 2020,\n}\n@misc{c,}'
      expect(deleteBibtexEntries(file, ['b']).content).to.equal(
        '@misc{a,}\n\n@misc{c,}'
      )
    })

    it('leaves an empty file behind when it was the only entry', () => {
      expect(deleteBibtexEntries('@misc{a,}', ['a'])).to.deep.equal({
        content: '',
        keys: ['a'],
      })
    })

    it('removes several entries, whole, in one pass', () => {
      const file = '@misc{a,}\n@misc{b,\n  year = 2020,\n}\n@misc{c,}'
      const result = deleteBibtexEntries(file, ['a', 'c'])
      expect(result.content).to.equal('\n@misc{b,\n  year = 2020,\n}\n')
      expect(result.keys).to.have.members(['a', 'c'])
    })

    it('removes several entries whatever order the keys are given in', () => {
      const file = '@misc{a,}\n@misc{b,}\n@misc{c,}'
      expect(deleteBibtexEntries(file, ['c', 'a']).content).to.equal(
        '\n@misc{b,}\n'
      )
    })

    it('reports only the keys it removed when some are not in the file', () => {
      expect(
        deleteBibtexEntries('@misc{a,}\n@misc{b,}', ['a', 'missing'])
      ).to.deep.equal({
        content: '\n@misc{b,}',
        keys: ['a'],
      })
    })

    it('reports no keys and leaves the file alone when none are in it', () => {
      expect(deleteBibtexEntries('@misc{a,}', ['missing'])).to.deep.equal({
        content: '@misc{a,}',
        keys: [],
      })
    })

    it('matches keys case-sensitively', () => {
      expect(
        deleteBibtexEntries('@misc{Smith,}', ['smith']).keys
      ).to.deep.equal([])
    })

    it('does not remove an entry declared inside a @comment', () => {
      expect(
        deleteBibtexEntries('@comment{@misc{a,}}', ['a']).keys
      ).to.deep.equal([])
    })
  })

  describe('findBibtexEntriesInContent', () => {
    it('finds the entry with the key, with its range', () => {
      const content = '@misc{a,}\n@misc{b,\n  year = 2020,\n}\n@misc{c,}'
      const [entry, ...rest] = findBibtexEntriesInContent(content, ['b'])
      expect(rest).to.deep.equal([])
      expect(entry.key).to.equal('b')
      expect(content.slice(entry.start, entry.end)).to.equal(
        '@misc{b,\n  year = 2020,\n}'
      )
    })

    it('finds several entries, in the order they are in the file', () => {
      const content = '@misc{a,}\n@misc{b,}\n@misc{c,}'
      const found = findBibtexEntriesInContent(content, ['c', 'a'])
      expect(found.map(entry => entry.key)).to.deep.equal(['a', 'c'])
      expect(
        found.map(entry => content.slice(entry.start, entry.end))
      ).to.deep.equal(['@misc{a,}', '@misc{c,}'])
    })

    it('reports only the entries that are in the file', () => {
      const found = findBibtexEntriesInContent('@misc{a,}\n@misc{b,}', [
        'a',
        'missing',
      ])
      expect(found.map(entry => entry.key)).to.deep.equal(['a'])
    })

    it('finds nothing when none of the keys are in the file', () => {
      expect(
        findBibtexEntriesInContent('@misc{a,}', ['missing'])
      ).to.deep.equal([])
    })

    it('finds nothing when given no keys', () => {
      expect(findBibtexEntriesInContent('@misc{a,}', [])).to.deep.equal([])
    })

    it('finds nothing in an empty file', () => {
      expect(findBibtexEntriesInContent('', ['a'])).to.deep.equal([])
    })

    it('finds only the first of two entries sharing a key', () => {
      const content = '@misc{a, year = 1}\n@misc{a, year = 2}'
      const found = findBibtexEntriesInContent(content, ['a'])
      expect(found).toHaveLength(1)
      expect(content.slice(found[0].start, found[0].end)).to.equal(
        '@misc{a, year = 1}'
      )
    })

    it('matches keys case-sensitively', () => {
      expect(
        findBibtexEntriesInContent('@misc{Smith,}', ['smith'])
      ).to.deep.equal([])
    })

    it('does not find an entry declared inside a @comment', () => {
      expect(
        findBibtexEntriesInContent('@comment{@misc{a,}}', ['a'])
      ).to.deep.equal([])
    })

    it('agrees with the entries deleteBibtexEntries removes', () => {
      const content = '@misc{a,}\n@misc{b,}\n@misc{c,}'
      const keys = ['a', 'c', 'missing']
      expect(
        findBibtexEntriesInContent(content, keys).map(entry => entry.key)
      ).to.deep.equal(deleteBibtexEntries(content, keys).keys)
    })
  })

  describe('text that is not an entry', () => {
    it('leaves a comment written between entries behind', () => {
      expect(
        addBibtexEntries('', '@misc{a,}\n% a note\n@misc{b,}').content
      ).to.equal('@misc{a,}\n\n@misc{b,}')
    })

    it('leaves free text around an entry behind', () => {
      expect(
        addBibtexEntries('', 'junk before @misc{a,} junk after').content
      ).to.equal('@misc{a,}')
    })

    it('leaves a @string definition behind', () => {
      expect(
        addBibtexEntries('', '@string{jcp = "x"}\n@misc{a,}').content
      ).to.equal('@misc{a,}')
    })

    it('leaves a malformed entry behind', () => {
      expect(
        addBibtexEntries('@misc{existing,}', '@misc{a, title = {unclosed')
      ).to.deep.equal({
        content: '@misc{existing,}',
        keys: [],
      })
    })

    it('takes the well-formed entries around a malformed one', () => {
      expect(
        addBibtexEntries('', '@misc{a, title = {x}\n@misc{b,}').keys
      ).to.deep.equal(['b'])
    })
  })

  describe('citation keys already in the file', () => {
    it('keeps a key the file does not use', () => {
      expect(addBibtexEntries('@misc{other,}', '@misc{a,}').keys).to.deep.equal(
        ['a']
      )
    })

    it('renames a key the file already uses', () => {
      expect(addBibtexEntries('@misc{a,}', '@misc{a,}')).to.deep.equal({
        content: '@misc{a,}\n\n@misc{aa,}',
        keys: ['aa'],
      })
    })

    it('skips past variations the file already uses', () => {
      const file = '@misc{smith,}\n@misc{smitha,}\n@misc{smithb,}'
      expect(addBibtexEntries(file, '@misc{smith,}').keys).to.deep.equal([
        'smithc',
      ])
    })

    it('renames only the key, leaving the rest of the entry alone', () => {
      expect(
        appended('@misc{a,}', '@article{a,\n  title = {About a},\n}')
      ).to.equal('@misc{a,}\n\n@article{aa,\n  title = {About a},\n}')
    })

    it('matches keys case-sensitively', () => {
      expect(
        addBibtexEntries('@misc{Smith,}', '@misc{smith,}').keys
      ).to.deep.equal(['smith'])
    })

    it('ignores a key declared inside a @comment in the file', () => {
      expect(
        addBibtexEntries('@comment{@misc{a,}}', '@misc{a,}').keys
      ).to.deep.equal(['a'])
    })

    it('rolls the suffix over past z', () => {
      const taken = ['@misc{k,}']
      for (let i = 0; i < 26; i++) {
        taken.push(`@misc{k${String.fromCharCode(0x61 + i)},}`)
      }
      expect(
        addBibtexEntries(taken.join('\n'), '@misc{k,}').keys
      ).to.deep.equal(['kaa'])
    })
  })

  describe('citation keys repeated within the appended text', () => {
    it('gives each repeat its own variation', () => {
      expect(
        addBibtexEntries('', '@misc{a,} @misc{a,} @misc{a,}').keys
      ).to.deep.equal(['a', 'aa', 'ab'])
    })

    it('counts the file and the appended text together', () => {
      expect(
        addBibtexEntries('@misc{a,}', '@misc{a,} @misc{a,}').keys
      ).to.deep.equal(['aa', 'ab'])
    })

    it('does not take a key a later entry in the same text declares', () => {
      expect(addBibtexEntries('', '@misc{a,} @misc{aa,}').keys).to.deep.equal([
        'a',
        'aa',
      ])
    })
  })
})
