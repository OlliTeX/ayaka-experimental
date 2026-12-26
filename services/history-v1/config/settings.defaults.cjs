const {
  DEFAULT_TEXT_EXTENSIONS,
  DEFAULT_EDITABLE_FILENAMES,
} = require('@overleaf/editor-core/lib/text_file_defaults')

module.exports = {
  databaseUrl: process.env.HISTORY_CONNECTION_STRING,
  databaseUrlReadOnly: process.env.HISTORY_FOLLOWER_CONNECTION_STRING,
  herokuDatabaseUrl: process.env.DATABASE_URL,
  databasePoolMin: parseInt(process.env.DATABASE_POOL_MIN || '2', 10),
  databasePoolMax: parseInt(process.env.DATABASE_POOL_MAX || '10', 10),
  persistor: {
    backend: process.env.PERSISTOR_BACKEND || 's3',
    // filestore's blob routes read project blobs/chunks with
    // useSubdirectories=true (keys are nested prefixes, e.g.
    // <format(projectId)>/<hash-slice>/<hash>), and FSPersistor#sendStream
    // ignores per-call opts -- it only consults this construction-time
    // setting. Without useSubdirectories:true the fs backend flattens '/'
    // to '_' on write while the read path expects real subdirectories,
    // so every blob GET 404s (e.g. uploaded images missing at compile).
    useSubdirectories: true,
    s3: {
      key: process.env.AWS_ACCESS_KEY_ID,
      secret: process.env.AWS_SECRET_ACCESS_KEY,
      endpoint: process.env.AWS_S3_ENDPOINT,
      pathStyle: process.env.AWS_S3_PATH_STYLE === 'true',
      signedUrlExpiryInMs: 1800000,
      maxRetries: parseInt(process.env.S3_MAX_RETRIES || '1', 10),
      httpOptions: {
        timeout: parseInt(process.env.S3_TIMEOUT || '8000', 10),
      },
    },
    gcs: {
      signedUrlExpiryInMs: 1800000,
      deleteConcurrency: 50,
      deletedBucketSuffix: process.env.GCS_DELETED_BUCKET_SUFFIX,
      unlockBeforeDelete: process.env.GCS_UNLOCK_BEFORE_DELETE === 'true',
      endpoint: {
        apiEndpoint: process.env.GCS_API_ENDPOINT,
        projectId: process.env.GCS_PROJECT_ID,
      },
      retryOptions: {
        maxRetries: process.env.GCS_MAX_RETRIES
          ? parseInt(process.env.GCS_MAX_RETRIES, 10)
          : undefined,
        idempotencyStrategy: process.env.GCS_IDEMPOTENCY_STRATEGY,
      },
    },
    fallback: {
      backend: process.env.PERSISTOR_FALLBACK_BACKEND,
      buckets: process.env.PERSISTOR_BUCKET_MAPPING
        ? JSON.parse(process.env.PERSISTOR_BUCKET_MAPPING)
        : undefined,
    },
  },
  backupPersistor: {
    backend: 's3SSEC',
    keyEncryptionKeys: process.env.BACKUP_KEY_ENCRYPTION_KEYS,
    s3SSEC: {
      key: process.env.AWS_ACCESS_KEY_ID,
      secret: process.env.AWS_SECRET_ACCESS_KEY,
      endpoint: process.env.AWS_S3_ENDPOINT,
      pathStyle: process.env.AWS_S3_PATH_STYLE === 'true',
      maxRetries: parseInt(process.env.BACKUP_S3_MAX_RETRIES || '1', 10),
      httpOptions: {
        timeout: parseInt(process.env.BACKUP_S3_TIMEOUT || '120000', 10),
      },
    },
  },
  blobStore: {
    globalBucket: process.env.OVERLEAF_EDITOR_BLOBS_BUCKET,
    projectBucket: process.env.OVERLEAF_EDITOR_PROJECT_BLOBS_BUCKET,
  },
  chunkStore: {
    historyStoreConcurrency: parseInt(
      process.env.HISTORY_STORE_CONCURRENCY || '4',
      10
    ),
    bucket: process.env.OVERLEAF_EDITOR_CHUNKS_BUCKET,
  },
  zipStore: {
    bucket: process.env.OVERLEAF_EDITOR_ZIPS_BUCKET,
    zipTimeoutMs: parseInt(
      process.env.ZIP_STORE_ZIP_TIMEOUT_MS || '360000',
      10
    ),
  },
  backupStore: process.env.BACKUP_OVERLEAF_EDITOR_CHUNKS_BUCKET
    ? {
        chunksBucket: process.env.BACKUP_OVERLEAF_EDITOR_CHUNKS_BUCKET,
        deksBucket: process.env.BACKUP_OVERLEAF_EDITOR_DEKS_BUCKET,
        globalBlobsBucket:
          process.env.BACKUP_OVERLEAF_EDITOR_GLOBAL_BLOBS_BUCKET,
        projectBlobsBucket:
          process.env.BACKUP_OVERLEAF_EDITOR_PROJECT_BLOBS_BUCKET,
      }
    : undefined,
  healthCheckBlobs: process.env.HEALTH_CHECK_BLOBS
    ? JSON.parse(process.env.HEALTH_CHECK_BLOBS)
    : undefined,
  healthCheckProjects: process.env.HEALTH_CHECK_PROJECTS
    ? JSON.parse(process.env.HEALTH_CHECK_PROJECTS)
    : undefined,
  backupRPOInMS: parseInt(process.env.BACKUP_RPO_IN_MS || '3600000', 10),
  minSoftDeletionPeriodDays: parseInt(
    process.env.MIN_SOFT_DELETION_PERIOD_DAYS || '90',
    10
  ),
  maxDeleteKeys: 1000,
  hasProjectsWithoutHistory: false,
  mongo: {
    url:
      process.env.MONGO_CONNECTION_STRING ||
      `mongodb://${process.env.MONGO_HOST || '127.0.0.1'}/sharelatex`,
  },
  basicHttpAuth: {
    password: process.env.STAGING_PASSWORD,
    oldPassword: process.env.BASIC_HTTP_AUTH_OLD_PASSWORD,
  },
  jwtAuth: {
    key: process.env.OT_JWT_AUTH_KEY,
    oldKey: process.env.OT_JWT_AUTH_OLD_KEY,
    algorithm: process.env.OT_JWT_AUTH_ALG,
  },
  maxFileUploadSize:
    parseInt(process.env.MAX_FILE_UPLOAD_SIZE, 10) || 50 * 1024 * 1024,
  httpsOnly: process.env.HTTPS_ONLY === 'true',
  httpRequestTimeout: parseInt(
    process.env.HTTP_REQUEST_TIMEOUT || '300000',
    10
  ),
  gracefulShutdownDelaySeconds: parseInt(
    process.env.GRACEFUL_SHUTDOWN_DELAY_SECONDS || '35',
    10
  ),
  gracefulShutdownTimeoutSeconds: parseInt(
    process.env.GRACEFUL_SHUTDOWN_TIMEOUT_SECONDS || '15',
    10
  ),
  historyBufferLevel: process.env.HISTORY_BUFFER_LEVEL
    ? parseInt(process.env.HISTORY_BUFFER_LEVEL, 10)
    : undefined,
  forcePersistBuffer: process.env.FORCE_PERSIST_BUFFER === 'true',
  nextHistoryBufferLevel: process.env.NEXT_HISTORY_BUFFER_LEVEL
    ? parseInt(process.env.NEXT_HISTORY_BUFFER_LEVEL, 10)
    : undefined,
  nextHistoryBufferLevelRolloutPercentage: process.env
    .NEXT_HISTORY_BUFFER_LEVEL_ROLLOUT_PERCENTAGE
    ? parseInt(process.env.NEXT_HISTORY_BUFFER_LEVEL_ROLLOUT_PERCENTAGE, 10)
    : undefined,
  redis: {
    queue: {
      host: process.env.QUEUES_REDIS_HOST,
      password: process.env.QUEUES_REDIS_PASSWORD,
      port: process.env.QUEUES_REDIS_PORT
        ? parseInt(process.env.QUEUES_REDIS_PORT, 10)
        : undefined,
    },
    history: {
      host: process.env.HISTORY_REDIS_HOST,
      password: process.env.HISTORY_REDIS_PASSWORD,
      port: process.env.HISTORY_REDIS_PORT
        ? parseInt(process.env.HISTORY_REDIS_PORT, 10)
        : undefined,
    },
    lock: {
      host: process.env.REDIS_HOST,
      password: process.env.REDIS_PASSWORD,
      port: process.env.REDIS_PORT
        ? parseInt(process.env.REDIS_PORT, 10)
        : undefined,
    },
    pubsub: {
      host: process.env.PUBSUB_REDIS_HOST,
      password: process.env.PUBSUB_REDIS_PASSWORD,
      port: process.env.PUBSUB_REDIS_PORT
        ? parseInt(process.env.PUBSUB_REDIS_PORT, 10)
        : undefined,
    },
  },
  publishOnIndividualChannels:
    process.env.PUBLISH_ON_INDIVIDUAL_CHANNELS === 'true',
  projectReferencesIndexEnabled:
    process.env.PROJECT_REFERENCES_INDEX_ENABLED === 'true',
  projectHistory: {
    host: process.env.PROJECT_HISTORY_HOST,
    port: parseInt(process.env.PROJECT_HISTORY_PORT || '3054', 10),
  },
  apis: {
    web: {
      url: `http://${
        process.env.WEB_API_HOST || process.env.WEB_HOST || '127.0.0.1'
      }:${process.env.WEB_API_PORT || process.env.WEB_PORT || 3000}`,
      user: process.env.WEB_API_USER || 'overleaf',
      pass: process.env.WEB_API_PASSWORD || 'password',
    },
  },
  textExtensions: DEFAULT_TEXT_EXTENSIONS.concat(
    process.env.ADDITIONAL_TEXT_EXTENSIONS
      ? process.env.ADDITIONAL_TEXT_EXTENSIONS.split(',').map(ext => ext.trim())
      : []
  ),
  editableFilenames: DEFAULT_EDITABLE_FILENAMES.slice(),
  max_doc_length: 2 * 1024 * 1024, // 2mb
}
