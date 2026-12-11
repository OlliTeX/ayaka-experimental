import { describe, expect, it } from 'vitest'
import { latexToAnnotations } from '../../../frontend/js/utils/latex-to-annotations.ts'

// Phase-4/6 coverage for the languagetool module: the LaTeX → LanguageTool
// annotation converter. Its documented invariant (annotations.map(a =>
// a.text ?? a.markup).join('') === source) is what keeps LanguageTool's
// character offsets aligned with the CodeMirror document — every test below
// pins that invariant, plus targeted shape checks for each construct.

const joined = anns => anns.map(a => a.text ?? a.markup ?? '').join('')

describe('latexToAnnotations', () => {
  it('returns no annotations for an empty source', () => {
    expect(latexToAnnotations('')).toEqual([])
  })

  it('emits plain text as a single text annotation', () => {
    expect(latexToAnnotations('hello world')).toEqual([{ text: 'hello world' }])
  })

  it('treats a % comment as markup up to the newline', () => {
    const anns = latexToAnnotations('text % comment\nmore')
    expect(joined(anns)).toBe('text % comment\nmore')
    expect(anns.some(a => a.markup === '% comment')).toBe(true)
    expect(anns.some(a => a.text === 'text ')).toBe(true)
  })

  it('treats display math as markup', () => {
    const anns = latexToAnnotations('before $$x^2$$ after')
    expect(joined(anns)).toBe('before $$x^2$$ after')
    expect(anns.some(a => a.markup === '$$x^2$$')).toBe(true)
  })

  it('treats inline math as markup', () => {
    const anns = latexToAnnotations('a $b_c$ d')
    expect(joined(anns)).toBe('a $b_c$ d')
    expect(anns.some(a => a.markup === '$b_c$')).toBe(true)
  })

  it('treats a math environment as markup', () => {
    const source = 'intro\\begin{equation}E=mc^2\\end{equation}outro'
    const anns = latexToAnnotations(source)
    expect(joined(anns)).toBe(source)
    expect(anns.some(a => a.markup && a.markup.includes('equation'))).toBe(true)
  })

  it('keeps the round-trip invariant on a complex mixed document', () => {
    const source = [
      '% leading comment',
      '\\section{Title}',
      'Some prose with \\textbf{bold} and a cite\\cite{ref2024}.',
      '$inline$ and $$display$$ math,',
      'plus \\begin{align*} a &= b \\end{align*} block.',
      'trailing % comment at EOF',
    ].join('\n')
    const anns = latexToAnnotations(source)
    expect(joined(anns)).toBe(source)
    // markup and text annotations interleave, never overlap
    expect(anns.length).toBeGreaterThan(3)
  })

  it('keeps the invariant for unterminated constructs', () => {
    for (const source of ['text $unclosed math', 'text % comment to EOF', '$$', '\\']) {
      expect(joined(latexToAnnotations(source))).toBe(source)
    }
  })

  it('never emits an empty annotation', () => {
    const anns = latexToAnnotations('a%%b\n$$x$$\\command{}')
    for (const a of anns) {
      expect(a.text ?? a.markup ?? '').not.toBe('')
    }
  })
})
