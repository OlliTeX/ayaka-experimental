import { z, zz } from '../../infrastructure/Validation.mjs'

export const changePreviewSchema = z.strictObject({
  sectionPath: z.array(z.string()),
  startLine: z.number().int().min(1),
  changes: z.array(
    z.strictObject({
      i: z.string().optional(),
      d: z.string().optional(),
      p: z.number().int().min(0),
    })
  ),
  slice: z.string(),
  sliceStart: z.number().int().min(0),
  userIds: z.array(zz.objectId()),
})
