import { expect } from 'chai'
import path from 'node:path'
import * as sass from 'sass'
import { getUserColorClassName } from '@/shared/utils/user-colors'
import { USER_COLOR_COUNT } from '@shared/user-colors.mts'
import { getUserColorValues } from '@shared/user-color-tokens.mts'

const STYLESHEETS_PATH = path.resolve(
  __dirname,
  '../../../../frontend/stylesheets'
)

// An ObjectId-shaped id: a timestamp, a per-process random value, and a
// counter. Users created close together share all but the last few chars.
function makeObjectId(counter: number) {
  const timestamp = (1760000000 + counter).toString(16).padStart(8, '0')
  return `${timestamp}a1b2c3d4e5${counter.toString(16).padStart(6, '0')}`
}

type Color = { background: string; text: string }

const SURFACES = ['light', 'dark'] as const
const EXPRESSIONS = ['pastel', 'saturated'] as const

// Compile the colours with the design tokens and theme mixin they use, and read
// back each colour class's expressions on each surface. A class's properties
// come from every top-level rule that names it, later rules winning.
function compileUserColors(): Map<string, Map<string, Color>> {
  const { css } = sass.compileString(
    "@import 'abstracts/variables'; @import 'abstracts/mixins'; @import 'foundations/colors'; @import 'components/user-colors';",
    { loadPaths: [STYLESHEETS_PATH], style: 'expanded' }
  )

  const properties = new Map<string, Map<string, string>>()
  for (const [, selectors, block] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    for (const selector of selectors.split(',')) {
      const className = /^\.(user-color-(?:\d+|neutral))$/.exec(
        selector.trim()
      )?.[1]
      if (!className) {
        continue
      }
      const classProperties = properties.get(className) ?? new Map()
      for (const [, name, value] of block.matchAll(
        /--user-color-([\w-]+): ([^;]+);/g
      )) {
        classProperties.set(name, value.trim())
      }
      properties.set(className, classProperties)
    }
  }

  const colors = new Map<string, Map<string, Color>>()
  for (const [className, classProperties] of properties) {
    const expressions = new Map<string, Color>()
    for (const surface of SURFACES) {
      for (const expression of EXPRESSIONS) {
        const background = classProperties.get(`${expression}-bg-${surface}`)
        const text = classProperties.get(`${expression}-text`)
        if (background && text) {
          expressions.set(`${expression} on ${surface}`, { background, text })
        }
      }
    }
    colors.set(className, expressions)
  }
  return colors
}

function hexToRgb(hex: string): number[] {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)
  if (!match) {
    throw new Error(`Expected a hex colour, got ${hex}`)
  }
  const digits =
    match[1].length === 3
      ? [...match[1]].map(digit => digit + digit).join('')
      : match[1]
  return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16))
}

// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
function relativeLuminance(hex: string) {
  const [r, g, b] = hexToRgb(hex).map(channel => {
    const value = channel / 255
    return value <= 0.04045
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
function contrastRatio(a: string, b: string) {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x
  )
  return (lighter + 0.05) / (darker + 0.05)
}

describe('user-colors', function () {
  const currentUserId = '5bf7dab7a18b0b7a1cf6738c'

  beforeEach(function () {
    window.metaAttributesCache.set('ol-user_id', currentUserId)
  })

  describe('the colour a user gets', function () {
    it('spreads users created close together over every colour', function () {
      const counts = new Map<string, number>()
      for (let i = 0; i < USER_COLOR_COUNT * 100; i++) {
        const className = getUserColorClassName(makeObjectId(i), {
          expression: 'pastel',
        })
        counts.set(className, (counts.get(className) ?? 0) + 1)
      }

      expect(counts.size).to.equal(USER_COLOR_COUNT)
      for (const count of counts.values()) {
        expect(count).to.be.within(50, 200)
      }
    })
  })

  describe('getUserColorClassName', function () {
    // The sum of the char codes modulo the number of colours:
    // 97 + 98 + 99 = 294, and 294 % 18 = 6
    const userId = 'abc'

    it('gives other users the pastel expression of their colour', function () {
      expect(getUserColorClassName(userId)).to.equal('user-color-6')
    })

    it('gives the saturated expression when asked for', function () {
      expect(
        getUserColorClassName(userId, { expression: 'saturated' })
      ).to.equal('user-color-6 user-color-saturated')
    })

    it('gives the current user the saturated expression by default', function () {
      expect(getUserColorClassName(currentUserId)).to.match(
        /^user-color-\d+ user-color-saturated$/
      )
    })

    it('gives the current user the pastel expression when asked for', function () {
      expect(
        getUserColorClassName(currentUserId, { expression: 'pastel' })
      ).to.match(/^user-color-\d+$/)
    })

    it('leaves the expression to the theme when asked for, for everyone', function () {
      expect(getUserColorClassName(userId, { expression: 'theme' })).to.equal(
        'user-color-6 user-color-follows-theme'
      )
      expect(
        getUserColorClassName(currentUserId, { expression: 'theme' })
      ).to.match(/^user-color-\d+ user-color-follows-theme$/)
    })

    it('gives anonymous users the neutral colour', function () {
      expect(getUserColorClassName()).to.equal('user-color-neutral')
      expect(getUserColorClassName('anonymous-user')).to.equal(
        'user-color-neutral'
      )
    })

    it('gives anonymous users the expression asked for', function () {
      expect(
        getUserColorClassName('anonymous-user', { expression: 'editor-theme' })
      ).to.equal('user-color-neutral user-color-follows-editor-theme')
    })
  })

  describe('the stylesheet', function () {
    let colors: Map<string, Map<string, Color>>

    before(function () {
      colors = compileUserColors()
    })

    it('defines both expressions on both surfaces of every colour, and of the neutral one', function () {
      const expected = ['user-color-neutral']
      for (let i = 0; i < USER_COLOR_COUNT; i++) {
        expected.push(`user-color-${i}`)
      }
      expect([...colors.keys()]).to.have.members(expected)
      for (const [className, expressions] of colors) {
        expect([...expressions.keys()], className).to.have.members([
          'pastel on light',
          'saturated on light',
          'pastel on dark',
          'saturated on dark',
        ])
      }
    })

    // Emails show a user's colour from shared/user-colors.json, without the
    // stylesheet
    it('gives every user the colours that getUserColorValues gives them', function () {
      const userIds: (string | undefined)[] = [undefined]
      for (let i = 0; i < USER_COLOR_COUNT * 10; i++) {
        userIds.push(makeObjectId(i))
      }

      for (const userId of userIds) {
        const className = getUserColorClassName(userId, {
          expression: 'pastel',
        })
        for (const surface of SURFACES) {
          for (const expression of EXPRESSIONS) {
            const compiled = colors
              .get(className)
              ?.get(`${expression} on ${surface}`)
            const values = getUserColorValues(userId, surface, expression)
            const context = `${className} ${expression} on ${surface}`
            expect(hexToRgb(compiled!.background), context).to.deep.equal(
              hexToRgb(values.background)
            )
            expect(hexToRgb(compiled!.text), context).to.deep.equal(
              hexToRgb(values.text)
            )
          }
        }
      }
    })

    it('meets WCAG AA contrast for normal text in every colour', function () {
      for (const [className, expressions] of colors) {
        for (const [expression, { background, text }] of expressions) {
          expect(
            contrastRatio(background, text),
            `${className} ${expression}: ${text} on ${background}`
          ).to.be.at.least(4.5)
        }
      }
    })
  })
})
