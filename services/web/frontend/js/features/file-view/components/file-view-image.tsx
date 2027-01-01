import { BinaryFile } from '@/features/file-view/types/binary-file'
import useFileBlobUrl from '../hooks/use-file-blob-url'

export default function FileViewImage({
  file,
  onLoad,
  onError,
}: {
  file: BinaryFile
  onLoad: () => void
  onError: () => void
}) {
  const src = useFileBlobUrl(file)
  if (!src) {
    return null
  }
  return <img src={src} onLoad={onLoad} onError={onError} alt={file.name} />
}
