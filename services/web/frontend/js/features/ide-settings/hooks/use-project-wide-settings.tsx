import { useCallback } from 'react'
import type { ProjectSettings } from '../utils/api'
import useRootDocId from './use-root-doc-id'
import useSaveProjectSettings from './use-save-project-settings'
import useSetSpellCheckLanguage from './use-set-spell-check-language'
import useSetLanguageToolSetting from './use-set-language-tool'
import { debugConsole } from '@/utils/debugging'
import { useProjectContext } from '@/shared/context/project-context'
import getMeta from '@/utils/meta'

export default function useProjectWideSettings() {
  // The value will be undefined on mount
  const { project } = useProjectContext()
  const optimizedCompilesEnabled = Boolean(
    getMeta('ol-canUseOptimizedCompiles') || getMeta('ol-canUsePng2Pdf')
  )
  const saveProjectSettings = useSaveProjectSettings()

  const setCompiler = useCallback(
    async (newCompiler: ProjectSettings['compiler']) => {
      await saveProjectSettings('compiler', newCompiler).catch(
        debugConsole.error
      )
    },
    [saveProjectSettings]
  )

  const setImageName = useCallback(
    async (newImageName: ProjectSettings['imageName']) => {
      await saveProjectSettings('imageName', newImageName).catch(
        debugConsole.error
      )
    },
    [saveProjectSettings]
  )

  const setReferenceFormat = useCallback(
    async (newReferenceFormat: ProjectSettings['referenceFormat']) => {
      await saveProjectSettings('referenceFormat', newReferenceFormat).catch(
        debugConsole.error
      )
    },
    [saveProjectSettings]
  )

  const setOptimizedCompiles = useCallback(
    async (newOptimizedCompiles: ProjectSettings['optimizedCompiles']) => {
      await saveProjectSettings(
        'optimizedCompiles',
        newOptimizedCompiles
      ).catch(debugConsole.error)
    },
    [saveProjectSettings]
  )

  // Legacy alias for editors still serving the pre-optimizedCompiles UI.
  const setPng2pdf = useCallback(
    async (newPng2pdf: ProjectSettings['png2pdf']) => {
      await saveProjectSettings('png2pdf', newPng2pdf).catch(debugConsole.error)
    },
    [saveProjectSettings]
  )

  const { setRootDocId, rootDocId } = useRootDocId()
  const setSpellCheckLanguage = useSetSpellCheckLanguage()
  const setLanguageToolEnabled = useSetLanguageToolSetting('languageToolEnabled')
  const setLanguageToolPicky = useSetLanguageToolSetting('languageToolPicky')
  const setLanguageToolLanguage = useSetLanguageToolSetting('languageToolLanguage')

  return {
    compiler: project?.compiler,
    setCompiler,
    imageName: project?.imageName,
    setImageName,
    referenceFormat: project?.referenceFormat,
    setReferenceFormat,
    optimizedCompiles:
      project?.optimizedCompiles ?? project?.png2pdf ?? optimizedCompilesEnabled,
    setOptimizedCompiles,
    png2pdf: project?.png2pdf ?? project?.optimizedCompiles ?? optimizedCompilesEnabled,
    setPng2pdf,
    rootDocId,
    setRootDocId,
    spellCheckLanguage: project?.spellCheckLanguage,
    setSpellCheckLanguage,
    languageToolEnabled: project?.languageToolEnabled,
    setLanguageToolEnabled,
    languageToolPicky: project?.languageToolPicky,
    setLanguageToolPicky,
    languageToolLanguage: project?.languageToolLanguage,
    setLanguageToolLanguage,
  }
}
