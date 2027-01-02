import { expect } from 'chai'
import { htmlMarkupToLatex } from '@/features/bibtex/html-markup-to-latex'

describe('htmlMarkupToLatex', function () {
  it('converts each Crossref face markup tag', function () {
    expect(htmlMarkupToLatex('<b>x</b>')).to.equal('\\textbf{x}')
    expect(htmlMarkupToLatex('<i>x</i>')).to.equal('\\emph{x}')
    expect(htmlMarkupToLatex('<u>x</u>')).to.equal('\\underline{x}')
    expect(htmlMarkupToLatex('<sup>x</sup>')).to.equal('\\textsuperscript{x}')
    expect(htmlMarkupToLatex('<sub>x</sub>')).to.equal('\\textsubscript{x}')
    expect(htmlMarkupToLatex('<scp>x</scp>')).to.equal('\\textsc{x}')
    expect(htmlMarkupToLatex('<tt>x</tt>')).to.equal('\\texttt{x}')
  })

  it('drops <ovl> but keeps its content', function () {
    expect(htmlMarkupToLatex('a <ovl>x</ovl> b')).to.equal('a x b')
  })

  it('converts nested markup', function () {
    expect(htmlMarkupToLatex('<b><i>x</i> y</b>')).to.equal(
      '\\textbf{\\emph{x} y}'
    )
    expect(htmlMarkupToLatex('<i>H<sub>2</sub>O</i>')).to.equal(
      '\\emph{H\\textsubscript{2}O}'
    )
  })

  it('converts the same tag nested in itself', function () {
    expect(htmlMarkupToLatex('<sup>2<sup>3</sup></sup>')).to.equal(
      '\\textsuperscript{2\\textsuperscript{3}}'
    )
    expect(htmlMarkupToLatex('<i>a<i>b</i>c<i>d</i></i>')).to.equal(
      '\\emph{a\\emph{b}c\\emph{d}}'
    )
    expect(htmlMarkupToLatex('<sub>a<sub>b<sub>c</sub></sub></sub>')).to.equal(
      '\\textsubscript{a\\textsubscript{b\\textsubscript{c}}}'
    )
  })

  it('converts several sibling elements', function () {
    expect(htmlMarkupToLatex('<i>x</i><sub>0</sub> to <sup>n</sup>')).to.equal(
      '\\emph{x}\\textsubscript{0} to \\textsuperscript{n}'
    )
  })

  it('spans newlines', function () {
    expect(htmlMarkupToLatex('<i>a\nb</i>')).to.equal('\\emph{a\nb}')
  })

  it('leaves unclosed and mismatched tags as literal text', function () {
    expect(htmlMarkupToLatex('Unclosed <i>tag')).to.equal('Unclosed <i>tag')
    expect(htmlMarkupToLatex('<sub>a</sup>')).to.equal('<sub>a</sup>')
    expect(htmlMarkupToLatex('<i>a<i>b</i>')).to.equal('<i>a\\emph{b}')
    expect(htmlMarkupToLatex('<i>a</i>b</i>')).to.equal('\\emph{a}b</i>')
  })

  it('leaves other HTML alone', function () {
    expect(htmlMarkupToLatex('<em>x</em> <br/>')).to.equal('<em>x</em> <br/>')
  })

  it('returns plain text unchanged', function () {
    expect(htmlMarkupToLatex('A plain title')).to.equal('A plain title')
  })
})
