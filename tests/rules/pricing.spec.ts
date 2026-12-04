import { expect, test } from "@playwright/test"
import { priceJourney, priceLeg, promotionLabel, withoutDiscounts, type PricingRules } from "@/lib/pricing"
import { isReturnAfterPickup } from "@/lib/datetime"

const rules: PricingRules = {
  promotion: { active: true, discountPercent: 25, updatedAt: "" },
  returnDiscount: { active: true, discountPercent: 5, updatedAt: "" },
  pricePerStop: 10,
}

test("an outbound leg: promotion on the vehicle fare only, then stops, add-ons and congestion on top", () => {
  // £100 fare → £75 after 25% off; + £10 stop + £15 VIP + £20 bouquet + £0 child seat + £15 congestion.
  const leg = priceLeg({ baseFare: 100, promotionPercent: 25, addOnsTotal: 35, stopsTotal: 10, congestionCharge: 15 })
  expect(leg.vehicleFare).toBe(75)
  expect(leg.subtotal).toBe(135)
  expect(leg.total).toBe(135)
})

test("a promo code comes off the whole outbound subtotal", () => {
  const leg = priceLeg({ baseFare: 100, promotionPercent: 25, addOnsTotal: 15, stopsTotal: 10, promo: { discountType: "percent", discountValue: 10 } })
  expect(leg.subtotal).toBe(100)
  expect(leg.discountAmount).toBe(10)
  expect(leg.total).toBe(90)
})

test("a return booking: the return leg stacks the return discount, and carries no stops, add-ons or promo", () => {
  const journey = priceJourney({
    rules,
    outbound: { baseFare: 100, addOnsTotal: 35, stopCount: 2, congestionCharge: 0 },
    returnLeg: { baseFare: 96, congestionCharge: 15 },
    promo: { discountType: "fixed", discountValue: 5 },
  })
  // Outbound: 75 + 35 + 20 = 130, minus £5 promo = 125.
  expect(journey.outbound.total).toBe(125)
  // Return: 96 → 72 (25% off) → 68 (5% off, rounded) + 15 congestion = 83.
  expect(journey.returnLeg).toMatchObject({ vehicleFare: 68, returnDiscountAmount: 4, stopsTotal: 0, addOnsTotal: 0, discountAmount: 0, total: 83 })
  expect(journey.total).toBe(208)
})

test("one-way has no return leg, and the 'was' price drops both offers", () => {
  const oneWay = priceJourney({ rules, outbound: { baseFare: 100, addOnsTotal: 0, stopCount: 0, congestionCharge: 0 } })
  expect(oneWay.returnLeg).toBeNull()
  expect(oneWay.total).toBe(75)
  const before = priceJourney({ rules: withoutDiscounts(rules), outbound: { baseFare: 100, addOnsTotal: 0, stopCount: 0, congestionCharge: 0 }, returnLeg: { baseFare: 96, congestionCharge: 0 } })
  expect(before.total).toBe(196)
})

test("the offer is worded the same everywhere", () => {
  expect(promotionLabel(25)).toBe("25% off every booking")
})

test("a return pickup must be strictly after the outbound pickup", () => {
  expect(isReturnAfterPickup("2026-12-10", "09:00", "2026-12-10", "09:15")).toBe(true)
  expect(isReturnAfterPickup("2026-12-10", "09:00", "2026-12-10", "09:00")).toBe(false)
  expect(isReturnAfterPickup("2026-12-10", "09:00", "2026-12-09", "23:00")).toBe(false)
  expect(isReturnAfterPickup("2026-12-10", "09:00", "2026-12-10", "")).toBe(false)
})
