import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLDropdown,
  OLDropdownHeader,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import MaterialIcon from '@/shared/components/material-icon'
import FileTreeToolbarDropdownToggle from './file-tree-toolbar-dropdown-toggle'
import { useFileTreeSort } from '../contexts/file-tree-sort'

export default function FileTreeSortButton() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { sortField, sortDirection, setSort } = useFileTreeSort()

  const sortFields = [
    { value: 'name', label: t('name') },
    { value: 'file_type', label: t('file_type') },
  ] as const

  return (
    <OLDropdown align="end" onToggle={setOpen}>
      <OLTooltip
        id="sort"
        description={t('sort')}
        hidden={open}
        overlayProps={{ placement: 'bottom' }}
      >
        <span className="file-tree-toolbar-action-button-wrapper">
          <OLDropdownToggle
            id="file-tree-sort-dropdown-btn"
            as={FileTreeToolbarDropdownToggle}
          >
            <MaterialIcon unfilled type="sort" accessibilityLabel={t('sort')} />
          </OLDropdownToggle>
        </span>
      </OLTooltip>
      <OLDropdownMenu className="file-tree-toolbar-menu">
        <OLDropdownHeader>{t('sort_by')}</OLDropdownHeader>
        {sortFields.map(({ value, label }) => {
          const selected = sortField === value
          return (
            <li role="none" key={value}>
              <OLDropdownItem
                as="button"
                className={selected ? 'fw-bold' : undefined}
                aria-current={selected}
                trailingIcon={
                  selected ? (
                    <MaterialIcon
                      type={
                        sortDirection === 'asc'
                          ? 'arrow_downward'
                          : 'arrow_upward'
                      }
                    />
                  ) : undefined
                }
                onClick={() =>
                  setSort(
                    value,
                    selected && sortDirection === 'asc' ? 'desc' : 'asc'
                  )
                }
              >
                {label}
                {/* The arrow is hidden from assistive technology, both by
                MaterialIcon and by the trailing-icon wrapper, so the direction
                is given as text in the item's own name. The space keeps the
                name from reading as one word. */}
                {selected && (
                  <>
                    {' '}
                    <span className="visually-hidden">
                      {sortDirection === 'asc'
                        ? t('ascending')
                        : t('descending')}
                    </span>
                  </>
                )}
              </OLDropdownItem>
            </li>
          )
        })}
      </OLDropdownMenu>
    </OLDropdown>
  )
}
