export type Chunk = {
  start: number
  end: number
}

export type PrefetchedChunk<ChunkType extends Chunk> = ChunkType & {
  buffer: Uint8Array
}

export type PDFRange<ObjectIdType = Uint8Array | string> = Chunk & {
  objectId: ObjectIdType
  hash: string
  size: number
  totalUsage: number
}

type OutputFileBase = {
  path: string
  url: string
  type: string
  build: string
  downloadURL: string

  // assigned by buildFileList in frontend
  main?: boolean
}

type PDFFileBase = OutputFileBase & {
  clsiCacheShard: string
  contentId: string
  editorId: string
  pdfDownloadUrl: string
  pdfUrl: string
  rootDocId?: string | null
  size: number
  startXRefTable?: number
  // from the options of the compile that built it, see usePdfDownload
  downloadId?: string
}

export type PDFFile = PDFFileBase & {
  createdAt?: string
  ranges: PDFRange<string>[]
  prefetched?: PrefetchedChunk<PDFRange<Uint8Array>>[]
}

export type ProcessedPDFFile = PDFFileBase & {
  preprocessed: true
  createdAt: Date
  prefetched: PrefetchedChunk<PDFRange<Uint8Array>>[]
  ranges: PDFRange<Uint8Array>[]
}

// This type is a little bit of a hack to work around the fact that we mutate
// the PDFFile object directly when processed into a ProcessedPDFFile
export type PartiallyProcessedPDFFile = PDFFileBase & {
  preprocessed?: boolean
  createdAt?: Date | string
  prefetched?: PrefetchedChunk<PDFRange<Uint8Array>>[]
  ranges: PDFRange<Uint8Array>[] | PDFRange<string>[]
}

export type CompileOutputFile = OutputFileBase | PDFFile

export type CompileResponseData = {
  fromCache?: boolean
  status: string
  buildId?: string
  outputFiles: CompileOutputFile[]
  compileGroup?: string
  compileBackendClass?: string
  clsiServerId?: string
  clsiCacheShard?: string
  pdfDownloadDomain?: string
  pdfCachingMinChunkSize: number
  validationProblems: any
  stats?: Record<string, number>
  timings?: Record<string, number>
  outputFilesArchive?: CompileOutputFile
  // of a pending build: changes with the state of the build
  stateVersion?: number

  // assigned on response body by DocumentCompiler in frontend
  rootDocId?: string | null
  options: CompileOptions
}

export type CompileModeSetting = 'page' | 'document' | 'unavailable'

export type CompileTrigger =
  | 'button'
  | 'shortcut'
  | 'whole-document-button'
  | 'auto-compile'
  | 'scroll'
  | 'reference-update'
  | 'clear-cache-recompile'
  | 'initial'
  | 'download'

// Options the client sends to web, and which DocumentCompiler attaches to a
// live compile response.
export type CompileOptions = {
  draft?: boolean
  optimizedCompiles?: boolean
  stopOnFirstError?: boolean
  // VOR ("visually observable region") compiles, see
  // features/pdf-preview/hooks/use-vor-compile: a VOR-enabled client marks
  // all its compiles (vor), asks for the document only up to a page
  // (vorEndPage) and reports the first page shown in the viewer, for a
  // checkpoint just before it (vorViewPage)
  vor?: boolean
  vorEndPage?: number
  vorViewPage?: number
  // false for a whole document compile in the experiment: no checkpointing
  checkpointing?: boolean
  isAutoCompileOnLoad?: boolean
  isAutoCompileOnChange?: boolean
  isManualCompile?: boolean
  compileModeSetting?: CompileModeSetting
  compileTrigger?: CompileTrigger
  // ties the PDF this compile builds to the download that asked for it
  downloadId?: string
  rootResourcePath?: string
  imageName?: string
  compiler?: string
}

export type VorCompileOptions = Pick<
  CompileOptions,
  'vor' | 'vorEndPage' | 'vorViewPage' | 'checkpointing' | 'compileModeSetting'
>
// options sent to CLSI from web.
export type CachedBuildOptions = {
  compiler?: string
  draft?: boolean
  png2pdf?: boolean
  enableCheckpoint?: boolean
  imageName?: string
  rootResourcePath?: string
  stopOnFirstError?: boolean
  vorEndPage?: number
}

// One compile, for announcing it: `compiling` from when it starts, then its
// outcome once the response and its logs are in
export type CompileResult = {
  status: string
  isAutoCompileOnChange: boolean
  errors?: number
  warnings?: number
}

export type CachedBuildResponseData = Omit<CompileResponseData, 'options'> & {
  options: CachedBuildOptions
}
