import type { TFunction } from 'i18next'

// As ProjectUploadController takes.
export const MAX_NAME_LENGTH = 150

/** What to tell the user of an upload refused before it was stored, or null for a code it does not know. */
export function storeUploadMessage(t: TFunction, code: string): string | null {
  switch (code) {
    case 'invalid_filename':
      return t('invalid_filename', { nameLimit: MAX_NAME_LENGTH })
    case 'duplicate_file_name':
      return t('file_or_folder_name_already_exists')
    case 'file_not_available_offline':
      return t('file_could_not_be_read_to_replace')
    case 'no_room_to_keep_upload':
      return t('no_room_on_device_to_keep_upload')
    default:
      return null
  }
}
