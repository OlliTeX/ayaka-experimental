import check from 'check-types'

const { assert } = check

export type RawAuthor = { id: number; email: string; name: string }

/**
 * An author of a {@link Change}. We want to store user IDs, and then fill in
 * the other properties (which the user can change over time) when changes are
 * loaded.
 *
 * At present, we're assuming that all authors have a user ID; we may need to
 * generalise this to cover users for whom we only have a name and email, e.g.
 * from git. For now, though, this seems to do what we need.
 */
class Author {
  id: number
  email: string
  name: string

  constructor(id: number, email: string, name: string) {
    assert.number(id, 'bad id')
    assert.string(email, 'bad email')
    assert.string(name, 'bad name')

    this.id = id
    this.email = email
    this.name = name
  }

  /**
   * Create an Author from its raw form.
   */
  static fromRaw(raw?: RawAuthor | null): Author | null {
    if (!raw) return null
    return new Author(raw.id, raw.email, raw.name)
  }

  /**
   * Convert the Author to raw form for storage or transmission.
   */
  toRaw(): RawAuthor {
    return { id: this.id, email: this.email, name: this.name }
  }

  getId(): number {
    return this.id
  }

  getEmail(): string {
    return this.email
  }

  getName(): string {
    return this.name
  }
}

export default Author
