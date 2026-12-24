const Settings = require('@overleaf/settings')
const logger = require('@overleaf/logger')
const { ProjectReferencesQueueProducer } = require('@overleaf/messaging')

/** @type {ProjectReferencesQueueProducer | undefined} */
let producer

function getProducer() {
  if (!producer) {
    producer = new ProjectReferencesQueueProducer({
      redis: Settings.redis.queues,
    })
  }
  return producer
}

/**
 * Reindexes a project whose bib file was edited. An installation without an
 * indexer, and any other doc, are left alone without a request to redis of any
 * kind.
 *
 * This runs on the update path, under the project lock, so it is not waited on
 * and it does not throw. A request lost to an error costs the project a stale
 * index until it is opened again, which repairs it.
 *
 * @param {string} projectId
 * @param {string} [pathname]
 */
function onDocUpdated(projectId, pathname) {
  if (!Settings.projectReferencesIndexEnabled || !pathname?.endsWith('.bib')) {
    return
  }
  getProducer()
    .queueIndex(projectId, 'edit')
    .catch(err => {
      logger.warn(
        { err, projectId, pathname },
        'failed to queue project references index'
      )
    })
}

module.exports = { onDocUpdated }
