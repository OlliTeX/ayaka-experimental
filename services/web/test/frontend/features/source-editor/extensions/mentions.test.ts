import { expect } from 'chai'
import { Completion } from '@codemirror/autocomplete'
import { renderMentionAvatar } from '../../../../../frontend/js/features/source-editor/extensions/mentions'

describe('renderMentionAvatar', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-user_id', 'user_id_1')
  })

  it("shows the member's avatar, in their colour, at 28px", function () {
    const avatar = renderMentionAvatar({
      label: 'Bob',
      mentionId: 'user_id_2',
    } as Completion)

    expect(avatar.textContent).to.equal('B')
    for (const className of [
      'user-color-10',
      'user-avatar-size-28',
      'ol-cm-mention-avatar',
    ]) {
      expect(avatar.classList.contains(className), className).to.equal(true)
    }
  })
})
