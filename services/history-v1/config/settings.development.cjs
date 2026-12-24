module.exports = {
  databaseUrl: 'postgres://postgres:postgres@postgres/write_latex_dev',
  persistor: {
    gcs: {
      unsignedUrls: true,
    },
  },
  backupStore: {
    chunksBucket: 'overleaf-development-history-chunks',
    deksBucket: 'overleaf-development-history-deks',
    globalBlobsBucket: 'overleaf-development-history-global-blobs',
    projectBlobsBucket: 'overleaf-development-history-project-blobs',
  },
  backupPersistor: {
    keyEncryptionKeys:
      '[{"key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","salt":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}]',
    s3SSEC: {
      ca: ['/certs/public.crt'],
    },
  },
  basicHttpAuth: {
    password: 'password',
  },
  jwtAuth: {
    key: 'secureKey',
    algorithm: 'HS256',
  },
}
