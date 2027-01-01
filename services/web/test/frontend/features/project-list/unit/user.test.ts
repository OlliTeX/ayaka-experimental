import { expect } from 'chai'
import {
  getFullNameOrEmail,
  getUserName,
} from '../../../../../frontend/js/features/project-list/util/user'

const user = {
  id: 'user-1',
  email: 'ada@example.com',
  firstName: '',
  lastName: '',
}

describe('user name helpers', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-user_id', 'current-user')
  })

  it('prefers the full name over the email', function () {
    expect(
      getFullNameOrEmail({ ...user, firstName: 'Ada', lastName: 'Lovelace' })
    ).to.equal('Ada Lovelace')
    expect(getFullNameOrEmail({ ...user, firstName: 'Ada' })).to.equal('Ada')
  })

  it('falls back to the email', function () {
    expect(getFullNameOrEmail(user)).to.equal('ada@example.com')
  })

  it('does not substitute "You" for the current user', function () {
    expect(getFullNameOrEmail({ ...user, id: 'current-user' })).to.equal(
      'ada@example.com'
    )
    expect(getUserName({ ...user, id: 'current-user' })).to.equal('You')
  })
})
