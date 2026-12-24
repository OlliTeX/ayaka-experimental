import Settings from '@overleaf/settings'

const baseConfig = {
  client: 'postgresql',
  connection: Settings.herokuDatabaseUrl || Settings.databaseUrl,
  pool: {
    min: Settings.databasePoolMin,
    max: Settings.databasePoolMax,
  },
  migrations: {
    tableName: 'knex_migrations',
  },
}

export default {
  development: baseConfig,
  production: baseConfig,
  test: baseConfig,
}
