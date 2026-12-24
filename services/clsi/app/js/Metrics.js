import { prom } from '@overleaf/metrics'

const COMPILE_TIME_BUCKETS = [
  0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 45, 60, 75, 90, 120, 150,
  180, 210, 240,
]

const MAX_RSS_BUCKETS = [
  0, 1, 10, 30, 50, 100, 200, 500, 1_000, 1_500, 2_000, 3_000, 5_000, 10_000,
  30_000, 50_000, 100_000,
].map(x => x * 1024 * 1024) // use megabyte size buckets

const compilesTotal = new prom.Counter({
  name: 'clsi_compiles_total',
  help: 'Number of compiles',
  labelNames: [
    'status',
    'engine',
    'compile',
    'group',
    'image',
    'draft',
    'stop_on_first_error',
    'passes',
    'type',
    'png2pdf',
  ],
})

const compileDurationSeconds = new prom.Histogram({
  name: 'clsi_compile_duration_seconds',
  help: 'Duration of the latexmkrc invocation',
  buckets: COMPILE_TIME_BUCKETS,
  labelNames: ['status', 'engine', 'compile', 'group', 'passes'],
})

const e2eCompileDurationSeconds = new prom.Histogram({
  name: 'clsi_e2e_compile_duration_seconds',
  help: 'Duration of the entire compile request in clsi (sync, wait to run, latexmk, output)',
  buckets: COMPILE_TIME_BUCKETS,
  labelNames: ['compile', 'group', 'compileFromHistory'],
})

const e2eCompileDurationClsiPerfSeconds = new prom.Gauge({
  name: 'clsi_e2e_compile_duration_clsi_perf_seconds',
  help: 'Duration of the entire compile request in clsi (sync, latexmk, output) for clsi-perf',
  labelNames: ['compile', 'variant'],
})

const waitToRunDurationSeconds = new prom.Histogram({
  name: 'clsi_wait_to_run_duration_seconds',
  help: 'Time a compile waits for a run slot',
  buckets: COMPILE_TIME_BUCKETS,
  labelNames: ['compile', 'group'],
})

const syncResourcesDurationSeconds = new prom.Histogram({
  name: 'clsi_sync_resources_duration_seconds',
  help: 'Time it takes to prepare files for a compile',
  buckets: [0.1, 0.25, 0.5, 0.75, 1, 2, 3, 5, 10, 15, 30, 45, 60],
  labelNames: ['type', 'compile', 'group'],
})

const processOutputFilesDurationSeconds = new prom.Histogram({
  name: 'clsi_process_output_files_duration_seconds',
  help: 'Time it takes to process output files of a compile',
  buckets: [0.1, 0.25, 0.5, 0.75, 1, 2, 3, 5, 7.5, 10],
  labelNames: ['compile', 'group'],
})

const latexmkRuleDurationSeconds = new prom.Histogram({
  name: 'clsi_latexmk_rule_duration_seconds',
  help: 'Duration of a latexmk rule execution',
  buckets: COMPILE_TIME_BUCKETS,
  labelNames: ['group', 'rule'],
})

const imageProcessingDurationSeconds = new prom.Histogram({
  name: 'clsi_image_processing_duration_seconds',
  help: 'Time spent processing images',
  buckets: COMPILE_TIME_BUCKETS,
  labelNames: ['group', 'type'],
})

const snapshotApplyAllDurationSeconds = new prom.Histogram({
  name: 'clsi_snapshot_applyAll_duration_seconds',
  help: 'Time spent applying snapshot changes',
  buckets: [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10],
  labelNames: ['group', 'source'],
})

const snapshotLoadEagerDurationSeconds = new prom.Histogram({
  name: 'clsi_snapshot_load_eager_duration_seconds',
  help: 'Time spent loading string blobs for snapshot',
  buckets: [0.01, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50],
  labelNames: ['group', 'source'],
})

const compileMaxRssBytes = new prom.Histogram({
  name: 'clsi_compile_max_rss_bytes',
  help: 'Maximum rss memory usage in bytes',
  buckets: MAX_RSS_BUCKETS,
  labelNames: ['engine', 'compile', 'group'],
})

const HEALTH_CHECK_REASONS = [
  'ok',
  'processTooOld',
  'diskCritical',
  'smokeTest',
]

const healthCheckStatus = new prom.Gauge({
  name: 'clsi_health_check_status',
  help: 'Outcome of the last health check, 1 for the current reason',
  labelNames: ['reason'],
})

function setHealthCheckStatus(reason) {
  for (const r of HEALTH_CHECK_REASONS) {
    healthCheckStatus.set({ reason: r }, r === reason ? 1 : 0)
  }
}

const lifespanTargetTimestampSeconds = new prom.Gauge({
  name: 'clsi_lifespan_target_timestamp_seconds',
  help: 'Time at which the health check starts failing with processTooOld',
})

function shouldSkipMetrics(request) {
  return ['clsi-perf', 'health-check', 'clsi-cache-template'].includes(
    request.metricsOpts.path
  )
}

export { COMPILE_TIME_BUCKETS }

export default {
  compilesTotal,
  compileDurationSeconds,
  compileMaxRssBytes,
  e2eCompileDurationSeconds,
  e2eCompileDurationClsiPerfSeconds,
  syncResourcesDurationSeconds,
  waitToRunDurationSeconds,
  processOutputFilesDurationSeconds,
  latexmkRuleDurationSeconds,
  imageProcessingDurationSeconds,
  snapshotApplyAllDurationSeconds,
  snapshotLoadEagerDurationSeconds,
  lifespanTargetTimestampSeconds,
  setHealthCheckStatus,
  shouldSkipMetrics,
}
