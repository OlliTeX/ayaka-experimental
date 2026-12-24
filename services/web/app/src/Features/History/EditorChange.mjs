import { EDITOR_ORIGIN_KIND, Origin } from '@overleaf/editor-core'
import { rawHashedOperation } from '@overleaf/editor-core/lib/schemas.js'
import { z } from '../../infrastructure/Validation.mjs'
import HistoryManager from './HistoryManager.mjs'

// A file is added only by the hash of a blob history already holds, as
// real-time's applyHistoryOt rpc and history's changes/apply route require.
export const editorChangeSchema = z.strictObject({
  baseVersion: z.number().int().min(0),
  // Lets history recognise a change it has already taken when the same
  // editor resends it.
  historyClientId: z.uuid(),
  change: z.strictObject({
    operations: z.array(rawHashedOperation).min(1),
    // Part of the change's identity, so the client mints it and keeps it
    // stable across resends.
    timestamp: z.iso.datetime(),
  }),
})

/**
 * @param {string} projectId
 * @param {string | null | undefined} userId
 * @param {z.infer<typeof editorChangeSchema>} submitted
 */
export async function applyEditorChange(
  projectId,
  userId,
  { baseVersion, historyClientId, change }
) {
  return await HistoryManager.promises.applyChange(projectId, baseVersion, {
    ...change,
    // Author and origin are the server's to set, as in real-time: a client
    // says what it changed, not who it is or where the change came from.
    v2Authors: [userId],
    origin: new Origin(EDITOR_ORIGIN_KIND, historyClientId).toRaw(),
  })
}
