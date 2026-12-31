import { expect, describe, it } from 'vitest'
import { ChangeBodyBudget } from '../../lib/fit_change_body.ts'
import type { PathOperations } from '../../lib/build_path_operations.ts'
import File from '../../lib/file.ts'
import Operation from '../../lib/operation/index.ts'
import TextOperation from '../../lib/operation/text_operation.ts'

/** An entry editing `pathname` in place by inserting `length` characters. */
function edit(pathname: string, length: number): PathOperations {
  return {
    pathname,
    before: [],
    after: [
      Operation.editFile(
        pathname,
        new TextOperation().insert('x'.repeat(length))
      ),
    ],
  }
}

async function downgrade(entry: PathOperations) {
  return {
    before: [Operation.removeFile(entry.pathname)],
    after: [Operation.addFile(entry.pathname, File.fromHash('a'.repeat(40)))],
  }
}

/** The pathnames whose edit was replaced by hash. */
function replaced(entries: PathOperations[]) {
  return entries
    .filter(entry => entry.before.length > 0)
    .map(entry => entry.pathname)
}

async function takeAll(
  entries: PathOperations[],
  budget: ChangeBodyBudget
): Promise<void> {
  for (const entry of entries) {
    await budget.take(entry)
  }
}

describe('ChangeBodyBudget', function () {
  it('replaces the heaviest edit it holds first', async function () {
    const taken = [edit('d.tex', 500), edit('e.tex', 2000), edit('f.tex', 300)]
    const budget = new ChangeBodyBudget([], { maxBytes: 1500, downgrade })
    await takeAll(taken, budget)

    expect(budget.fits()).to.be.true
    expect(replaced(taken)).to.deep.equal(['e.tex'])
  })

  it('replaces an edit of a lower rank before a heavier one', async function () {
    const rank = (entry: PathOperations) => (entry.pathname === 'a.tex' ? 0 : 1)
    const taken = [edit('b.tex', 1000), edit('a.tex', 600)]
    const budget = new ChangeBodyBudget([], { maxBytes: 1500, downgrade, rank })
    await takeAll(taken, budget)

    expect(budget.fits()).to.be.true
    expect(replaced(taken)).to.deep.equal(['a.tex'])
  })

  it('reports a change that will not fit even by hash', async function () {
    const fixed = [
      Operation.editFile(
        'big.tex',
        new TextOperation().insert('x'.repeat(2000))
      ),
    ]
    const taken = [edit('a.tex', 100)]
    const budget = new ChangeBodyBudget(fixed, { maxBytes: 1000, downgrade })
    await takeAll(taken, budget)

    expect(budget.fits()).to.be.false
    expect(replaced(taken)).to.deep.equal(['a.tex'])
  })
})
