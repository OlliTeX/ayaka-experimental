// @ts-check

/**
 * Payment record shape consumed by the subscription feature layers (e.g.
 * CustomerIo plan helpers). The concrete payment-provider integration lives
 * outside this community tree; only the record shape is required here so that
 * `import('…/PaymentService.mjs').PaymentRecord` resolves for type-checking.
 *
 * @typedef {Object} PaymentRecord
 * @property {{
 *   state?: string,
 *   periodEnd?: Date | number | string,
 *   addOns?: Array<{ code: string }>,
 *   planCode?: string
 * }} [subscription]
 */

export {}