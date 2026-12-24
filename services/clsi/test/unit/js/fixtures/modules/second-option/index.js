import { z } from '@overleaf/validation-tools'

export default {
  name: 'second-option',
  optionsSchema: { gadgetName: z.string().optional() },
  hooks: {},
}
