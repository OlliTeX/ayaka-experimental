module.exports = {
  internal: {
    notifications: {
      port: 3042,
      host: process.env.LISTEN_ADDRESS || '127.0.0.1',
    },
  },

  mongo: {
    url:
      process.env.MONGO_CONNECTION_STRING ||
      `mongodb://${process.env.MONGO_HOST || '127.0.0.1'}/sharelatex`,
    options: {
      monitorCommands: true,
    },
  },

  gracefulShutdownDelayInMs:
    parseInt(process.env.GRACEFUL_SHUTDOWN_DELAY_SECONDS ?? '10', 10) * 1000,
  gracefulShutdownTimeoutInMs:
    parseInt(process.env.GRACEFUL_SHUTDOWN_TIMEOUT_SECONDS ?? '45', 10) * 1000,
}
