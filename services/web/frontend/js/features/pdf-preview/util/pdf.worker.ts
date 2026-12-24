// Entry point for the pdf.js worker, so that polyfills run before pdf.js code.
import '@/utils/pdfjs-polyfills'
import 'pdfjs-dist/build/pdf.worker.mjs'
