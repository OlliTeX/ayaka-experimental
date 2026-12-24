import { useEffect, useId, useMemo, useState, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { matchSorter } from 'match-sorter'
import { useCombobox, UseMultipleSelectionReturnValue } from 'downshift'
import classnames from 'classnames'
import { Tooltip } from 'react-bootstrap'

import MaterialIcon from '@/shared/components/material-icon'
import { OLDropdownItem } from '@/shared/components/ol/ol-dropdown-menu'
import { Contact } from '../utils/types'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormFeedback from '@/shared/components/ol/ol-form-feedback'
import OLFormText from '@/shared/components/ol/ol-form-text'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import OLTag from '@/shared/components/ol/ol-tag'
import OLOverlay from '@/shared/components/ol/ol-overlay'
import { DEFAULT_DELAY_SHOW } from '@/shared/components/ol/ol-tooltip'
import { deleteJSON, postJSON } from '@/infrastructure/fetch-json'
import AddCollaboratorsSelect from '@/features/share-project-modal/components/add-collaborators-select'
import { isValidEmail } from '@/shared/utils/email'
import { useShareProjectContext } from '@/features/share-project-modal/components/share-project-modal'
import {
  hasConflictingEmailInvitePolicy,
  isEmailInviteRestricted,
} from '@/features/share-project-modal/utils/sharing-policy'
import Notification from '@/shared/components/notification'
import { useProjectContext } from '@/shared/context/project-context'
import { checkInvitee } from '@/features/share-project-modal/utils/api'
import { debugConsole } from '@/utils/debugging'

export type ContactItem = {
  email: string
  display: string
  type: string
}

// Unicode characters in these Unicode groups:
//  "General Punctuation — Spaces"
//  "General Punctuation — Format character" (including zero-width spaces)
const matchAllSpaces =
  /[\u061C\u2000-\u200F\u202A-\u202E\u2060\u2066-\u2069\u2028\u2029\u202F]/g

const INPUT_ERRORS = {
  ALREADY_MEMBER: 'ALREADY_MEMBER',
  INVALID_FORMAT: 'INVALID_FORMAT',
  NOT_IN_GROUP: 'NOT_IN_GROUP',
} as const

// downshift's documented escape hatch: skips its own handler for this event
function preventDownshiftDefault(event: React.SyntheticEvent) {
  ;(
    event.nativeEvent as Event & { preventDownshiftDefault?: boolean }
  ).preventDownshiftDefault = true
}

type Cell = 'contact' | 'remove' | 'undo'

const getCellId = (rowId: string, cell: Cell) => `${rowId}-${cell}`

const getContactName = (contact: Contact) => contact.name || contact.email

const toggleInSet = (ids: Set<string>, id: string, included: boolean) => {
  const next = new Set(ids)
  if (included) next.add(id)
  else next.delete(id)
  return next
}

type InputError = {
  key: `${InputError['email']}:${(typeof INPUT_ERRORS)[keyof typeof INPUT_ERRORS]}`
  email: string
  message: string
}

const withInputError = (
  inputErrors: InputError[],
  email: string,
  errorType: (typeof INPUT_ERRORS)[keyof typeof INPUT_ERRORS],
  message: InputError['message']
) => {
  const key = `${email}:${errorType}` as const
  if (inputErrors.some(e => e.key === key)) {
    return inputErrors
  }
  return [
    ...inputErrors.filter(e => !(e.email === email && e.key === key)),
    { key, email, message },
  ]
}

export default function SelectCollaborators({
  options,
  multipleSelectionProps,
  currentMemberEmails,
  readOnly,
  size,
}: {
  options: Contact[]
  multipleSelectionProps: UseMultipleSelectionReturnValue<ContactItem>
  currentMemberEmails: string[]
  readOnly?: boolean
  size?: 'lg'
}) {
  const { t } = useTranslation()
  const { setSuccessActionMessage } = useShareProjectContext()
  const emailInviteRestricted = isEmailInviteRestricted()
  const emailInviteConflict = hasConflictingEmailInvitePolicy()
  const {
    getSelectedItemProps,
    getDropdownProps,
    addSelectedItem,
    removeSelectedItem,
    selectedItems,
  } = multipleSelectionProps

  const [inputValue, setInputValue] = useState('')
  const [inviteSent, setInviteSent] = useState(false)
  const [inputErrors, setInputErrors] = useState<InputError[]>([])
  // grid combobox: real focus stays on the input while the highlighted row's
  // action cell (remove or undo) takes virtual focus via ArrowRight or hover
  const [actionCellContactId, setActionCellContactId] = useState<string | null>(
    null
  )
  // removed contacts stay listed, with an undo, until the modal closes
  const [removedContactIds, setRemovedContactIds] = useState(new Set<string>())
  // failures persist until the contact's next request succeeds
  const [failedContactIds, setFailedContactIds] = useState(new Set<string>())
  // the focus ring on the highlighted cell shows after keyboard use only, not on hover
  const [keyboardNav, setKeyboardNav] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const contactRequests = useRef<Promise<unknown>>(Promise.resolve())
  // per contact: last state confirmed by the server, and requests in flight
  const contactSyncs = useRef(
    new Map<string, { removed: boolean; pending: number }>()
  )
  const { projectId } = useProjectContext()
  // keyed by lowercased email; a failed check is dropped so it can be retried
  const inviteeChecks = useRef(new Map<string, Promise<boolean>>())
  const rowIdPrefix = useId()
  const getRowId = (index: number) => `${rowIdPrefix}-${index}`

  const selectedEmails = useMemo(
    () => selectedItems.map(item => item.email),
    [selectedItems]
  )

  const unselectedOptions = useMemo(
    () => options.filter(option => !selectedEmails.includes(option.email)),
    [options, selectedEmails]
  )

  const filteredOptions = useMemo(() => {
    if (inputValue === '') {
      return unselectedOptions
    }

    return matchSorter(unselectedOptions, inputValue, {
      keys: ['name', 'email'],
      threshold: matchSorter.rankings.CONTAINS,
      baseSort: (a, b) => {
        // Prefer server-side sorting for ties in the match ranking.
        return a.index - b.index > 0 ? 1 : -1
      },
    })
  }, [unselectedOptions, inputValue])

  const inputRef = useRef<HTMLInputElement>(null)

  const focusInput = useCallback(() => {
    if (inputRef.current) {
      window.setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus()
        }
      }, 10)
    }
  }, [inputRef])

  const isValidInput = useMemo(() => {
    if (inputValue.includes('@')) {
      for (const selectedItem of selectedItems) {
        if (selectedItem.email === inputValue) {
          return false
        }
      }
    }

    return true
  }, [inputValue, selectedItems])

  const {
    isOpen,
    getLabelProps,
    getMenuProps,
    getInputProps,
    highlightedIndex,
    getItemProps,
    reset,
  } = useCombobox({
    inputValue,
    // Pinning `selectedItem` to null means every selection is treated as a change
    // by downshift, so re-selecting the same option reliably fires `onStateChange`.
    selectedItem: null,
    defaultHighlightedIndex: 0,
    items: filteredOptions,
    getItemId: getRowId,
    itemToString: item => (item && item.name) || '',
    onStateChange: ({ type, selectedItem }) => {
      switch (type) {
        // add a selected item on Enter (keypress), click or blur
        case useCombobox.stateChangeTypes.InputKeyDownEnter:
        case useCombobox.stateChangeTypes.ItemClick:
        case useCombobox.stateChangeTypes.InputBlur:
          if (selectedItem && !removedContactIds.has(selectedItem.id)) {
            setInputValue('')
            addSelectedItem(selectedItem)
          }
          break
      }
    },
  })

  const addNewItem = useCallback(
    (_email: string, focus = true) => {
      const email = _email.replace(matchAllSpaces, '')

      if (
        isValidInput &&
        email.includes('@') &&
        !selectedEmails.includes(email)
      ) {
        addSelectedItem({
          email,
          display: email,
          type: 'user',
        })
        setInputValue('')
        reset()

        // Validate email format
        if (!isValidEmail(email)) {
          setInputErrors(prev =>
            withInputError(
              prev,
              email,
              INPUT_ERRORS.INVALID_FORMAT,
              t('email_must_be_a_valid_format')
            )
          )
        }

        // Validate against existing members
        if (currentMemberEmails.includes(email.toLowerCase())) {
          setInputErrors(prev =>
            withInputError(
              prev,
              email,
              INPUT_ERRORS.ALREADY_MEMBER,
              t('only_add_people_who_dont_yet_have_access')
            )
          )
        }

        if (focus) {
          focusInput()
        }
        return true
      }
    },
    [
      addSelectedItem,
      selectedEmails,
      isValidInput,
      focusInput,
      reset,
      currentMemberEmails,
      t,
    ]
  )

  const highlightedContact = isOpen
    ? filteredOptions[highlightedIndex]
    : undefined
  const isActionCellActive =
    Boolean(highlightedContact?.id) &&
    actionCellContactId === highlightedContact?.id
  const isHighlightedContactRemoved =
    highlightedContact && removedContactIds.has(highlightedContact.id)

  let activeCellId = ''
  if (highlightedContact) {
    let activeCell: Cell = 'contact'
    if (isActionCellActive) {
      activeCell = isHighlightedContactRemoved ? 'undo' : 'remove'
    }
    activeCellId = getCellId(getRowId(highlightedIndex), activeCell)
  }

  // optimistic: the request runs in the background and the row reverts on failure
  const toggleContactRemoved = useCallback(
    (contact: Contact) => {
      const remove = !removedContactIds.has(contact.id)
      const setRemoved = (removed: boolean) =>
        setRemovedContactIds(ids => toggleInSet(ids, contact.id, removed))
      const setFailed = (failed: boolean) =>
        setFailedContactIds(ids => toggleInSet(ids, contact.id, failed))
      setRemoved(remove)
      setAnnouncement(
        remove
          ? t('x_removed_from_your_contacts', { name: getContactName(contact) })
          : ''
      )
      const contactSync = contactSyncs.current.get(contact.id) ?? {
        removed: false,
        pending: 0,
      }
      contactSyncs.current.set(contact.id, contactSync)
      contactSync.pending++
      const path = `/user/contacts/${contact.id}`
      // chained so that a quick undo can't overtake its removal
      contactRequests.current = contactRequests.current
        .then(() => (remove ? deleteJSON(path) : postJSON(`${path}/restore`)))
        .then(
          () => {
            contactSync.removed = remove
          },
          () => {}
        )
        .then(() => {
          // only the latest action is shown, so revert it if the server disagrees
          if (--contactSync.pending > 0) return
          const failed = contactSync.removed !== remove
          setFailed(failed)
          if (failed) {
            setRemoved(contactSync.removed)
            setAnnouncement(t('something_went_wrong_server'))
          }
        })
    },
    [removedContactIds, t]
  )

  // moving to another suggestion (or off the menu) resets the action cell
  const highlightedContactId = highlightedContact?.id
  useEffect(() => {
    const keepIfHighlighted = (id: string | null) =>
      id === highlightedContactId ? id : null
    setActionCellContactId(keepIfHighlighted)
  }, [highlightedContactId])

  // close and reset the menu when there are no matching items
  useEffect(() => {
    if (isOpen && filteredOptions.length === 0) {
      reset()
    }
  }, [reset, isOpen, filteredOptions.length])

  useEffect(() => {
    setInputErrors(prev => prev.filter(e => selectedEmails.includes(e.email)))
  }, [selectedEmails])

  // errors are kept per email to flag each chip, but the messages are generic
  const inputErrorMessages = [...new Set(inputErrors.map(e => e.message))]

  const selectedEmailsRef = useRef(selectedEmails)
  useEffect(() => {
    selectedEmailsRef.current = selectedEmails
  }, [selectedEmails])

  const checkInvitees = emailInviteRestricted && !emailInviteConflict

  const getInviteeCheck = useCallback(
    (email: string) => {
      const normalisedEmail = email.toLowerCase()
      if (
        !checkInvitees ||
        !isValidEmail(email) ||
        currentMemberEmails.includes(normalisedEmail)
      ) {
        return Promise.resolve(true)
      }
      let check = inviteeChecks.current.get(normalisedEmail)
      if (!check) {
        check = checkInvitee(projectId, email)
          .then(({ allowed }) => allowed)
          .catch(error => {
            debugConsole.error(error)
            inviteeChecks.current.delete(normalisedEmail)
            // the invite request enforces the policy too
            return true
          })
        inviteeChecks.current.set(normalisedEmail, check)
      }
      return check
    },
    [checkInvitees, currentMemberEmails, projectId]
  )

  const waitForInviteeChecks = useCallback(
    async (emails: string[]) =>
      (await Promise.all(emails.map(getInviteeCheck))).every(Boolean),
    [getInviteeCheck]
  )

  // Flags invitees the group sharing policy refuses before any invite is sent
  useEffect(() => {
    for (const email of selectedEmails) {
      getInviteeCheck(email).then(allowed => {
        if (!allowed && selectedEmailsRef.current.includes(email)) {
          setInputErrors(prev =>
            withInputError(
              prev,
              email,
              INPUT_ERRORS.NOT_IN_GROUP,
              t('invitee_not_in_group')
            )
          )
        }
      })
    }
  }, [selectedEmails, getInviteeCheck, t])

  useEffect(() => {
    setInviteSent(false)
  }, [selectedItems])

  return (
    <div className="tags-input">
      {/* eslint-disable-next-line jsx-a11y/label-has-for */}
      <OLFormLabel {...getLabelProps()}>
        {t('enter_emails_separated_by_commas')}
      </OLFormLabel>

      <OLRow className="align-items-start g-2">
        <OLCol>
          <div className="host">
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events,jsx-a11y/no-static-element-interactions */}
            <div
              className={classnames('tags form-control', {
                'form-control-lg': size === 'lg',
                'is-invalid': !isValidInput || inputErrors.length > 0,
              })}
              onClick={focusInput}
            >
              {selectedItems.map((selectedItem, index) => (
                <SelectedItem
                  key={`selected-item-${index}`}
                  removeSelectedItem={removeSelectedItem}
                  selectedItem={selectedItem}
                  focusInput={focusInput}
                  index={index}
                  getSelectedItemProps={getSelectedItemProps}
                  hasIssue={inputErrors.some(
                    ({ email }) => email === selectedItem.email
                  )}
                />
              ))}

              <input
                data-testid="collaborator-email-input"
                aria-describedby={
                  emailInviteRestricted
                    ? 'add-collaborator-policy-text'
                    : undefined
                }
                disabled={emailInviteConflict}
                {...getInputProps(
                  getDropdownProps({
                    className: 'input',
                    // not type="email", which hides the caret position from ArrowRight
                    type: 'text',
                    inputMode: 'email',
                    autoCapitalize: 'off',
                    spellCheck: false,
                    'aria-haspopup': 'grid',
                    'aria-activedescendant': activeCellId,
                    size: inputValue.length ? inputValue.length + 5 : 5,
                    ref: inputRef,
                    // preventKeyAction: showDropdown,
                    onBlur: () => {
                      addNewItem(inputValue, false)
                    },
                    onChange: e => {
                      setInputValue((e.target as HTMLInputElement).value)
                      setInviteSent(false)
                      // typing returns to the contact, so Enter selects it
                      setActionCellContactId(null)
                    },
                    onClick: () => focusInput,
                    onKeyDown: event => {
                      setKeyboardNav(true)
                      switch (event.key) {
                        case 'Enter':
                          // Enter: always prevent form submission
                          event.preventDefault()
                          event.stopPropagation()
                          if (isActionCellActive && highlightedContact) {
                            preventDownshiftDefault(event)
                            toggleContactRemoved(highlightedContact)
                          } else if (isHighlightedContactRemoved) {
                            preventDownshiftDefault(event)
                          }
                          break

                        case 'ArrowRight': {
                          const input = event.target as HTMLInputElement
                          const caretAtEnd =
                            input.selectionStart === input.value.length
                          if (
                            highlightedContact?.id &&
                            !isActionCellActive &&
                            caretAtEnd
                          ) {
                            event.preventDefault()
                            preventDownshiftDefault(event)
                            setActionCellContactId(highlightedContact.id)
                          }
                          break
                        }

                        case 'ArrowLeft':
                          if (isActionCellActive) {
                            event.preventDefault()
                            preventDownshiftDefault(event)
                            setActionCellContactId(null)
                          }
                          break

                        case 'Tab':
                          // Tab: if the dropdown isn't open, try to create a new item using inputValue and prevent blur if successful
                          if (!isOpen && addNewItem(inputValue)) {
                            event.preventDefault()
                            event.stopPropagation()
                          }
                          break

                        case ',':
                        case ' ':
                          event.preventDefault()
                          addNewItem(inputValue)
                          break
                      }
                    },
                    onPaste: event => {
                      const data =
                        // modern browsers
                        event.clipboardData?.getData('text/plain') ??
                        // @ts-ignore IE11
                        window.clipboardData?.getData('text')

                      if (data) {
                        const emails = data
                          .split(/[\r\n,; ]+/)
                          .filter(item => item.includes('@'))
                          .map(email => email.replace(matchAllSpaces, ''))

                        if (emails.length) {
                          // pasted comma-separated email addresses
                          event.preventDefault()

                          // dedupe emails in pasted content and previously-entered items
                          const uniqueEmails = [...new Set(emails)].filter(
                            email => !selectedEmails.includes(email)
                          )

                          for (const email of uniqueEmails) {
                            addNewItem(email)
                          }
                        }
                      }
                    },
                  })
                )}
              />
            </div>

            <div>
              <div
                {...getMenuProps({
                  role: 'grid',
                  onMouseMove: () => setKeyboardNav(false),
                })}
                className={classnames('dropdown-menu select-dropdown-menu', {
                  show: isOpen && filteredOptions.length > 0,
                  'select-dropdown-menu-keyboard': keyboardNav,
                })}
              >
                {isOpen &&
                  filteredOptions.map((item, index) => (
                    <Option
                      key={item.email}
                      index={index}
                      item={item}
                      selected={index === highlightedIndex}
                      getItemProps={getItemProps}
                      actionCellActive={
                        index === highlightedIndex && isActionCellActive
                      }
                      removed={removedContactIds.has(item.id)}
                      failed={failedContactIds.has(item.id)}
                      onActionCellHover={hovered =>
                        setActionCellContactId(hovered ? item.id : null)
                      }
                      onToggleRemoved={toggleContactRemoved}
                    />
                  ))}
              </div>
              <span className="visually-hidden" role="status">
                {announcement}
              </span>
            </div>
          </div>
        </OLCol>
        <OLCol xs="auto">
          <div className="add-collaborator-controls">
            <AddCollaboratorsSelect
              readOnly={readOnly}
              multipleSelectionProps={multipleSelectionProps}
              currentMemberEmails={currentMemberEmails}
              inputValue={inputValue}
              onInviteSuccess={() => {
                setInviteSent(true)
                setSuccessActionMessage(undefined)
              }}
              hasErrors={inputErrors.length > 0}
              waitForInviteeChecks={waitForInviteeChecks}
            />
          </div>
        </OLCol>
      </OLRow>
      {inputErrorMessages.length > 0 ? (
        inputErrorMessages.length === 1 ? (
          <OLFormFeedback type="invalid" unfilled className="d-block">
            {inputErrorMessages[0]}
          </OLFormFeedback>
        ) : (
          <ul className="text-danger m-0 mt-2">
            {inputErrorMessages.map(message => (
              <li key={message} className="small p-0">
                {message}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {inputErrors.length === 0 && inviteSent && (
        <OLFormFeedback type="valid" unfilled className="d-block">
          {t('invitations_sent')}
        </OLFormFeedback>
      )}
      {emailInviteConflict ? (
        <Notification
          id="add-collaborator-policy-text"
          type="error"
          className="mt-2"
          content={t(
            'you_cant_invite_collaborators_by_email_conflicting_group_settings'
          )}
        />
      ) : (
        emailInviteRestricted && (
          <OLFormText id="add-collaborator-policy-text">
            {t('group_sharing_settings_only_allow_inviting_group_members')}
          </OLFormText>
        )
      )}
    </div>
  )
}

function Option({
  selected,
  item,
  getItemProps,
  index,
  actionCellActive,
  removed,
  failed,
  onActionCellHover,
  onToggleRemoved,
}: {
  selected: boolean
  item: Contact
  getItemProps: (any: any) => any
  index: number
  actionCellActive: boolean
  removed: boolean
  failed: boolean
  onActionCellHover: (hovered: boolean) => void
  onToggleRemoved: (contact: Contact) => void
}) {
  const { t } = useTranslation()
  const actionCellRef = useRef<HTMLDivElement>(null)
  const removable = actionCellActive && !removed
  // hide at once, but show only once the cell has stayed active for a moment
  const [tooltipDelayElapsed, setTooltipDelayElapsed] = useState(false)
  useEffect(() => {
    if (!removable) return
    const timer = window.setTimeout(
      () => setTooltipDelayElapsed(true),
      DEFAULT_DELAY_SHOW
    )
    return () => {
      window.clearTimeout(timer)
      setTooltipDelayElapsed(false)
    }
  }, [removable])
  const itemProps = getItemProps({
    item,
    index,
    role: 'row',
    'aria-selected': undefined,
    // removed contacts can't be selected
    onClick: removed ? preventDownshiftDefault : undefined,
  })
  const rowId: string = itemProps.id
  const errorId = `${rowId}-error`
  const name = getContactName(item)
  return (
    <div
      {...itemProps}
      className={classnames('select-dropdown-item-container', {
        'select-dropdown-item-highlighted': selected,
        'select-dropdown-item-action-highlighted': actionCellActive,
        'select-dropdown-item-removed': removed,
      })}
    >
      <OLDropdownItem
        as="div"
        role="gridcell"
        id={getCellId(rowId, 'contact')}
        // also sets aria-selected, which DropdownItem would otherwise override
        active={selected && !actionCellActive}
        leadingIcon={
          removed ? undefined : <MaterialIcon type="person" unfilled />
        }
        description={
          failed ? (
            <span id={errorId} className="text-danger">
              {t('something_went_wrong_server')}
            </span>
          ) : undefined
        }
      >
        <span className="select-dropdown-item-label">
          {removed ? (
            t('x_removed_from_your_contacts', { name })
          ) : item.name ? (
            // screen readers would read the brackets as "less/greater than"
            <>
              {item.name} <span aria-hidden="true">&lt;</span>
              {item.email}
              <span aria-hidden="true">&gt;</span>
            </>
          ) : (
            item.email
          )}
        </span>
      </OLDropdownItem>
      {item.id && (
        <>
          {/* keyboard users reach this cell with ArrowRight on the input */}
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
          <div
            ref={actionCellRef}
            role="gridcell"
            tabIndex={-1}
            id={getCellId(rowId, removed ? 'undo' : 'remove')}
            aria-selected={actionCellActive}
            aria-describedby={failed ? errorId : undefined}
            className={classnames('select-dropdown-item-action', {
              active: actionCellActive,
              'select-dropdown-item-undo': removed,
            })}
            onMouseEnter={() => onActionCellHover(true)}
            onMouseLeave={() => onActionCellHover(false)}
            onClick={event => {
              event.stopPropagation()
              onToggleRemoved(item)
            }}
          >
            {/* hidden text, not aria-label: VoiceOver reads an empty cell as "blank" */}
            {removed ? (
              <span className="btn btn-secondary btn-sm">
                <span aria-hidden="true">{t('undo')}</span>
                <span className="visually-hidden">
                  {t('undo_remove_x', { name })}
                </span>
              </span>
            ) : (
              <MaterialIcon
                type="delete"
                unfilled
                accessibilityLabel={t('remove_x_from_contacts', { name })}
              />
            )}
          </div>
          <OLOverlay
            show={removable && tooltipDelayElapsed}
            target={actionCellRef.current}
            placement="right"
            // react-bootstrap only flips auto placements by default
            flip
          >
            {/* pe-none: hovering the tooltip would leave the cell and hide it */}
            <Tooltip id={`${rowId}-tooltip`} className="pe-none">
              {t('remove_contact')}
            </Tooltip>
          </OLOverlay>
        </>
      )}
    </div>
  )
}

function SelectedItem({
  removeSelectedItem,
  selectedItem,
  focusInput,
  getSelectedItemProps,
  index,
  hasIssue,
}: {
  removeSelectedItem: (item: ContactItem) => void
  selectedItem: ContactItem
  focusInput: () => void
  getSelectedItemProps: (any: any) => any
  index: number
  hasIssue?: boolean
}) {
  const handleClick = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      removeSelectedItem(selectedItem)
      focusInput()
    },
    [focusInput, removeSelectedItem, selectedItem]
  )

  return (
    <OLTag
      prepend={
        hasIssue ? (
          <MaterialIcon type="error" unfilled className="text-danger" />
        ) : undefined
      }
      closeBtnProps={{
        onClick: handleClick,
      }}
      className="badge-themed"
      translate="no"
      {...getSelectedItemProps({ selectedItem, index })}
    >
      {selectedItem.display}
    </OLTag>
  )
}
