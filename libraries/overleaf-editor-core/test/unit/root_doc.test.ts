import { expect, describe, it } from 'vitest'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'

import {
  chooseRootDoc,
  chooseRootDocCandidate,
  rootDocCandidate,
  setMainPathnameOperations,
} from '../../lib/root_doc.ts'

const WITH_CLASS = '\\documentclass{article}\n\\begin{document}\nhi\n'
const WITHOUT_CLASS = '\\section{One}\nsome text\n'

describe('root_doc', function () {
  function snapshotOf(docs: Record<string, string>): Snapshot {
    const snapshot = new Snapshot()
    for (const [pathname, content] of Object.entries(docs)) {
      snapshot.addFile(pathname, File.fromString(content))
    }
    return snapshot
  }

  /**
   * A doc as the writer that stored it describes it to `chooseRootDoc`.
   */
  function candidate(
    pathname: string,
    content: string = WITH_CLASS
  ): import('../../lib/types.ts').RootDocCandidate {
    const described = rootDocCandidate(pathname, content)
    if (described === null) throw new Error(`not a candidate: ${pathname}`)
    return described
  }

  describe('rootDocCandidate', function () {
    it('describes a doc that declares a document class', function () {
      expect(rootDocCandidate('paper.tex', WITH_CLASS)).to.deep.equal({
        pathname: 'paper.tex',
        length: WITH_CLASS.length,
        declaresDocumentClass: true,
      })
      expect(rootDocCandidate('paper.Rtex', WITH_CLASS)?.declaresDocumentClass)
        .to.be.true
    })

    it('describes a doc that declares none', function () {
      expect(rootDocCandidate('chapter.tex', WITHOUT_CLASS)).to.deep.equal({
        pathname: 'chapter.tex',
        length: WITHOUT_CLASS.length,
        declaresDocumentClass: false,
      })
    })

    it('leaves out a name a root doc cannot have', function () {
      // The content says document class, but the compiler is never given the file.
      expect(rootDocCandidate('README.md', WITH_CLASS)).to.be.null
    })

    it('reads a declaration from the start of a line, indented or not', function () {
      expect(
        rootDocCandidate('paper.tex', '  \\documentclass{article}\n')
          ?.declaresDocumentClass
      ).to.be.true
      // Not a declaration this project has: commented out, or the argument of
      // something else. Web's rule, and what keeps the scan to a line's beginning.
      expect(
        rootDocCandidate('paper.tex', '% \\documentclass{article}\n')
          ?.declaresDocumentClass
      ).to.be.false
      expect(
        rootDocCandidate('paper.tex', '\\input{\\documentclass{article}}\n')
          ?.declaresDocumentClass
      ).to.be.false
    })

    it('reads only the start of a doc', function () {
      const buried = 'x\n'.repeat(20_000) + WITH_CLASS
      expect(rootDocCandidate('paper.tex', buried)?.declaresDocumentClass).to.be
        .false
    })
  })

  describe('chooseRootDoc', function () {
    it('records the only doc that declares a document class', function () {
      const snapshot = snapshotOf({
        'notes.tex': WITHOUT_CLASS,
        'paper.tex': WITH_CLASS,
      })

      const chosen = chooseRootDoc(snapshot, [
        candidate('notes.tex', WITHOUT_CLASS),
        candidate('paper.tex'),
      ])

      expect(chosen?.pathname).to.equal('paper.tex')
      expect(
        chosen?.operations.map(operation => operation.toRaw())
      ).to.deep.equal([{ pathname: 'paper.tex', metadata: { main: true } }])
    })

    it('prefers a doc beside the project to one below it', function () {
      // A main file that only includes the others sits at the top.
      const snapshot = snapshotOf({
        'chapters/one.tex': WITH_CLASS,
        'paper.tex': WITH_CLASS,
      })

      const chosen = chooseRootDoc(snapshot, [
        candidate('chapters/one.tex'),
        candidate('paper.tex'),
      ])

      expect(chosen?.pathname).to.equal('paper.tex')
    })

    it('prefers the doc named main among its siblings', function () {
      for (const extension of ['tex', 'Rnw']) {
        const snapshot = snapshotOf({
          'appendix.tex': WITH_CLASS,
          [`main.${extension}`]: WITH_CLASS,
        })

        const chosen = chooseRootDoc(snapshot, [
          candidate('appendix.tex'),
          candidate(`main.${extension}`),
        ])

        expect(chosen?.pathname).to.equal(`main.${extension}`)
      }
    })

    it('prefers the shorter of two docs equally well named', function () {
      const long = WITH_CLASS + 'x\n'.repeat(100)
      const snapshot = snapshotOf({ 'a.tex': long, 'b.tex': WITH_CLASS })

      const chosen = chooseRootDoc(snapshot, [
        candidate('a.tex', long),
        candidate('b.tex'),
      ])

      expect(chosen?.pathname).to.equal('b.tex')
    })

    it('answers the same way whichever order it is given them in', function () {
      const snapshot = snapshotOf({
        'a/deep.tex': WITH_CLASS,
        'b/deep.tex': WITH_CLASS,
      })
      const candidates = [candidate('a/deep.tex'), candidate('b/deep.tex')]

      expect(chooseRootDoc(snapshot, candidates)?.pathname).to.equal(
        chooseRootDoc(snapshot, [...candidates].reverse())?.pathname
      )
    })

    it('leaves a root doc history already records alone', function () {
      // A user's choice, which nothing here is in a position to improve on.
      const snapshot = snapshotOf({
        'chosen.tex': WITHOUT_CLASS,
        'paper.tex': WITH_CLASS,
      })
      snapshot.getFile('chosen.tex')?.setMetadata({ main: true })

      expect(chooseRootDoc(snapshot, [candidate('paper.tex')])).to.be.null
    })

    it('answers for a project with no doc that could be it', function () {
      const snapshot = snapshotOf({ 'notes.md': WITH_CLASS })

      expect(chooseRootDoc(snapshot, [])).to.be.null
    })

    it('leaves out a doc the project does not have', function () {
      // A doc whose write was skipped: recording it would leave the mark on a
      // pathname with no file behind it.
      const snapshot = snapshotOf({ 'main.tex': WITH_CLASS })

      const chosen = chooseRootDoc(snapshot, [
        candidate('dropped.tex'),
        candidate('main.tex'),
      ])

      expect(chosen?.pathname).to.equal('main.tex')
      expect(chooseRootDoc(snapshot, [candidate('dropped.tex')])).to.be.null
    })

    describe('where no doc declares a document class', function () {
      it('opens the project on the first doc beside it', function () {
        // The project has to open on something. Same order as the docs that do
        // declare one are put in, so main.tex is still what a user gets.
        const snapshot = snapshotOf({
          'appendix.tex': WITHOUT_CLASS,
          'main.tex': WITHOUT_CLASS,
        })

        const chosen = chooseRootDoc(snapshot, [
          candidate('appendix.tex', WITHOUT_CLASS),
          candidate('main.tex', WITHOUT_CLASS),
        ])

        expect(chosen?.pathname).to.equal('main.tex')
      })

      it('takes a doc that declares one over any of them', function () {
        const snapshot = snapshotOf({
          'a.tex': WITHOUT_CLASS,
          'chapters/paper.tex': WITH_CLASS,
        })

        const chosen = chooseRootDoc(snapshot, [
          candidate('a.tex', WITHOUT_CLASS),
          candidate('chapters/paper.tex'),
        ])

        expect(chosen?.pathname).to.equal('chapters/paper.tex')
      })

      it('opens the project on nothing where every doc is below it', function () {
        const snapshot = snapshotOf({ 'chapters/one.tex': WITHOUT_CLASS })

        expect(
          chooseRootDoc(snapshot, [
            candidate('chapters/one.tex', WITHOUT_CLASS),
          ])
        ).to.be.null
      })
    })
  })

  describe('chooseRootDocCandidate', function () {
    it('answers as chooseRootDoc does of the project it would write', function () {
      const docs = {
        'chapters/main.tex': WITH_CLASS,
        'notes.tex': WITHOUT_CLASS,
        'paper.tex': WITH_CLASS,
      }
      const candidates = Object.entries(docs).map(([pathname, content]) =>
        candidate(pathname, content)
      )

      expect(chooseRootDocCandidate(candidates)?.pathname).to.equal('paper.tex')
      expect(chooseRootDoc(snapshotOf(docs), candidates)?.pathname).to.equal(
        'paper.tex'
      )
    })

    it('answers for a project with no doc that could be it', function () {
      expect(chooseRootDocCandidate([])).to.be.null
      expect(
        chooseRootDocCandidate([candidate('chapters/one.tex', WITHOUT_CLASS)])
      ).to.be.null
    })
  })

  describe('setMainPathnameOperations', function () {
    it('moves the record off the file that held it', function () {
      const snapshot = snapshotOf({
        'old.tex': WITH_CLASS,
        'new.tex': WITH_CLASS,
      })
      snapshot.getFile('old.tex')?.setMetadata({ main: true })

      const operations = setMainPathnameOperations(snapshot, 'new.tex')

      expect(operations.map(operation => operation.toRaw())).to.deep.equal([
        { pathname: 'new.tex', metadata: { main: true } },
        { pathname: 'old.tex', metadata: {} },
      ])
    })

    it('has nothing to do for the file that already holds it', function () {
      const snapshot = snapshotOf({ 'main.tex': WITH_CLASS })
      snapshot.getFile('main.tex')?.setMetadata({ main: true })

      expect(setMainPathnameOperations(snapshot, 'main.tex')).to.deep.equal([])
    })

    it('keeps the other doc flags of both files', function () {
      // Metadata is replaced rather than merged, so a bibliography a file is also
      // the main one of has to be written out again with the change.
      const snapshot = snapshotOf({
        'old.tex': WITH_CLASS,
        'new.tex': WITH_CLASS,
      })
      snapshot
        .getFile('old.tex')
        ?.setMetadata({ main: true, mainBibliography: true })
      snapshot.getFile('new.tex')?.setMetadata({ mainBibliography: true })

      const operations = setMainPathnameOperations(snapshot, 'new.tex')

      expect(operations.map(operation => operation.toRaw())).to.deep.equal([
        {
          pathname: 'new.tex',
          metadata: { main: true, mainBibliography: true },
        },
        { pathname: 'old.tex', metadata: { mainBibliography: true } },
      ])
    })

    it('refuses a file carrying other metadata', function () {
      // Metadata shapes do not combine, so recording this would throw the rest away.
      const snapshot = snapshotOf({ 'linked.tex': WITH_CLASS })
      snapshot.getFile('linked.tex')?.setMetadata({
        provider: 'project_file',
        source_entity_path: '/main.tex',
        source_project_id: 'p',
      })

      expect(() => setMainPathnameOperations(snapshot, 'linked.tex')).to.throw(
        'only a doc can be the root doc'
      )
    })
  })
})
