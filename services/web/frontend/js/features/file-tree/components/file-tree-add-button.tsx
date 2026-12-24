import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLDropdown,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import MaterialIcon from '@/shared/components/material-icon'
import FileTreeToolbarDropdownToggle from './file-tree-toolbar-dropdown-toggle'

export default function FileTreeAddButton({
  onNewFile,
  onNewFolder,
  onUpload,
  uploadDisabled,
  createDisabled,
}: {
  onNewFile: () => void
  onNewFolder: () => void
  onUpload: () => void
  uploadDisabled?: boolean
  createDisabled?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <OLDropdown align="end" onToggle={setOpen}>
      <OLTooltip
        id="add"
        description={t('add')}
        hidden={open}
        overlayProps={{ placement: 'bottom' }}
      >
        <span className="file-tree-toolbar-action-button-wrapper">
          <OLDropdownToggle
            id="file-tree-add-dropdown-btn"
            as={FileTreeToolbarDropdownToggle}
          >
            <MaterialIcon type="add" accessibilityLabel={t('add')} />
          </OLDropdownToggle>
        </span>
      </OLTooltip>
      <OLDropdownMenu className="file-tree-toolbar-menu">
        <li role="none">
          <OLDropdownItem
            as="button"
            onClick={onNewFile}
            disabled={createDisabled}
          >
            {t('new_file')}
          </OLDropdownItem>
        </li>
        <li role="none">
          <OLDropdownItem
            as="button"
            onClick={onNewFolder}
            disabled={createDisabled}
          >
            {t('new_folder')}
          </OLDropdownItem>
        </li>
        <li role="none">
          <OLDropdownItem
            as="button"
            onClick={onUpload}
            disabled={uploadDisabled}
          >
            {t('upload')}
          </OLDropdownItem>
        </li>
      </OLDropdownMenu>
    </OLDropdown>
  )
}
