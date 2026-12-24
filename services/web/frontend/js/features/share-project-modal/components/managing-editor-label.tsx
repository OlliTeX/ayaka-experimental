import { useTranslation } from 'react-i18next'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import MaterialIcon from '@/shared/components/material-icon'
import classnames from 'classnames'

export default function ManagingEditorLabel({
  isOnlyManagingEditor,
}: {
  isOnlyManagingEditor: boolean
}) {
  const { t } = useTranslation()

  return (
    <div
      className={classnames('h5 m-0 px-4 fw-semibold', {
        'pe-3': isOnlyManagingEditor,
      })}
    >
      <div className="form-control-plaintext border-0">
        <span className="d-inline-flex align-items-center gap-1">
          {t('managing_editor')}
          {isOnlyManagingEditor && (
            <OLTooltip
              id="only-managing-editor"
              description={t('a_project_needs_at_least_one_managing_editor')}
            >
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <span className="d-inline-flex" tabIndex={0}>
                <MaterialIcon
                  type="info"
                  unfilled
                  accessibilityLabel={t(
                    'a_project_needs_at_least_one_managing_editor'
                  )}
                />
              </span>
            </OLTooltip>
          )}
        </span>
      </div>
    </div>
  )
}
