// A new annual plan at a discount, offered to a subscriber after they confirm
// cancellation. Taking it switches them now, crediting the rest of their term.
export type RetentionOffer = {
  discountPercent: number
  planCode: string
  planName: string
  // before tax and discount
  annualPrice: number
}

export type RetentionOfferResponse = {
  offer: RetentionOffer | null
}

export type RetentionOfferChargeLine = {
  description: string
  amount: number
}
