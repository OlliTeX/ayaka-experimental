// Global augmentations the backend type-check needs. These mirror globals the
// frontend/runtime attaches at boot (window.metaAttributesCache) and the
// express session contract (req.user). Kept as a global script file (no
// import/export) so the interface/namespace declarations merge.
interface Window {
  metaAttributesCache: any;
}

declare namespace Express {
  interface Request {
    user?: any;
  }
}
