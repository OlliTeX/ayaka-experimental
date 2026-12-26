const Path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')

const isSpotInstance = process.env.PREEMPTIBLE === 'TRUE'
const CLSI_SERVER_ID = os.hostname().replace(/-ctr$/, '')

module.exports = {
  compileSizeLimit: process.env.COMPILE_SIZE_LIMIT || '7mb',

  processLifespanLimitMs:
    parseInt(process.env.PROCESS_LIFE_SPAN_LIMIT_MS) || 60 * 60 * 24 * 1000 * 2,

  catchErrors: process.env.CATCH_ERRORS === 'true',

  path: {
    compilesDir:
      process.env.CLSI_COMPILES_PATH || Path.resolve(__dirname, '../compiles'),
    outputDir:
      process.env.CLSI_OUTPUT_PATH || Path.resolve(__dirname, '../output'),
    clsiCacheDir:
      process.env.CLSI_CACHE_PATH || Path.resolve(__dirname, '../cache'),
    uploadFolder:
      process.env.CLSI_UPLOAD_PATH || Path.resolve(__dirname, '../uploads'),
    synctexBaseDir(projectId) {
      return Path.join(this.compilesDir, projectId)
    },
  },

  conversionTimeoutSeconds:
    parseInt(process.env.CLSI_CONVERSION_TIMEOUT_SECONDS, 10) || 60,
  pandocImage: process.env.PANDOC_IMAGE || 'quay.io/sharelatex/pandoc:cac1ff5',
  enablePandocConversions: process.env.ENABLE_PANDOC_CONVERSIONS === 'true',
  pdftocairoImage:
    process.env.PDFTOCAIRO_IMAGE || 'quay.io/sharelatex/pdftocairo:24.02',
  enablePdfConversions: process.env.ENABLE_PDF_CONVERSIONS === 'true',
  png2pdfImage:
    process.env.PNG2PDF_IMAGE || 'quay.io/sharelatex/png2pdf:2026-06-24',
  enablePng2pdfConversions: process.env.ENABLE_PNG2PDF_CONVERSIONS === 'true',
  png2pdfMinFileSizeBytes:
    parseInt(process.env.PNG2PDF_MIN_FILE_SIZE_BYTES, 10) || 1024 * 1024,
  maxUploadSize: 50 * 1024 * 1024,
  preciousFilePattern: process.env.PRECIOUS_FILE_PATTERN || '',
  // compile pipeline modules (app/js/Modules.js): names in modules/.
  // Not moduleImportSequence: Server Pro shares one settings file between
  // services, and that key holds web module names.
  clsiModules: process.env.CLSI_MODULES
    ? process.env.CLSI_MODULES.split(' ')
    : [],

  internal: {
    clsi: {
      port: 3013,
      host: process.env.LISTEN_ADDRESS || '127.0.0.1',
    },

    load_balancer_agent: {
      report_load: process.env.LOAD_BALANCER_AGENT_REPORT_LOAD !== 'false',
      load_port: 3048,
      local_port: 3049,
      allow_maintenance:
        (
          process.env.LOAD_BALANCER_AGENT_ALLOW_MAINTENANCE ?? ''
        ).toLowerCase() !== 'false',
      // The weight that an idle clsi offers to HAProxy, in percent of the
      // server weight in clsi-lb.
      max_weight:
        parseInt(process.env.LOAD_BALANCER_AGENT_MAX_WEIGHT, 10) || 100,
    },
  },
  apis: {
    clsi: {
      // Internal requests (used by tests only at the time of writing).
      url: `http://${process.env.CLSI_HOST || '127.0.0.1'}:3013`,
      // External url prefix for output files, e.g. for requests via load-balancers.
      outputUrlPrefix: `${process.env.ZONE ? `/zone/${process.env.ZONE}` : ''}`,
      clsiServerId: process.env.CLSI_SERVER_ID || CLSI_SERVER_ID,
      instanceType: process.env.INSTANCE_TYPE,
      zone: process.env.ZONE,
      isSpotInstance,

      downloadHost: process.env.DOWNLOAD_HOST || 'http://localhost:8080',
    },
    clsiPerf: {
      host: `${process.env.CLSI_PERF_HOST || '127.0.0.1'}:${
        process.env.CLSI_PERF_PORT || '3043'
      }`,
    },
    clsiCache: {
      enabled: !!process.env.CLSI_CACHE_INSTANCES,
      shards: JSON.parse(process.env.CLSI_CACHE_INSTANCES || '[]').filter(
        ({ zone, readOnly }) => zone === process.env.ZONE && !readOnly
      ),
      currentShards: parseInt(process.env.CLSI_CACHE_CURRENT_SHARDS, 10),
      desiredShards: parseInt(process.env.CLSI_CACHE_DESIRED_SHARDS, 10),
      reshardFrom: new Date(process.env.CLSI_CACHE_RESHARD_FROM),
      reshardUntil: new Date(process.env.CLSI_CACHE_RESHARD_UNTIL),
    },
    filestore: {
      url:
        process.env.FILESTORE_DOMAIN_OVERRIDE ||
        `http://${process.env.FILESTORE_HOST || '127.0.0.1'}:3009`,
    },
  },

  smokeTest: process.env.SMOKE_TEST || false,
  // How long an async compile waits for its build before it answers pending.
  // A build done by then answers the compile, sparing the editor the waits.
  asyncCompileInitialWaitMs:
    parseInt(process.env.ASYNC_COMPILE_INITIAL_WAIT_MS, 10) || 0,
  diskCleanup: {
    // The load agent slows down new assignments below this much free disk.
    // Stay at it, accepting brief dips below, and use the rest of the disk for
    // compiles.
    targetFreePercent:
      parseInt(process.env.DISK_CLEANUP_TARGET_FREE_PERCENT, 10) || 10,
    // Below this much free disk, stop accepting compiles and fail the health
    // check.
    criticalFreePercent:
      parseInt(process.env.DISK_CLEANUP_CRITICAL_FREE_PERCENT, 10) || 3,
    // Pause between two rounds of the cleanup, see runRound.
    intervalMs: parseInt(process.env.DISK_CLEANUP_INTERVAL_MS, 10) || 10_000,
    // Expire compiles unused for longer than this.
    compileMaxAgeMs: 24 * 60 * 60 * 1000,
    // Expire output builds older than this.
    outputMaxAgeMs: 90 * 60 * 1000,
    // Slow down the IO of the disk crawl at startup. In SaaS production, clsi
    // starts on an empty disk. Elsewhere, the disk may be slow and serve the
    // rest of the instance too.
    // At 200 IOPS, 20k compile dirs, 20k cache dirs and 10k output dirs take
    // ~4 min, at ~1 operation each.
    startUpCrawlerIOPS:
      parseInt(process.env.START_UP_DISK_CRAWLER_IOPS, 10) || 200,
  },
  parallelFileDownloads:
    parseInt(process.env.FILESTORE_PARALLEL_FILE_DOWNLOADS, 10) || 1,
  // downloads at once across all syncs, see DownloadLimit
  maxConcurrentDownloads:
    parseInt(process.env.MAX_CONCURRENT_DOWNLOADS, 10) || 50,
  filestoreDomainOveride: process.env.FILESTORE_DOMAIN_OVERRIDE,
  texliveImageNameOveride: process.env.TEX_LIVE_IMAGE_NAME_OVERRIDE,
  texliveOpenoutAny: process.env.TEXLIVE_OPENOUT_ANY,
  texliveMaxPrintLine: process.env.TEXLIVE_MAX_PRINT_LINE,
  enablePdfCaching: process.env.ENABLE_PDF_CACHING === 'true',
  enablePdfCachingDark: process.env.ENABLE_PDF_CACHING_DARK === 'true',
  pdfCachingMinChunkSize:
    parseInt(process.env.PDF_CACHING_MIN_CHUNK_SIZE, 10) || 1024,
  pdfCachingMaxProcessingTime:
    parseInt(process.env.PDF_CACHING_MAX_PROCESSING_TIME, 10) || 10 * 1000,
  pdfCachingEnableWorkerPool:
    process.env.PDF_CACHING_ENABLE_WORKER_POOL === 'true',
  pdfCachingWorkerPoolSize:
    parseInt(process.env.PDF_CACHING_WORKER_POOL_SIZE, 10) || 4,
  pdfCachingWorkerPoolBackLogLimit:
    parseInt(process.env.PDF_CACHING_WORKER_POOL_BACK_LOG_LIMIT, 10) || 40,
  // Compiles that run at once, 1.5 per CPU. Past it, a compile writes its files
  // and waits to run.
  compileConcurrencyLimit:
    parseInt(process.env.COMPILE_CONCURRENCY_LIMIT, 10) ||
    Math.ceil(
      (parseFloat(process.env.COMPILE_CONCURRENCY_LIMIT_PER_CPU) || 1.5) *
        os.availableParallelism()
    ),
  // Compiles that sync, wait to run or run at once, 10 per CPU; past it, all
  // are turned away.
  compileOverloadLimit:
    parseInt(process.env.COMPILE_OVERLOAD_LIMIT, 10) ||
    Math.ceil(
      (parseFloat(process.env.COMPILE_OVERLOAD_LIMIT_PER_CPU) || 10) *
        os.availableParallelism()
    ),

  // The boot disk's provisioned IOPS, from the VM's startup script; exported
  // as clsi_host_disk_iops_limit next to the disk operations.
  diskIopsLimit: parseInt(process.env.DISK_IOPS_LIMIT, 10) || null,

  // compiles with a peak RSS above this are logged individually
  maxRssLogThresholdBytes:
    parseInt(process.env.CLSI_MAX_RSS_LOG_THRESHOLD_BYTES, 10) ||
    2 * 1024 * 1024 * 1024,
  performanceLogSamplingPercentage:
    parseFloat(process.env.CLSI_PERFORMANCE_LOG_SAMPLING, 10) || 0,
}

if (process.env.ALLOWED_COMPILE_GROUPS) {
  try {
    module.exports.allowedCompileGroups =
      process.env.ALLOWED_COMPILE_GROUPS.split(' ')
  } catch (error) {
    console.error(error, 'could not apply allowed compile group setting')
    process.exit(1)
  }
}

// Enforced since 2026-12-23 (owner item F): sandboxed compiles are the ONLY
// compile mode; the former DOCKER_RUNNER / SANDBOXED_COMPILES env gate is
// gone so no deployment can disable it.
const SANDBOXED_COMPILES_ENABLED = true
if (SANDBOXED_COMPILES_ENABLED) {
  if (
    !fs.existsSync(Path.join(__dirname, '..', 'app', 'js', 'DockerRunner.mjs'))
  ) {
    console.error(
      'Sandboxed compiles are only available with Overleaf Server Pro. Compare Server Pro with Community Edition here: https://docs.overleaf.com/on-premises/welcome/server-pro-vs.-community-edition'
    )
    process.exit(1)
  }

  module.exports.clsi = {
    dockerRunner: true,
    docker: {
      runtime: process.env.DOCKER_RUNTIME,
      image:
        process.env.TEXLIVE_IMAGE ||
        process.env.TEX_LIVE_DOCKER_IMAGE ||
        // Fork default: our own 2026 family (server-ce/Makefile texlive-2026
        // tags ollitex/ayaka-experimental-texlive:<year>.1-png2pdf). The
        // upstream quay.io 2017.1 default would pull a stale image on any
        // deployment that does not set TEXLIVE_IMAGE from .env.
        'ollitex/ayaka-experimental-texlive:2026.1-png2pdf',
      env: {
        HOME: '/tmp',
        CLSI: 1,
      },
      socketPath: '/var/run/docker.sock',
      // Empty default = image default user (root), which can write the
      // CLSI-owned compiles bind mount in every deployment. Force a named
      // sandbox user only via TEXLIVE_IMAGE_USER when its uid is arranged
      // to match the CLSI-owned dirs (see DockerRunner.mjs comment).
      user: process.env.TEXLIVE_IMAGE_USER || '',
      memoryLimitBytes:
        parseInt(process.env.COMPILE_MEMORY_LIMIT_BYTES, 10) ||
        10 * 1024 * 1024 * 1024, // 10 GiB
    },
    optimiseInDocker: true,
    expireProjectAfterIdleMs: 24 * 60 * 60 * 1000,
    checkProjectsIntervalMs: 10 * 60 * 1000,
  }

  try {
    // Override individual docker settings using path-based keys, e.g.:
    // compileGroupDockerConfigs = {
    //    priority: { 'HostConfig.CpuShares': 100 }
    //    beta: { 'dotted.path.here', 'value'}
    // }
    const compileGroupConfig = JSON.parse(
      process.env.COMPILE_GROUP_DOCKER_CONFIGS || '{}'
    )
    // Automatically clean up wordcount and synctex containers
    const defaultCompileGroupConfig = {
      wordcount: { 'HostConfig.AutoRemove': true },
      synctex: { 'HostConfig.AutoRemove': true },
      'synctex-output': { 'HostConfig.AutoRemove': true },
      conversions: { 'HostConfig.AutoRemove': true },
      // The png2pdf image is built FROM scratch and has no 'tex' user, so run
      // it as the same uid/gid as this clsi process, which owns the cache files
      // it converts in place.
      png2pdf: {
        'HostConfig.AutoRemove': true,
        User: `${process.getuid()}:${process.getgid()}`,
      },
    }
    module.exports.clsi.docker.compileGroupConfig = Object.assign(
      defaultCompileGroupConfig,
      compileGroupConfig
    )
  } catch (error) {
    console.error(error, 'could not apply compile group docker configs')
    process.exit(1)
  }

  let seccompProfilePath
  try {
    seccompProfilePath = Path.resolve(__dirname, '../seccomp/clsi-profile.json')
    module.exports.clsi.docker.seccomp_profile =
      process.env.SECCOMP_PROFILE ||
      JSON.stringify(
        JSON.parse(require('node:fs').readFileSync(seccompProfilePath))
      )
  } catch (error) {
    console.error(
      error,
      `could not load seccomp profile from ${seccompProfilePath}`
    )
    process.exit(1)
  }

  if (process.env.APPARMOR_PROFILE) {
    try {
      module.exports.clsi.docker.apparmor_profile = process.env.APPARMOR_PROFILE
    } catch (error) {
      console.error(error, 'could not apply apparmor profile setting')
      process.exit(1)
    }
  }

  if (process.env.NEW_APPARMOR_PROFILE) {
    try {
      module.exports.clsi.docker.new_apparmor_profile =
        process.env.NEW_APPARMOR_PROFILE
    } catch (error) {
      console.error(error, 'could not apply new apparmor profile setting')
      process.exit(1)
    }
  }

  if (process.env.ALLOWED_IMAGES) {
    try {
      module.exports.clsi.docker.allowedImages =
        process.env.ALLOWED_IMAGES.split(' ')
    } catch (error) {
      console.error(error, 'could not apply allowed images setting')
      process.exit(1)
    }
  }

  if (process.env.LATEXMK_COMMAND_PREFIX) {
    try {
      module.exports.clsi.latexmkCommandPrefix =
        process.env.LATEXMK_COMMAND_PREFIX.split(' ')
    } catch (error) {
      console.error(error, 'could not apply latexmkCommandPrefix setting')
      process.exit(1)
    }
  }

  module.exports.path.synctexBaseDir = () => '/compile'

  module.exports.path.sandboxedCompilesHostDirCompiles =
    process.env.SANDBOXED_COMPILES_HOST_DIR_COMPILES ||
    process.env.SANDBOXED_COMPILES_HOST_DIR ||
    process.env.COMPILES_HOST_DIR
  if (!module.exports.path.sandboxedCompilesHostDirCompiles) {
    throw new Error(
      'SANDBOXED_COMPILES enabled, but none of SANDBOXED_COMPILES_HOST_DIR, SANDBOXED_COMPILES_HOST_DIR_COMPILES or COMPILES_HOST_DIR is set (set SANDBOXED_COMPILES_HOST_DIR for split-topology deployments)'
    )
  }

  // Host path of the clsi cache dir, so that the png2pdf conversion container
  // (a sibling container started via the docker socket) can bind-mount a
  // project's cache dir and convert downloaded PNGs in place.
  module.exports.path.sandboxedCompilesHostDirCache =
    process.env.SANDBOXED_COMPILES_HOST_DIR_CACHE

  module.exports.path.sandboxedCompilesHostDirOutput =
    process.env.SANDBOXED_COMPILES_HOST_DIR_OUTPUT ||
    process.env.OUTPUT_HOST_DIR
  if (!module.exports.path.sandboxedCompilesHostDirOutput) {
    // TODO(das7pad): Enforce in a future major version of Server Pro.
    // throw new Error(
    //   'SANDBOXED_COMPILES enabled, but SANDBOXED_COMPILES_HOST_DIR_OUTPUT not set'
    // )
  }
}
