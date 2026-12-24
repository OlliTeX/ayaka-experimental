import Settings from '@overleaf/settings'
import knex from 'knex'
import knexfile from '../../knexfile.js'
import knexPrimary from './knex.ts'

// FIXME: validate NODE_ENV against the knexfile keys instead of casting; an unknown value passes undefined to knex()
const env = (process.env.NODE_ENV || 'development') as keyof typeof knexfile

export default Settings.databaseUrlReadOnly
  ? knex({
      ...knexfile[env],
      pool: {
        ...knexfile[env].pool,
        min: 0,
      },
      connection: Settings.databaseUrlReadOnly,
    })
  : knexPrimary
