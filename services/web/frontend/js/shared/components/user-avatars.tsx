import {
  OLDropdown,
  OLDropdownHeader,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import {
  UserColorExpression,
  getUserColorClassName,
} from '@/shared/utils/user-colors'
import classNames from 'classnames'
import { ReactNode, useMemo } from 'react'
import firstCharacter from '@shared/first-character.mts'
import {
  formatOverflowCount,
  splitUserAvatarRow,
} from '@shared/user-avatars.mts'
import type { OLDropdownProps } from '@/shared/components/types/dropdown-menu-props'

const MAX_USERS_LISTED_IN_OVERFLOW = 20

// Keep in sync with the size classes in user-avatars.scss
export const USER_AVATAR_SIZES = [24, 28, 32, 36] as const

export type UserAvatarSize = (typeof USER_AVATAR_SIZES)[number]

// The class that sizes a circle, or every circle inside the element it is on
export const userAvatarSizeClassName = (size: UserAvatarSize) =>
  `user-avatar-size-${size}`

export type UserAvatar = {
  userId: string
  name: string
  onClick?: () => void
}

export const UserAvatars = ({
  users,
  totalCount = users.length,
  idPrefix,
  overflowHeading,
  overflowDescription,
  overflowRemainderDescription,
  overflowAlign = 'end',
  variant = 'default',
  size,
  expression,
}: {
  users: UserAvatar[]
  totalCount?: number
  idPrefix: string
  overflowHeading: string
  overflowDescription: (count: number) => string
  overflowRemainderDescription: (count: number) => string
  // Which edge of the "+N" circle the overflow menu hangs from
  overflowAlign?: Extract<OLDropdownProps['align'], 'start' | 'end'>
  // 'contrast' outlines the circles in white in light mode
  variant?: 'default' | 'contrast'
  // Every circle in the row, including the overflow menu, takes this size;
  // 24px by default
  size?: UserAvatarSize
  // Every circle in the row, including the overflow menu, takes this
  // expression; by default only the current user is saturated
  expression?: UserColorExpression
}) => {
  const { shown: usersBeforeOverflow, overflowCount } = useMemo(
    () => splitUserAvatarRow(users, totalCount),
    [users, totalCount]
  )

  return (
    <div
      className={classNames(
        'user-avatars-row',
        size && userAvatarSizeClassName(size),
        { 'user-avatars-row-contrast': variant === 'contrast' }
      )}
    >
      {usersBeforeOverflow.map((user, index) => (
        <UserAvatarWidget
          key={`${user.userId}_${index}`}
          user={user}
          id={`${idPrefix}-${user.userId}_${index}`}
          expression={expression}
        />
      ))}
      {overflowCount > 0 && (
        <UserAvatarsOverflow
          users={users}
          count={overflowCount}
          totalCount={totalCount}
          id={`${idPrefix}-overflow`}
          heading={overflowHeading}
          describeCount={overflowDescription}
          describeRemainder={overflowRemainderDescription}
          align={overflowAlign}
          expression={expression}
        />
      )}
    </div>
  )
}

const UserAvatarWidget = ({
  user,
  id,
  expression,
}: {
  user: UserAvatar
  id: string
  expression?: UserColorExpression
}) => {
  return (
    <OLTooltip
      id={id}
      type="label"
      description={user.name}
      overlayProps={{
        placement: 'bottom',
        trigger: ['hover', 'focus'],
        delay: 0,
      }}
    >
      {user.onClick ? (
        <button
          type="button"
          className="user-avatars-row-button"
          onClick={user.onClick}
        >
          <UserAvatarCircle
            userId={user.userId}
            name={user.name}
            expression={expression}
          />
        </button>
      ) : (
        <span className="user-avatars-row-button" role="img">
          <UserAvatarCircle
            userId={user.userId}
            name={user.name}
            expression={expression}
          />
        </span>
      )}
    </OLTooltip>
  )
}

type UserAvatarCircleProps = {
  userId?: string
  name?: string
  size?: UserAvatarSize
  expression?: UserColorExpression
  className?: string
}

const userAvatarCircleClassName = ({
  userId,
  size,
  expression,
  className,
}: UserAvatarCircleProps) =>
  classNames(
    'user-avatar-circle',
    getUserColorClassName(userId, { expression }),
    size && userAvatarSizeClassName(size),
    className
  )

// A single avatar: the user's initial in their colour. It is hidden from
// assistive technology, so give its name to whatever wraps it or show the
// name next to it. A missing userId (a deleted or anonymous user) is neutral.
// Without a size it takes the size of its container, or 24px. Children, such
// as an icon, replace the initial.
export const UserAvatarCircle = ({
  children,
  ...circle
}: UserAvatarCircleProps & { children?: ReactNode }) => (
  <span aria-hidden="true" className={userAvatarCircleClassName(circle)}>
    {children ?? firstCharacter(circle.name ?? '')}
  </span>
)

// The same circle as a plain element, for places that can't render React, such
// as CodeMirror's autocompletion
export function createUserAvatarElement(
  circle: UserAvatarCircleProps
): HTMLElement {
  const element = document.createElement('span')
  element.setAttribute('aria-hidden', 'true')
  element.className = userAvatarCircleClassName(circle)
  element.textContent = firstCharacter(circle.name ?? '')
  return element
}

// A small square in a user's colour, shown beside their name, so hidden from
// assistive technology. A missing userId (a deleted or anonymous user) is
// neutral. The expression follows the theme, the same for everyone.
export const UserColorDot = ({
  userId,
  className,
}: {
  userId?: string
  className?: string
}) => (
  <span
    aria-hidden="true"
    className={classNames(
      'user-color-dot',
      getUserColorClassName(userId, { expression: 'theme' }),
      className
    )}
  />
)

const UserAvatarsOverflow = ({
  users,
  count,
  totalCount,
  id,
  heading,
  describeCount,
  describeRemainder,
  align,
  expression,
}: {
  users: UserAvatar[]
  count: number
  totalCount: number
  id: string
  heading: string
  describeCount: (count: number) => string
  describeRemainder: (count: number) => string
  align: 'start' | 'end'
  expression?: UserColorExpression
}) => {
  const listedUsers = useMemo(
    () => users.slice(0, MAX_USERS_LISTED_IN_OVERFLOW),
    [users]
  )

  const remainderCount = Math.max(totalCount - listedUsers.length, 0)

  const isInteractive = users.some(user => user.onClick)

  return (
    <OLDropdown align={align}>
      <OLDropdownToggle className="user-avatars-row-button user-avatars-overflow-toggle">
        <OLTooltip
          id={id}
          description={describeCount(count)}
          overlayProps={{ placement: 'bottom' }}
        >
          <span className="user-avatar-circle user-color-neutral">
            {formatOverflowCount(count)}
          </span>
        </OLTooltip>
      </OLDropdownToggle>
      <OLDropdownMenu
        className="user-avatars-overflow-dropdown"
        role={isInteractive ? 'menu' : undefined}
      >
        <OLDropdownHeader aria-hidden="true">{heading}</OLDropdownHeader>
        {listedUsers.map((user, index) => (
          <li
            role={user.onClick ? 'none' : undefined}
            key={`${user.userId}_${index}`}
          >
            {user.onClick ? (
              <OLDropdownItem as="button" tabIndex={-1} onClick={user.onClick}>
                <UserAvatarCircle
                  userId={user.userId}
                  name={user.name}
                  expression={expression}
                />
                <span className="user-avatars-overflow-name">{user.name}</span>
              </OLDropdownItem>
            ) : (
              <OLDropdownItem as="span" role={undefined}>
                <UserAvatarCircle
                  userId={user.userId}
                  name={user.name}
                  expression={expression}
                />
                <span className="user-avatars-overflow-name">{user.name}</span>
              </OLDropdownItem>
            )}
          </li>
        ))}
        {remainderCount > 0 && (
          <li>
            <OLDropdownItem as="span" role={undefined}>
              <span className="user-avatars-overflow-remainder">
                {describeRemainder(remainderCount)}
              </span>
            </OLDropdownItem>
          </li>
        )}
      </OLDropdownMenu>
    </OLDropdown>
  )
}
