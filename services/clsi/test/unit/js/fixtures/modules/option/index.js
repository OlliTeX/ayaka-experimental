import { z } from '@overleaf/validation-tools'

export default {
  name: 'option',
  optionsSchema: { widgetCount: z.number().int().optional() },
  hooks: {},
}
