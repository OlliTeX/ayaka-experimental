import { FC, useCallback, useEffect, useState } from 'react'
import { useFigureModalContext } from '../figure-modal-context'
import { useCurrentProjectFolders } from '../../../hooks/use-current-project-folders'
import { File } from '../../../utils/file'
import { Dashboard } from '@uppy/react'
import '@uppy/core/dist/style.css'
import '@uppy/dashboard/dist/style.css'
import { Uppy, type UppyFile } from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useUploadEndpoint } from '@/features/file-tree/hooks/use-upload-endpoint'
import { pathnameInFolder } from '@/features/file-tree/util/history-ot-operations'
import classNames from 'classnames'
import { FileRelocator } from '../file-relocator'
import { useTranslation } from 'react-i18next'
import { useCodeMirrorViewContext } from '../../codemirror-context'
import { waitForFileTreeUpdate } from '../../../extensions/figure-modal'
import getMeta from '@/utils/meta'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLButton from '@/shared/components/ol/ol-button'
import MaterialIcon from '@/shared/components/material-icon'
import OLSpinner from '@/shared/components/ol/ol-spinner'
import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { useStoreUpload } from '@/features/file-tree/hooks/use-store-upload'
import { storeUploadMessage } from '@/features/file-tree/util/store-upload-message'
import {
  HistoryUpload,
  SERVER_UPLOAD_FIELDS,
} from '@/features/file-tree/util/history-upload'
import type { TFunction } from 'i18next'

function uploadErrorMessage(t: TFunction, error: string | undefined) {
  const stored = error && storeUploadMessage(t, error)
  if (stored) return stored
  switch (error) {
    case 'not_allowed':
    case 'generic_something_went_wrong':
      return t('generic_something_went_wrong')
    default:
      return error ?? 'An unknown error occured'
  }
}

export enum FileUploadStatus {
  ERROR,
  SUCCESS,
  NOT_ATTEMPTED,
  UPLOADING,
}

export const FigureModalUploadFileSource: FC = () => {
  const { t } = useTranslation()
  const view = useCodeMirrorViewContext()
  const { dispatch, pastedImageData } = useFigureModalContext()
  const { fileTreeData } = useFileTreeData()
  const { rootFile } = useCurrentProjectFolders()
  const buildEndpoint = useUploadEndpoint()
  const { historyOt } = useSnapshotContext()
  const storeUpload = useStoreUpload()
  const [folder, setFolder] = useState<File | null>(null)
  const [nameDirty, setNameDirty] = useState<boolean>(false)
  // Files are immutable, so this will point to a (possibly) old version of the file
  const [file, setFile] = useState<UppyFile | null>(null)
  const [name, setName] = useState<string>('')
  const [uploading, setUploading] = useState<boolean>(false)
  const [uploadError, setUploadError] = useState<any>(null)
  const [uppy] = useState(() => {
    const uppy = new Uppy({
      allowMultipleUploadBatches: false,
      restrictions: {
        maxNumberOfFiles: 1,
        maxFileSize: getMeta('ol-ExposedSettings').maxUploadSize,
        allowedFileTypes: ['image/*', '.pdf', '.eps', '.svg'],
      },
      autoProceed: false,
    })
    if (historyOt && storeUpload) {
      return uppy.use(HistoryUpload, {
        store: (file, signal) =>
          storeUpload(file.meta.pathname as string, file.data, signal),
      })
    }
    // use the basic XHR uploader
    return uppy.use(XHRUpload, {
      endpoint: buildEndpoint(rootFile.id),
      headers: {
        'X-CSRF-TOKEN': getMeta('ol-csrfToken'),
      },
      // limit: maxConnections || 1,
      limit: 1,
      fieldName: 'qqfile', // "qqfile" field inherited from FineUploader
      allowedMetaFields: SERVER_UPLOAD_FIELDS,
    })
  })
  const uppyTheme = useActiveOverallTheme()

  const dispatchUploadAction = useCallback(
    (name?: string, file?: UppyFile | null, folder?: File | null) => {
      if (!name || !file) {
        dispatch({ getPath: undefined })
        return
      }
      dispatch({
        getPath: async () => {
          const fileTreeUpdate = waitForFileTreeUpdate(view)
          const uploadResult = await uppy.upload()
          await fileTreeUpdate.withTimeout(500)
          if (uploadResult.failed.length > 0) {
            throw new Error('Upload failed')
          }
          return pathnameInFolder(fileTreeData, (folder ?? rootFile).id, name)
        },
      })
    },
    [dispatch, fileTreeData, rootFile, uppy, view]
  )

  useEffect(() => {
    // broadcast doc metadata after each successful upload
    const onUploadSuccess = (_file: UppyFile | undefined, response: any) => {
      setUploading(false)
      if (response.body.entity_type === 'doc') {
        window.dispatchEvent(new CustomEvent('editor:metadata-outdated'))
      }
    }

    const onFileAdded = (file: UppyFile) => {
      const newName = nameDirty ? name : file.name
      setName(newName)
      setFile(file)
      dispatchUploadAction(newName, file, folder)
    }

    const onFileRemoved = () => {
      if (!nameDirty) {
        setName('')
      }
      setFile(null)
      dispatchUploadAction(undefined, null, folder)
    }

    const onUpload = () => {
      // Set endpoint dynamically https://github.com/transloadit/uppy/issues/1790#issuecomment-581402293
      setUploadError(null)
      uppy.getFiles().forEach(file => {
        uppy.setFileState(file.id, {
          // HACK: There seems to be no other way of renaming the underlying file object
          data: new globalThis.File([file.data], name),
          meta: {
            ...file.meta,
            name,
            pathname: pathnameInFolder(
              fileTreeData,
              (folder ?? rootFile).id,
              name
            ),
          },
          name,
          xhrUpload: {
            ...(file as any).xhrUpload,
            endpoint: buildEndpoint((folder ?? rootFile).id),
          },
        })
      })
      setUploading(true)
    }

    // handle upload errors
    const onError = (
      _file: UppyFile | undefined,
      error: any,
      response: any
    ) => {
      setUploading(false)
      setUploadError(error)
      switch (response?.status) {
        case 429:
          dispatch({
            error: 'Unable to process your file. Please try again later.',
          })
          break

        case 403:
          dispatch({ error: 'Your session has expired' })
          break

        default:
          dispatch({ error: uploadErrorMessage(t, response?.body?.error) })
          break
      }
    }

    uppy
      .on('file-added', onFileAdded)
      .on('file-removed', onFileRemoved)
      .on('upload-success', onUploadSuccess)
      .on('upload', onUpload)
      .on('upload-error', onError)

    return () => {
      uppy
        .off('file-added', onFileAdded)
        .off('file-removed', onFileRemoved)
        .off('upload-success', onUploadSuccess)
        .off('upload', onUpload)
        .off('upload-error', onError)
    }
  }, [
    uppy,
    buildEndpoint,
    folder,
    rootFile,
    name,
    nameDirty,
    dispatchUploadAction,
    file,
    dispatch,
    fileTreeData,
    t,
  ])

  useEffect(() => {
    if (pastedImageData) {
      uppy.addFile(pastedImageData)
    }
  }, [uppy, pastedImageData])

  return (
    <>
      <OLFormGroup>
        <div className="figure-modal-upload">
          {file ? (
            <FileContainer
              name={file.name}
              size={file.size}
              status={
                uploading
                  ? FileUploadStatus.UPLOADING
                  : uploadError
                    ? FileUploadStatus.ERROR
                    : FileUploadStatus.NOT_ATTEMPTED
              }
              onDelete={() => {
                uppy.removeFile(file.id)
                setFile(null)
                const newName = nameDirty ? name : ''
                setName(newName)
                dispatchUploadAction(newName, null, folder)
              }}
            />
          ) : (
            <Dashboard
              uppy={uppy}
              showProgressDetails
              height={120}
              width="100%"
              showLinkToFileUploadResult={false}
              proudlyDisplayPoweredByUppy={false}
              showSelectedFiles={false}
              hideUploadButton
              theme={uppyTheme}
              locale={{
                strings: {
                  // Text to show on the droppable area.
                  // `%{browseFiles}` is replaced with a link that opens the system file selection dialog.
                  dropPasteFiles: `${t(
                    'drag_here_paste_an_image_or'
                  )} %{browseFiles}`,
                  // Used as the label for the link that opens the system file selection dialog.
                  browseFiles: t('select_from_your_computer'),
                },
              }}
            />
          )}
        </div>
      </OLFormGroup>
      <FileRelocator
        folder={folder}
        name={name}
        nameDisabled={!file && !nameDirty}
        onFolderChanged={item =>
          dispatchUploadAction(name, file, item ?? rootFile)
        }
        onNameChanged={name => dispatchUploadAction(name, file, folder)}
        setFolder={setFolder}
        setName={setName}
        setNameDirty={setNameDirty}
      />
    </>
  )
}

export const FileContainer: FC<{
  name: string
  size?: number
  status: FileUploadStatus
  onDelete?: () => any
}> = ({ name, size, status, onDelete }) => {
  const { t } = useTranslation()
  let icon = ''
  switch (status) {
    case FileUploadStatus.ERROR:
      icon = 'cancel'
      break
    case FileUploadStatus.SUCCESS:
      icon = 'check_circle'
      break
    case FileUploadStatus.NOT_ATTEMPTED:
      icon = 'imagesmode'
      break
  }

  return (
    <div className="file-container">
      <div className="file-container-file">
        <span
          className={classNames({
            'text-success': status === FileUploadStatus.SUCCESS,
            'text-danger': status === FileUploadStatus.ERROR,
          })}
        >
          {status === FileUploadStatus.UPLOADING ? (
            <OLSpinner size="sm" />
          ) : (
            <MaterialIcon type={icon} className="align-text-bottom" />
          )}
        </span>
        <div className="file-info">
          <span className="file-name" aria-label={t('file_name_figure_modal')}>
            {name}
          </span>
          {size !== undefined && <FileSize size={size} />}
        </div>
        <OLButton
          variant="link"
          className="p-0 text-decoration-none"
          aria-label={t('remove_or_replace_figure')}
          onClick={() => onDelete && onDelete()}
        >
          <MaterialIcon type="cancel" className="icon-danger" />
        </OLButton>
      </div>
    </div>
  )
}

const FileSize: FC<{ size: number; className?: string }> = ({
  size,
  className,
}) => {
  const { t } = useTranslation()
  const BYTE_UNITS: [string, number][] = [
    ['B', 1],
    ['KB', 1e3],
    ['MB', 1e6],
    ['GB', 1e9],
    ['TB', 1e12],
    ['PB', 1e15],
  ]
  const labelIndex =
    size > 0
      ? Math.min(Math.floor(Math.log10(size) / 3), BYTE_UNITS.length - 1)
      : 0

  const [label, bytesPerUnit] = BYTE_UNITS[labelIndex]
  const sizeInUnits = Math.round(size / bytesPerUnit)
  return (
    <small aria-label={t('file_size')} className={className}>
      {sizeInUnits} {label}
    </small>
  )
}
