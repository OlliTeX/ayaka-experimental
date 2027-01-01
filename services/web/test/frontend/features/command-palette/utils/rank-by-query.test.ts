import { expect } from 'chai'
import { rankByQuery } from '@/features/command-palette/utils/rank-by-query'

describe('rankByQuery', function () {
  it('ranks items by the selected keys and returns item/score pairs', function () {
    const items = [
      { name: 'main.tex', path: 'main.tex' },
      { name: 'other.tex', path: 'other.tex' },
      { name: 'chapter.tex', path: 'chapters/chapter.tex' },
    ]

    const result = rankByQuery(items, 'tex', [item => item.name, item => item.path])

    expect(result).to.have.length(3)
    expect(result.map(ranked => ranked.item.name)).to.include('main.tex')
    for (let index = 0; index < result.length; index++) {
      expect(result[index].item).to.be.an('object')
      expect(result[index].score).to.be.a('number')
      if (index > 0) {
        expect(result[index - 1].score).to.be.at.least(result[index].score)
      }
    }

    const mainResult = rankByQuery(items, 'main', [item => item.name])
    expect(mainResult).to.have.length(1)
    expect(mainResult[0].item.name).to.equal('main.tex')
  })

  it('uses alternate keys for path-based searches', function () {
    const items = [
      { name: 'same.tex', path: 'chapters/one.tex' },
      { name: 'same.tex', path: 'chapters/two.tex' },
    ]

    const result = rankByQuery(items, 'two', [item => item.path])

    expect(result[0].item.path).to.equal('chapters/two.tex')
  })
})
