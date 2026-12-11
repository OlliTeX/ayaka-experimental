import 'express'

declare module 'express' {
   
  interface Response {
    // Set per-request by the addSetContentDisposition middleware in
    // app/src/infrastructure/ExpressLocals.mjs (web/private-api/public-api routers only).
    setContentDisposition(
      type: 'attachment' | 'inline',
      opts: { filename: string }
    ): void
  }
}
