// Instance-statistics feature toggle for the develop stack.
// settings.dev-env.cjs merges every /etc/overleaf/settings.d/*.cjs file; the
// instance-stats module only renders its admin menu entry when
// Settings.instanceStats.enabled, and no module sets that from env itself, so
// this file is the develop-stack's switch for it.
module.exports = {
  instanceStats: {
    enabled: process.env.INSTANCE_STATS_ENABLED === 'true',
  },
}