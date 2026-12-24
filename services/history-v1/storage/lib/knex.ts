import knex from 'knex'
import knexfile from '../../knexfile.js'

// FIXME: validate NODE_ENV against the knexfile keys instead of casting; an unknown value passes undefined to knex()
const env = (process.env.NODE_ENV || 'development') as keyof typeof knexfile

export default knex(knexfile[env])
