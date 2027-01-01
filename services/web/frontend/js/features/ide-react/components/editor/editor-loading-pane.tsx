import { FC } from 'react'
import LoadingSpinner from '@/shared/components/loading-spinner'
import classNames from 'classnames'
import { useIsActiveEditorThemeDark } from '@/shared/hooks/use-active-editor-theme'

export const EditorLoadingPane: FC = () => {
  const isDark = useIsActiveEditorThemeDark()

  return (
    <div
      className={classNames('loading-panel', { 'loading-panel-dark': isDark })}
    >
      <LoadingSpinner />
    </div>
  )
}
