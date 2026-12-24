import {
  BibtexFieldValue,
  FlatBibtexFieldValue,
} from './bibtex-field-value.mts'
import { getEntryType } from './entry-types.mts'
import { BibtexNameList } from './bibtex-name.mts'

type Fields<V extends BibtexFieldValue> = ReadonlyMap<string, V>

export type BibtexEntryOptions<V extends BibtexFieldValue> = {
  type?: string
  key?: string
  fields?: Fields<V>
  id?: string
  occurrenceIndex?: number
}

/**
 * Immutable BibTeX entry content. Position information lives separately on
 * `PositionedBibtexEntry` so `BibtexEntry` references can stay stable across
 * pure position shifts (e.g. when typing above an entry).
 */
export class BibtexEntry<V extends BibtexFieldValue = BibtexFieldValue> {
  /**
   * Entry type
   */
  readonly type: string

  /**
   * Citation key
   */
  readonly key: string

  /**
   * Fields. `V` is the value representation: BibtexFieldValue as read from a
   * bib file, or FlatBibtexFieldValue once flattenValues() has applied
   * everything the file said about them. Anything reading a value for display
   * works with either, so only code that stores values has to care which.
   */
  readonly fields: Fields<V>

  private readonly _id: string

  /**
   * Position of this entry among entries that share its citation key, in
   * document order (0-based). In-project entries can share a citation key, so
   * this disambiguates them. It is positional metadata (not content), assigned
   * by `useBibtexEntries` once the full, ordered entry list is known.
   */
  occurrenceIndex: number

  /**
   * Stable identifier.
   * - Library entries: the database record ID.
   * - In-project entries: `${key}#${occurrenceIndex}`, so duplicate keys still
   *   get distinct ids and can be located unambiguously in the document.
   */
  get id(): string {
    if (this._id) return this._id
    return `${this.key}#${this.occurrenceIndex}`
  }

  constructor({
    type = 'article',
    key = '',
    fields = new Map(),
    id = '',
    occurrenceIndex = 0,
  }: BibtexEntryOptions<V> = {}) {
    this.type = type
    this.key = key
    this.fields = fields
    this._id = id
    this.occurrenceIndex = occurrenceIndex
  }

  setType(type: string) {
    return new BibtexEntry<V>({ ...this, type, id: this._id })
  }

  setKey(key: string) {
    return new BibtexEntry<V>({ ...this, key, id: this._id })
  }

  /**
   * A field's value, or an empty one when the entry does not have that field.
   * Typed as the base representation rather than `V`: there is nothing for the
   * empty case to be flat about, and every caller reads it as a string.
   */
  getField(field: string): BibtexFieldValue {
    return this.fields.get(field) ?? new BibtexFieldValue()
  }

  getFields() {
    return this.fields.keys()
  }

  getFieldsArray(): Array<{ key: string; value: V }> {
    return Array.from(this.fields, ([key, value]) => ({ key, value }))
  }

  /** Returns all authors (and editors, as fallback) as a parsed BibtexNameList. */
  getAuthors(): BibtexNameList {
    const authorStr =
      this.getField('author').toDisplayString() ||
      this.getField('editor').toDisplayString()
    return new BibtexNameList(authorStr)
  }

  getTitle(): string {
    return (
      this.getField('title').toDisplayString() ||
      this.getField('subtitle').toDisplayString()
    )
  }

  getYear(): string {
    const year = this.getField('year').toDisplayString()
    if (year) return year
    const dateStr = this.getField('date').toDisplayString()
    const match = dateStr.match(/^\d{4}/)
    return match ? match[0] : ''
  }

  hasField(field: string) {
    return this.fields.has(field)
  }

  hasFields() {
    return this.fields.size > 0
  }

  setField(field: string, value: V) {
    const fields = new Map(this.fields)
    fields.set(field, value)
    return new BibtexEntry<V>({ ...this, fields, id: this._id })
  }

  /**
   * This entry with every field value flattened to a single string: named
   * string references replaced by what `namedStrings` defines them as,
   * concatenation collapsed, numbers taken as their digits. See
   * BibtexFieldValue.flattenToString().
   */
  flattenValues(
    namedStrings: ReadonlyMap<string, string>
  ): BibtexEntry<FlatBibtexFieldValue> {
    const fields = new Map(
      Array.from(
        this.fields,
        ([field, value]): [string, FlatBibtexFieldValue] => [
          field,
          new FlatBibtexFieldValue(value.flattenToString(namedStrings)),
        ]
      )
    )
    return new BibtexEntry<FlatBibtexFieldValue>({
      ...this,
      fields,
      id: this._id,
    })
  }

  deleteField(field: string) {
    const fields = new Map(this.fields)
    fields.delete(field)
    return new BibtexEntry<V>({ ...this, fields, id: this._id })
  }

  toString(): string {
    let bibEntry = `@${this.type}{${this.key},\n`
    for (const [field, value] of this.fields) {
      bibEntry += `  ${field} = ${value.toString()},\n`
    }
    bibEntry += '}'
    return bibEntry
  }

  getWarnings(): BibtexEntryWarning[] {
    const warnings: BibtexEntryWarning[] = []

    const missingFieldGroups = this.getMissingFieldGroups()
    if (missingFieldGroups.length > 0) {
      warnings.push(new MissingFieldsWarning(missingFieldGroups))
    }
    return warnings
  }

  getMissingFieldGroups(): string[][] {
    const entryType = getEntryType(this.type)
    const requiredFields = entryType.requiredFields
    const missingFields: string[][] = []
    for (const requiredField of requiredFields) {
      const group = Array.isArray(requiredField)
        ? requiredField
        : [requiredField]
      if (!group.some(field => this.hasField(field))) {
        missingFields.push(group)
      }
    }
    return missingFields
  }
}

export class MissingFieldsWarning {
  fieldGroups: string[][]

  constructor(fieldGroups: string[][]) {
    this.fieldGroups = fieldGroups
  }
}

export type BibtexEntryWarning = MissingFieldsWarning
