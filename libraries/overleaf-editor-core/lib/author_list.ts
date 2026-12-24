/** @module */

import _ from 'lodash'
import check from 'check-types'
import Author from './author.ts'

/**
 * Check that every member of the list is a number or every member is
 * an Author value, disregarding null or undefined values.
 *
 * @param authors author list
 */
function assertV1(authors: Array<number | Author | null>, msg: string) {
  const authors_ = authors.filter(function (a) {
    return a !== null && a !== undefined
  })

  if (authors_.length > 0) {
    const checker = check.integer(authors_[0])
      ? check.assert.integer
      : _.partial(check.assert.instance, _, Author)
    _.each(authors_, function (author) {
      checker(author, msg)
    })
  }
}

/**
 * Check that every member of the list is a v2 author ID, disregarding
 * null or undefined values.
 *
 * @param authors author list
 */
function assertV2(authors: Array<string | null>, msg: string) {
  _.each(authors, function (author) {
    // check-types' declarations leave null out of what maybe accepts
    check.assert.maybe.match(author as string, /^[0-9a-f]{24}$/, msg)
  })
}

export { assertV1, assertV2 }
