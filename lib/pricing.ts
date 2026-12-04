// The one place a booking's price is worked out — the server when it saves a booking (lib/actions.ts)
// and every figure the booking flow shows (vehicle cards, trip summary, review, mobile bar).
// Pure and dependency-free so it runs identically in the browser and on the server.
import { applyPromotion, computeDiscount } from "@/lib/fleet"
import type { PromoCode, ReturnTripDiscount, SitePromotion } from "@/lib/types"

type Promo = Pick<PromoCode, "discountType" | "discountValue">

export type LegPrice = {
  /** computeFare()'s fare for this leg's route, before any percentage discount. */
  baseFare: number
  /** Vehicle fare after every percentage discount (site promotion, then the return discount). */
  vehicleFare: number
  /** What the return-trip discount knocked off this leg's vehicle fare (0 on an outbound leg). */
  returnDiscountAmount: number
  addOnsTotal: number
  stopsTotal: number
  congestionCharge: number
  /** vehicleFare + add-ons + stops + congestion, before any promo code. */
  subtotal: number
  /** Promo-code discount, worked out on the subtotal. */
  discountAmount: number
  /** What this leg is charged — what the server saves as the booking's fare. */
  total: number
}

/**
 * Prices one leg: the site-wide promotion and (on a return leg) the return-trip discount stack on
 * the vehicle fare only; add-ons, stops and the congestion charge sit outside both; a promo code
 * then comes off the whole subtotal.
 */
export function priceLeg(input: {
  baseFare: number
  promotionPercent: number
  returnDiscountPercent?: number
  addOnsTotal?: number
  stopsTotal?: number
  congestionCharge?: number
  promo?: Promo | null
}): LegPrice {
  const { baseFare, promotionPercent, returnDiscountPercent = 0, addOnsTotal = 0, stopsTotal = 0, congestionCharge = 0, promo } = input
  const promotedFare = promotionPercent ? applyPromotion(baseFare, promotionPercent) : baseFare
  const vehicleFare = returnDiscountPercent ? applyPromotion(promotedFare, returnDiscountPercent) : promotedFare
  const subtotal = vehicleFare + addOnsTotal + stopsTotal + congestionCharge
  const discountAmount = promo ? computeDiscount(subtotal, promo) : 0
  return { baseFare, vehicleFare, returnDiscountAmount: promotedFare - vehicleFare, addOnsTotal, stopsTotal, congestionCharge, subtotal, discountAmount, total: Math.max(0, subtotal - discountAmount) }
}

export type PricingRules = { promotion: SitePromotion; returnDiscount: ReturnTripDiscount; pricePerStop: number }

/** The same rules with the site promotion and return discount switched off — the "was" price. */
export function withoutDiscounts(rules: PricingRules): PricingRules {
  return { ...rules, promotion: { ...rules.promotion, active: false }, returnDiscount: { ...rules.returnDiscount, active: false } }
}

export type JourneyPrice = { outbound: LegPrice; returnLeg: LegPrice | null; total: number }

/**
 * A whole booking: the outbound leg, plus the return leg when one is booked. Mirrors how the booking
 * is saved — the return leg is its own booking with no stops, no add-ons and no promo code (those
 * belong to the outbound journey only), and it gets the return-trip discount on top of the site
 * promotion. `total` is exactly what the customer pays across both legs.
 */
export function priceJourney(input: {
  rules: PricingRules
  outbound: { baseFare: number; addOnsTotal: number; stopCount: number; congestionCharge: number }
  returnLeg?: { baseFare: number; congestionCharge: number } | null
  promo?: Promo | null
}): JourneyPrice {
  const { rules, outbound, returnLeg, promo } = input
  const promotionPercent = rules.promotion.active ? rules.promotion.discountPercent : 0
  const outboundPrice = priceLeg({ baseFare: outbound.baseFare, promotionPercent, addOnsTotal: outbound.addOnsTotal, stopsTotal: outbound.stopCount * rules.pricePerStop, congestionCharge: outbound.congestionCharge, promo })
  const returnPrice = returnLeg ? priceLeg({ baseFare: returnLeg.baseFare, promotionPercent, returnDiscountPercent: rules.returnDiscount.active ? rules.returnDiscount.discountPercent : 0, congestionCharge: returnLeg.congestionCharge }) : null
  return { outbound: outboundPrice, returnLeg: returnPrice, total: outboundPrice.total + (returnPrice?.total ?? 0) }
}

/** The site-wide offer, worded the same on every page that advertises it. */
export function promotionLabel(percent: number): string {
  return `${percent}% off every booking`
}
