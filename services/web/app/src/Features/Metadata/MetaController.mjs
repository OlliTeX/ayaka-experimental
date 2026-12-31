import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'

const broadcastMetadataForDocSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
    doc_id: zz.objectId(),
  }),
  body: z.strictObject({
    broadcast: z.boolean().optional(),
  }),
})

// TODO: remove once no editor loaded before client-only metadata extraction
// is left; those editors still POST here after a change to a doc's metadata.
function broadcastMetadataForDoc(req, res) {
  const { params } = parseReq(req, broadcastMetadataForDocSchema, {
    logOnly: true,
  })
  EditorRealTimeController.emitToRoom(params.project_id, 'metadata:updated')
  res.sendStatus(204)
}

export default {
  broadcastMetadataForDoc,
}
