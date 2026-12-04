"use client"

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Image from "next/image"
import { AlertCircle, ArrowLeft, ArrowRight, Backpack, Banknote, Briefcase, Calendar as CalendarIcon, Check, ChevronUp, CreditCard, Loader2, MapPin, MapPinPlus, Repeat, Sparkles, TicketPercent, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { TimePicker } from "@/components/ui/time-picker"
import { computeFare, congestionChargeFor, formatCurrency, maxBags, seatCount, vehicleImageAlt } from "@/lib/fleet"
import { priceJourney, promotionLabel, withoutDiscounts, type JourneyPrice, type PricingRules } from "@/lib/pricing"
import { createBooking, createReturnBooking, getDistanceQuote, getSignedInCustomer, previewPromoCode } from "@/lib/actions"
import { DestinationPicker, type PlaceSelection } from "@/components/destination-picker"
import { RouteCard } from "@/components/route-search"
import { TripMap } from "@/components/trip-map"
import { AddOnTooltip } from "@/components/booking/add-on-tooltip"
import { addOnDescription } from "@/lib/add-on-descriptions"
import type { BookingAddOn, CongestionZone, Customer, PaymentMethod, PromoDiscountType, ReturnTripDiscount, SitePromotion, StopPricing, VehicleClass } from "@/lib/types"
import { cn } from "@/lib/utils"
import { formatDate, isReturnAfterPickup, localDate, minPickupTimeToday, returnTimeSlots, TIME_SLOTS } from "@/lib/datetime"
import { toast } from "sonner"
import { trackPublicEvent } from "@/lib/analytics"
import { formatDuration, formatMiles, saveQuoteDraft } from "@/lib/quote-draft"

const STEPS = ["Trip", "Vehicle", "Details", "Review"] as const
// The action bar panel's own open transition. The promo cue waits this out before it plays, so
// keep it in step with the open duration on that panel's className. (Closing there is deliberately
// quicker — getting a panel out of the way should feel immediate in a way that opening one does
// not — but nothing is sequenced behind the close, so only this one is needed here.)
const PANEL_OPEN_MS = 500
// The promo field's arrival pulse, plus a little slack so clearing the attribute never cuts the
// animation off mid-pulse. Keep in sync with the promo-spotlight keyframes in globals.css.
const SPOTLIGHT_MS = 1500
type AppliedPromo = { code: string; discountType: PromoDiscountType; discountValue: number }
const fromParams = (params: URLSearchParams, prefix: "pickup" | "dropoff"): PlaceSelection | null => {
  const address = params.get(`${prefix}Address`)
  const lat = Number(params.get(`${prefix}Lat`))
  const lng = Number(params.get(`${prefix}Lng`))
  return address && Number.isFinite(lat) && Number.isFinite(lng) ? { placeId: params.get(`${prefix}PlaceId`) || "", address, lat, lng } : null
}
const airportFromParams = (params: URLSearchParams): PlaceSelection | null => {
  const address = params.get("airportAddress")
  const lat = Number(params.get("airportLat"))
  const lng = Number(params.get("airportLng"))
  return address && Number.isFinite(lat) && Number.isFinite(lng) ? { placeId: params.get("airportId") || "", address, lat, lng } : null
}
// Stops picked on the homepage widget arrive as a JSON-encoded query param.
const stopsFromParams = (params: URLSearchParams): PlaceSelection[] => {
  const raw = params.get("stops")
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((s): s is PlaceSelection => s && typeof s.address === "string" && Number.isFinite(s.lat) && Number.isFinite(s.lng))
  } catch {
    return []
  }
}

const NO_PROMOTION: SitePromotion = { active: false, discountPercent: 0, updatedAt: "" }
const NO_RETURN_DISCOUNT: ReturnTripDiscount = { active: false, discountPercent: 0, updatedAt: "" }
const NO_STOP_PRICING: StopPricing = { pricePerStop: 0, updatedAt: "" }
const NO_CONGESTION_ZONES: CongestionZone[] = []
// Mirrors the server-side cap in lib/actions.ts — keep the two in sync.
const MAX_STOPS = 3
export function BookingFlow({ vehicles = [], addOns = [], promotion = NO_PROMOTION, returnDiscount = NO_RETURN_DISCOUNT, stopPricing = NO_STOP_PRICING, congestionZones = NO_CONGESTION_ZONES, customer: initialCustomer = null }: { vehicles: VehicleClass[]; addOns: BookingAddOn[]; promotion?: SitePromotion; returnDiscount?: ReturnTripDiscount; stopPricing?: StopPricing; congestionZones?: CongestionZone[]; customer?: Customer | null }) {
  const router = useRouter()
  const params = useSearchParams()
  const direction = params.get("direction") === "to-airport" || params.get("direction") === "from-airport" ? params.get("direction") as "to-airport" | "from-airport" : "custom"
  const sourcePlaceId = params.get("sourcePlaceId") || undefined
  const sourcePlaceSlug = params.get("sourcePlaceSlug") || undefined
  const airport = airportFromParams(params)
  const exactPickup = fromParams(params, "pickup")
  const exactDropoff = fromParams(params, "dropoff")
  const initialPickup = direction === "from-airport" ? airport : exactPickup
  const initialDropoff = direction === "to-airport" ? airport : exactDropoff
  const [step, setStep] = useState(() => initialPickup && initialDropoff && params.get("pickupDate") && params.get("pickupTime") ? 1 : 0)
  const [pickup, setPickup] = useState<PlaceSelection | null>(initialPickup)
  const [dropoff, setDropoff] = useState<PlaceSelection | null>(initialDropoff)
  const [stops, setStops] = useState<PlaceSelection[]>(() => stopsFromParams(params))
  const [vehicleId, setVehicleId] = useState(params.get("vehicle") || "")
  const [pickupDate, setPickupDate] = useState(params.get("pickupDate") || "")
  const [pickupTime, setPickupTime] = useState(params.get("pickupTime") || "")
  const [wantsReturn, setWantsReturn] = useState(() => params.get("returnTrip") === "1")
  const [returnDate, setReturnDate] = useState(() => params.get("returnDate") ?? "")
  const [returnTime, setReturnTime] = useState(() => params.get("returnTime") ?? "")
  const [returnAddressSame, setReturnAddressSame] = useState(true)
  const [returnPickup, setReturnPickup] = useState<PlaceSelection | null>(null)
  const [returnDropoff, setReturnDropoff] = useState<PlaceSelection | null>(null)
  const [flightNumber, setFlightNumber] = useState("")
  // A quote form can prefill party size and luggage (?passengers=&bags=); out-of-range values fall back.
  const [passengers, setPassengers] = useState(() => { const n = Number(params.get("passengers")); return Number.isInteger(n) && n >= 1 && n <= 16 ? n : 1 })
  const [bags, setBags] = useState(() => { const n = Number(params.get("bags")); return params.get("bags") != null && Number.isInteger(n) && n >= 0 && n <= 40 ? n : 1 })
  // Add-ons picked on a quote form arrive as ?addOns=id1,id2; ids no longer offered are dropped.
  const [selectedAddOnIds, setSelectedAddOnIds] = useState<string[]>(() => (params.get("addOns") || "").split(",").filter((id) => addOns.some((addOn) => addOn.id === id)))
  // A signed-in customer books under their account details (the server enforces the same).
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer)
  const [customerName, setCustomerName] = useState(initialCustomer?.name ?? "")
  const [email, setEmail] = useState(initialCustomer?.email ?? "")
  const [phone, setPhone] = useState(initialCustomer?.phone ?? "")

  // /book is cached, so the signed-in customer (if any) is looked up after the page loads.
  useEffect(() => {
    if (initialCustomer) return
    let cancelled = false
    getSignedInCustomer().then((signedIn) => {
      if (cancelled || !signedIn) return
      setCustomer(signedIn)
      setCustomerName((current) => current || signedIn.name)
      setEmail((current) => current || signedIn.email)
      setPhone((current) => current || (signedIn.phone ?? ""))
    }).catch(() => {})
    return () => { cancelled = true }
  }, [initialCustomer])
  const [notes, setNotes] = useState(() => (params.get("notes") || "").slice(0, 500))
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card")
  const [distanceMiles, setDistanceMiles] = useState<number | null>(null)
  const [durationMinutes, setDurationMinutes] = useState<number | null>(null)
  const [distanceLoading, setDistanceLoading] = useState(false)
  const [returnRoute, setReturnRoute] = useState<{ distanceMiles: number; durationMinutes: number } | null>(null)
  const [promoInput, setPromoInput] = useState("")
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null)
  const [isPending, startTransition] = useTransition()
  const [promoPending, startPromoTransition] = useTransition()
  const vehicle = vehicles.find((item) => item.id === vehicleId)
  const today = localDate(new Date())

  // Continue/Back can be clicked from anywhere on a long step (the button sits at the bottom
  // of the form) — land the next step at its own top instead of wherever the scroll happened
  // to be, or it can open mid-way down a step the user hasn't seen yet.
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [step])

  useEffect(() => {
    if (vehicle && bags > maxBags(vehicle, passengers)) setBags(maxBags(vehicle, passengers))
  }, [bags, passengers, vehicle])
  // A party size prefilled from a quote form must fit the chosen vehicle (the Details step's
  // passenger picker only lists that vehicle's seats).
  useEffect(() => {
    if (vehicle && passengers > seatCount(vehicle)) setPassengers(seatCount(vehicle))
  }, [passengers, vehicle])
  // The vehicle step offers only vehicles that fit the party and its boot luggage; if none
  // fits (e.g. a very large group), the whole fleet is shown rather than an empty list.
  const fittingVehicles = useMemo(() => {
    const fit = vehicles.filter((v) => seatCount(v) >= passengers && maxBags(v, passengers) >= bags)
    return fit.length ? fit : vehicles
  }, [vehicles, passengers, bags])

  useEffect(() => {
    if (pickupDate && pickupDate < today) setPickupDate(today)
  }, [pickupDate, today])

  useEffect(() => {
    if (pickupDate === today && pickupTime) {
      const minTime = minPickupTimeToday()
      if (pickupTime < minTime) setPickupTime(minTime)
    }
  }, [pickupDate, today])

  // A return trip must start after the outbound pickup (and not in the past). Moving the outbound
  // later can leave the return before it: clear what no longer fits so it's picked again, the
  // same rule the homepage quote form applies.
  useEffect(() => {
    const minReturnDate = pickupDate && pickupDate > today ? pickupDate : today
    if (returnDate && returnDate < minReturnDate) { setReturnDate(""); setReturnTime("") }
    else if (returnTime && !returnTimeSlots(pickupDate, pickupTime, returnDate, today).includes(returnTime)) setReturnTime("")
  }, [returnDate, returnTime, pickupDate, pickupTime, today])
  const returnValid = isReturnAfterPickup(pickupDate, pickupTime, returnDate, returnTime)

  // Stops change distance/duration (and so the fare), so the route must be recalculated
  // whenever they're added, removed, or edited — not just when pickup/drop-off change.
  const stopsKey = stops.map((s) => `${s.lat},${s.lng}`).join("|")
  // Bumped by "Try again" after a failed route lookup, to re-run the effect below.
  const [routeAttempt, setRouteAttempt] = useState(0)
  const [routeError, setRouteError] = useState(false)
  useEffect(() => {
    let active = true
    setRouteError(false)
    if (!pickup || !dropoff) { setDistanceMiles(null); setDurationMinutes(null); setDistanceLoading(false); return }
    setDistanceLoading(true); setDistanceMiles(null)
    const fail = (message?: string) => { if (!active) return; setRouteError(true); toast.error(message || "Couldn't calculate this route.") }
    void getDistanceQuote({ lat: pickup.lat, lng: pickup.lng }, { lat: dropoff.lat, lng: dropoff.lng }, stops.map((s) => ({ lat: s.lat, lng: s.lng })))
      .then((res) => { if (!active) return; if (res.ok && res.distanceMiles != null && res.durationMinutes != null) { setDistanceMiles(res.distanceMiles); setDurationMinutes(res.durationMinutes) } else fail(res.error) })
      .catch(() => fail())
      .finally(() => active && setDistanceLoading(false))
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup, dropoff, stopsKey, routeAttempt])

  // Keep the homepage form in step with the trip as edited here, so going back to it shows this trip.
  useEffect(() => {
    saveQuoteDraft({ pickup, dropoff, stops, pickupDate, pickupTime, returnTrip: wantsReturn, returnDate, returnTime })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup, dropoff, stopsKey, pickupDate, pickupTime, wantsReturn, returnDate, returnTime])

  // ...and the URL, so a refresh of /book keeps the trip type and return pickup too.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (wantsReturn) { url.searchParams.set("returnTrip", "1"); url.searchParams.set("returnDate", returnDate); url.searchParams.set("returnTime", returnTime) }
    else for (const key of ["returnTrip", "returnDate", "returnTime"]) url.searchParams.delete(key)
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url)
  }, [wantsReturn, returnDate, returnTime])

  const addOnsTotal = useMemo(() => addOns.filter((addOn) => selectedAddOnIds.includes(addOn.id)).reduce((total, addOn) => total + addOn.price, 0), [addOns, selectedAddOnIds])
  // Same helper the server prices with, so the summary and the charged fare agree.
  const congestionCharge = congestionChargeFor([pickup, dropoff, ...stops].filter((p): p is PlaceSelection => p != null), congestionZones)
  // "Same as above" just reverses the outbound trip; otherwise the customer picks their own
  // return locations (e.g. flying home from a different airport than they arrived at).
  const effectiveReturnPickup = returnAddressSame ? dropoff : returnPickup
  const effectiveReturnDropoff = returnAddressSame ? pickup : returnDropoff
  // The server prices the return leg from its own route (the reverse of a journey is rarely the
  // same distance/duration), so that route is fetched up front — even for a one-way booking, whose
  // vehicle cards offer the return price — and the return price waits for it rather than guessing.
  const returnRouteKey = effectiveReturnPickup && effectiveReturnDropoff ? `${effectiveReturnPickup.lat},${effectiveReturnPickup.lng}|${effectiveReturnDropoff.lat},${effectiveReturnDropoff.lng}` : ""
  const [returnRouteAttempt, setReturnRouteAttempt] = useState(0)
  const [returnRouteLoading, setReturnRouteLoading] = useState(false)
  const [returnRouteError, setReturnRouteError] = useState(false)
  useEffect(() => {
    let active = true
    setReturnRoute(null); setReturnRouteError(false)
    if (!returnRouteKey || !effectiveReturnPickup || !effectiveReturnDropoff) { setReturnRouteLoading(false); return }
    setReturnRouteLoading(true)
    void getDistanceQuote({ lat: effectiveReturnPickup.lat, lng: effectiveReturnPickup.lng }, { lat: effectiveReturnDropoff.lat, lng: effectiveReturnDropoff.lng })
      .then((res) => { if (!active) return; if (res.ok && res.distanceMiles != null && res.durationMinutes != null) setReturnRoute({ distanceMiles: res.distanceMiles, durationMinutes: res.durationMinutes }); else setReturnRouteError(true) })
      .catch(() => active && setReturnRouteError(true))
      .finally(() => active && setReturnRouteLoading(false))
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnRouteKey, returnRouteAttempt])
  // The return leg has no stops of its own, so only its two endpoints can carry a congestion charge.
  const returnCongestionCharge = effectiveReturnPickup && effectiveReturnDropoff ? congestionChargeFor([effectiveReturnPickup, effectiveReturnDropoff], congestionZones) : 0

  const pricingRules: PricingRules = useMemo(() => ({ promotion, returnDiscount, pricePerStop: stopPricing.pricePerStop }), [promotion, returnDiscount, stopPricing.pricePerStop])
  // Every price on every step comes from here (lib/pricing.ts — the same function the server
  // charges with): one-way or with the return leg, for any vehicle. null while a route it needs
  // is still loading (or failed), so a price is never shown before it's the real one.
  // beforeOffers: the same price with the site promotion and return discount off — the "was" price.
  const priceFor = (item: VehicleClass, withReturn: boolean, beforeOffers = false): JourneyPrice | null => {
    if (distanceMiles == null || durationMinutes == null) return null
    if (withReturn && !returnRoute) return null
    return priceJourney({
      rules: beforeOffers ? withoutDiscounts(pricingRules) : pricingRules,
      outbound: { baseFare: computeFare(item, distanceMiles, durationMinutes).fare, addOnsTotal, stopCount: stops.length, congestionCharge },
      returnLeg: withReturn && returnRoute ? { baseFare: computeFare(item, returnRoute.distanceMiles, returnRoute.durationMinutes).fare, congestionCharge: returnCongestionCharge } : null,
      promo: appliedPromo,
    })
  }
  const journey = vehicle ? priceFor(vehicle, wantsReturn) : null
  const journeyBeforeOffers = vehicle ? priceFor(vehicle, wantsReturn, true) : null
  // The return leg's own price, whether or not it's booked yet (the Details step's offer quotes it).
  const returnLegPrice = vehicle ? priceFor(vehicle, true)?.returnLeg ?? null : null
  const returnPriceLoading = returnRouteLoading || (distanceLoading && returnRoute == null)

  const canAdvance = step === 0 ? Boolean(pickup && dropoff && pickupDate && pickupTime) : step === 1 ? Boolean(vehicleId && (!wantsReturn || (returnValid && journey))) : step === 2 ? Boolean(customerName.trim() && email.trim() && phone.trim() && (!wantsReturn || (returnValid && effectiveReturnPickup && effectiveReturnDropoff && journey))) : true
  function next() {
    if (!canAdvance) {
      if (step === 1 && !vehicleId) return toast.error("Choose a vehicle to continue.")
      if (wantsReturn && !returnValid) return toast.error("Choose a return date and time after your pickup.")
      if (wantsReturn && !journey) return toast.error(returnRouteError ? "We couldn't price your return trip. Try again, or switch to one way." : "Still calculating your return fare — one moment.")
      return toast.error("Please complete the required fields to continue.")
    }
    setStep((value) => Math.min(value + 1, 3))
  }
  function applyPromo() {
    const outbound = vehicle ? priceFor(vehicle, false)?.outbound : null
    if (!outbound) return toast.error("Select a vehicle before applying a promo code.")
    if (!promoInput.trim()) return
    startPromoTransition(async () => {
      const res = await previewPromoCode(promoInput, outbound.subtotal)
      if (!res.ok || !res.code || !res.discountType || res.discountValue == null) { toast.error(res.error || "Invalid promo code."); return }
      setAppliedPromo({ code: res.code, discountType: res.discountType, discountValue: res.discountValue })
      toast.success(`Promo code ${res.code} applied.`)
    })
  }
  function removePromo() { setAppliedPromo(null); setPromoInput("") }
  function submit() {
    if (!pickup || !dropoff) return
    if (wantsReturn && !returnValid) return toast.error("Choose a return date and time after your pickup.")
    if (wantsReturn && !returnAddressSame && (!returnPickup || !returnDropoff)) return toast.error("Choose pickup and drop-off addresses for your return trip.")
    startTransition(async () => {
      const res = await createBooking({ direction, airportId: airport?.placeId || "custom", sourcePlaceId, sourcePlaceSlug, destinationAddress: dropoff.address, destinationLat: dropoff.lat, destinationLng: dropoff.lng, pickupAddress: pickup.address, pickupLat: pickup.lat, pickupLng: pickup.lng, dropoffAddress: dropoff.address, dropoffLat: dropoff.lat, dropoffLng: dropoff.lng, vehicleId, pickupDate, pickupTime, flightNumber: flightNumber.trim(), passengers, bags, customerName: customerName.trim(), email: email.trim(), phone: phone.trim(), notes: notes.trim(), addOnIds: selectedAddOnIds, stops, promoCode: appliedPromo?.code, paymentMethod })
      if (!res.ok || !res.reference) { toast.error(res.error || "Something went wrong. Please try again."); if (res.error?.includes("promo code")) removePromo(); return }
      if (sourcePlaceId || sourcePlaceSlug) trackPublicEvent({ name: "booking_handoff", sourcePlaceId, sourcePlaceSlug, airportId: airport?.placeId || "custom", direction })

      if (wantsReturn && effectiveReturnPickup && effectiveReturnDropoff) {
        // "Same as above" simply swaps the outbound pickup/drop-off; otherwise the
        // customer-chosen return locations are used as-is. No add-ons or promo code
        // carry over — the return-trip discount (if any) is applied server-side instead.
        const returnDirection = direction === "to-airport" ? "from-airport" : direction === "from-airport" ? "to-airport" : "custom"
        const returnRes = await createReturnBooking(res.reference, { direction: returnDirection, airportId: airport?.placeId || "custom", sourcePlaceId, sourcePlaceSlug, destinationAddress: effectiveReturnDropoff.address, destinationLat: effectiveReturnDropoff.lat, destinationLng: effectiveReturnDropoff.lng, pickupAddress: effectiveReturnPickup.address, pickupLat: effectiveReturnPickup.lat, pickupLng: effectiveReturnPickup.lng, dropoffAddress: effectiveReturnDropoff.address, dropoffLat: effectiveReturnDropoff.lat, dropoffLng: effectiveReturnDropoff.lng, vehicleId, pickupDate: returnDate, pickupTime: returnTime, flightNumber: "", passengers, bags, customerName: customerName.trim(), email: email.trim(), phone: phone.trim(), notes: "", addOnIds: [], stops: [], paymentMethod })
        if (!returnRes.ok) toast.error(returnRes.error || "Your booking is confirmed, but we couldn't add the return trip. Please book it separately.")
      }

      router.push(`/booking/${res.reference}`)
    })
  }

  // Built once and reused in both places it can appear — the desktop sidebar and the mobile
  // action bar's expandable panel — so there is exactly one place that lists Summary's props.
  const summaryPanel = (showMap: boolean) => <Summary showMap={showMap} pickup={pickup} dropoff={dropoff} stops={stops} journey={journey} journeyBeforeOffers={journeyBeforeOffers} priceLoading={distanceLoading || (wantsReturn && returnPriceLoading)} vehicle={vehicle} pickupDate={pickupDate} pickupTime={pickupTime} promotion={promotion} promoInput={promoInput} setPromoInput={setPromoInput} appliedPromo={appliedPromo} promoPending={promoPending} onApplyPromo={applyPromo} onRemovePromo={removePromo} wantsReturn={wantsReturn} returnDate={returnDate} returnTime={returnTime} returnDiscount={returnDiscount} paymentMethod={paymentMethod} distanceMiles={distanceMiles} durationMinutes={durationMinutes} distanceLoading={distanceLoading} />
  // The return date/time pickers, shared by the Vehicle step (when switching to a return there) and
  // the Details step's return-trip box, so both apply the same "after the outbound pickup" rule.
  const returnFields = <ReturnDateTimeFields pickupDate={pickupDate} pickupTime={pickupTime} today={today} returnDate={returnDate} setReturnDate={setReturnDate} returnTime={returnTime} setReturnTime={setReturnTime} />

  return <><div className="grid gap-8 pb-24 lg:grid-cols-[1fr_340px] lg:pb-0"><div className="min-w-0">{promotion.active && <PromotionBanner percent={promotion.discountPercent} />}<MobileStepHeader step={step} onBack={() => setStep((value) => Math.max(value - 1, 0))} /><div className="hidden sm:block"><Stepper step={step} onSelect={(index) => { if (!isPending) setStep(index) }} /></div><div className="mt-8">
    {step === 0 && <TripStep pickup={pickup} setPickup={setPickup} dropoff={dropoff} setDropoff={setDropoff} pickupDate={pickupDate} setPickupDate={setPickupDate} pickupTime={pickupTime} setPickupTime={setPickupTime} today={today} stops={stops} setStops={setStops} stopPricing={stopPricing} />}
    {step === 1 && <VehicleStep vehicleId={vehicleId} setVehicleId={setVehicleId} vehicles={fittingVehicles} loading={distanceLoading} routeError={routeError} onRetryRoute={() => setRouteAttempt((n) => n + 1)} promotion={promotion} returnDiscount={returnDiscount} priceFor={priceFor} wantsReturn={wantsReturn} setWantsReturn={setWantsReturn} returnValid={returnValid} returnLoading={returnPriceLoading} returnError={returnRouteError} onRetryReturn={() => setReturnRouteAttempt((n) => n + 1)} returnFields={returnFields} returnPickupAddress={effectiveReturnPickup?.address || ""} returnDropoffAddress={effectiveReturnDropoff?.address || ""} />}
    {step === 2 && <DetailsStep {...{ customer, customerName, setCustomerName, email, setEmail, phone, setPhone, passengers, setPassengers, bags, setBags, notes, setNotes, flightNumber, setFlightNumber, addOns, selectedAddOnIds, setSelectedAddOnIds, pickup, dropoff, wantsReturn, setWantsReturn, returnDiscount, returnAddressSame, setReturnAddressSame, returnPickup, setReturnPickup, returnDropoff, setReturnDropoff, returnLegPrice, returnFields }} maxCapacity={vehicle ? seatCount(vehicle) : 6} maxLuggage={vehicle ? maxBags(vehicle, passengers) : 0} />}
    {step === 3 && <ReviewStep pickup={pickup?.address || ""} dropoff={dropoff?.address || ""} stops={stops} journey={journey} appliedPromo={appliedPromo} vehicle={vehicle?.name || ""} pickupDate={pickupDate} pickupTime={pickupTime} flightNumber={flightNumber} passengers={passengers} bags={bags} customerName={customerName} email={email} phone={phone} notes={notes} addOns={addOns.filter((addOn) => selectedAddOnIds.includes(addOn.id))} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} wantsReturn={wantsReturn} returnDate={returnDate} returnTime={returnTime} returnDiscount={returnDiscount} returnPickupAddress={effectiveReturnPickup?.address || ""} returnDropoffAddress={effectiveReturnDropoff?.address || ""} />}
  </div><div className="mt-8 hidden justify-between gap-3 sm:flex"><Button variant="ghost" onClick={() => setStep((value) => Math.max(value - 1, 0))} disabled={step === 0 || isPending}><ArrowLeft className="size-4" />Back</Button>{step < 3 ? <Button onClick={next}>Continue<ArrowRight className="size-4" /></Button> : <Button onClick={submit} disabled={isPending}>{isPending && <Loader2 className="size-4 animate-spin" />}Confirm booking</Button>}</div></div>
    <div className="hidden sm:block">{summaryPanel(true)}</div></div>
    {/* No map in the bottom sheet: it costs ~200px of a panel whose whole job is the fare
        breakdown and the offer field, and the route is already shown on the Trip step. */}
    <MobileActionBar step={step} total={journey?.total ?? null} wantsReturn={wantsReturn} isPending={isPending} onNext={next} onSubmit={submit} summary={summaryPanel(false)} canApplyPromo={journey != null} appliedPromo={appliedPromo} onRemovePromo={removePromo} />
  </>
}
// Same wording as the homepage offer (promotionLabel), so the two never disagree.
function PromotionBanner({ percent }: { percent: number }) { return <div className="mb-6 flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm font-medium text-primary"><Sparkles className="size-4 shrink-0" />Limited-time offer: {promotionLabel(percent)}.</div> }

// Steps already done are buttons back to themselves (e.g. "Trip" to change the route); later ones aren't,
// since each step needs the one before it complete.
function Stepper({ step, onSelect }: { step: number; onSelect: (index: number) => void }) {
  return <ol className="flex items-center gap-2">{STEPS.map((label, index) => {
    const inner = <><span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-medium", index < step && "border-primary bg-primary text-primary-foreground", index === step && "border-primary text-primary")}>{index < step ? <Check className="size-4" /> : index + 1}</span><span className="hidden text-sm font-medium sm:block">{label}</span></>
    return <li key={label} className="flex flex-1 items-center gap-2">
      {index < step
        ? <button type="button" onClick={() => onSelect(index)} aria-label={`Back to step ${index + 1}: ${label}`} className="flex items-center gap-2 rounded-full pr-1 transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{inner}</button>
        : <span className="flex items-center gap-2" aria-current={index === step ? "step" : undefined}>{inner}</span>}
      {index < 3 && <span className="mx-1 hidden h-px flex-1 bg-border sm:block" />}
    </li>
  })}</ol>
}

// Mobile-only step header: back arrow (step 0 keeps its place with an invisible spacer, so the
// title never jumps sideways) + step name + count, and a 4-segment progress bar underneath.
// Replaces the desktop <Stepper> below sm, where its labels and connecting line are hidden and it
// reads as four unlabeled circles.
function MobileStepHeader({ step, onBack }: { step: number; onBack: () => void }) {
  return <div className="sm:hidden">
    <div className="mb-2.5 flex items-center gap-2">
      {step > 0
        ? <button type="button" onClick={onBack} aria-label="Back" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground"><ArrowLeft className="size-4" /></button>
        : <span className="size-8 shrink-0" aria-hidden="true" />}
      <span className="flex-1 text-[15px] font-semibold">{STEPS[step]}</span>
      <span className="text-xs font-medium text-muted-foreground">{step + 1} of {STEPS.length}</span>
    </div>
    <div className="flex h-1 gap-1">
      {STEPS.map((label, index) => <span key={label} className={cn("h-full flex-1 rounded-full", index <= step ? "bg-primary" : "bg-border")} />)}
    </div>
  </div>
}

// Mobile-only action bar: fixed to the viewport bottom so Continue/Confirm booking is always in
// reach, regardless of how long the current step's content scrolls — no change to any step's own
// content. Shows the running total once a vehicle (and so a fare) exists; step 0 has none yet.
// z-index sits above the site-wide help bubble (help-button.tsx, z-50) so that floating button can
// never sit on top of the primary action.
function MobileActionBar({ step, total, wantsReturn, isPending, onNext, onSubmit, summary, canApplyPromo, appliedPromo, onRemovePromo }: { step: number; total: number | null; wantsReturn: boolean; isPending: boolean; onNext: () => void; onSubmit: () => void; summary: React.ReactNode; canApplyPromo: boolean; appliedPromo: AppliedPromo | null; onRemovePromo: () => void }) {
  const barRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  // Drives the arrival animation on the promo field (see openPromo and globals.css).
  const [spotlight, setSpotlight] = useState(false)
  const spotlightTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(spotlightTimer.current), [])

  const contentRef = useRef<HTMLDivElement>(null)
  const [panelHeight, setPanelHeight] = useState(0)
  // Tracked in a ref, not state — a drag reads/writes this on every pointermove and a re-render
  // per pixel of finger movement isn't needed for anything (the gesture is only resolved once, on
  // release), just wasted work.
  const dragRef = useRef<{ startY: number; moved: boolean } | null>(null)

  // Publishes the real gap between this card's top edge and the bottom of the viewport (not just
  // the card's own height — it floats with a gap below it too) as a CSS variable on <body>, so the
  // site-wide help bubble — a sibling of this page's content up in the root layout, unreachable by
  // props — can lift itself clear of it instead of sitting underneath. Measured rather than
  // hard-coded so it stays correct as the card grows, shrinks, or its floating inset ever changes.
  useEffect(() => {
    const el = barRef.current
    if (!el) return
    const publish = () => document.body.style.setProperty("--mobile-action-bar-h", `${window.innerHeight - el.getBoundingClientRect().top}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(el)
    window.addEventListener("resize", publish)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", publish)
      document.body.style.removeProperty("--mobile-action-bar-h")
    }
  }, [])

  // A summary from a step ago shouldn't stay pinned open once the user has moved on.
  useEffect(() => setOpen(false), [step])

  const showReview = step === 3
  // One figure on every step: the whole booking (both legs on a return), as it will be charged.
  const price = total
  const priceLabel = wantsReturn ? "Return total" : "Total"
  // Nothing worth expanding for until a vehicle (and so a fare) is chosen on Trip.
  const canExpand = price != null

  // The panel animates to the height its content actually needs, capped at 65vh — not to a flat
  // 65vh. Animating to a cap the content never reaches means the panel stops growing partway
  // through the transition (once max-height passes the content height) and the rest of the
  // duration animates past content that isn't there: a 500ms open that visibly finishes in ~150ms,
  // by a margin that shifts with how long the summary happens to be. Measured continuously rather
  // than on open, so the number is already right at the moment it's needed, and so the panel
  // follows its own content if that grows while open.
  //
  // Keyed on canExpand because the content only mounts once a fare exists: on a mount-only effect
  // the ref is still null here and the measurement never happens at all.
  useEffect(() => {
    const el = contentRef.current
    if (!el) return
    const measure = () => setPanelHeight(Math.min(el.scrollHeight, window.innerHeight * 0.65))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [canExpand])

  // Drag the handle up to open, down to close — a plain tap (no meaningful movement) toggles too,
  // so the gesture stays discoverable for anyone who doesn't try dragging it first. Resolved once
  // on release rather than followed live: a direction + distance past a small threshold is enough
  // to decide open/closed without tracking (and mounting the panel to measure) every pixel in between.
  const DRAG_THRESHOLD = 24
  function handleHandlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Deliberately no setPointerCapture: capturing would retarget pointerup to this row, and the
    // click event — dispatched to the common ancestor of down/up — would then land here instead of
    // on the chip the finger is actually on, silently killing both buttons.
    dragRef.current = { startY: e.clientY, moved: false }
  }
  function handleHandlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    if (Math.abs(e.clientY - drag.startY) > 6) drag.moved = true
  }
  function handleHandlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    dragRef.current = null
    // A tap is left to whichever chip was tapped — this row no longer toggles on tap, or every
    // chip press would fire its own action and the toggle.
    if (!drag || !drag.moved) return
    const draggedUp = drag.startY - e.clientY
    if (draggedUp > DRAG_THRESHOLD) setOpen(true)
    else if (draggedUp < -DRAG_THRESHOLD) setOpen(false)
  }

  // Opens the panel and points at the promo field without taking it over: no focus(), so no
  // keyboard thrown up over the summary the customer just asked to see, and no caret landing
  // somewhere they didn't put it. The animation does the pointing; tapping the field stays theirs.
  //
  // The field is found by query rather than a ref because <Summary> is rendered twice (desktop
  // sidebar and this panel); a single ref passed to both would end up pointing at whichever
  // mounted last, which on a phone is the display:none desktop copy. Scoping the query to this
  // bar's own subtree always finds ours.
  function openPromo() {
    // Clearing the flag first is what lets a repeat tap replay the animation: the attribute has to
    // actually leave the DOM before it can be re-added, or the browser sees the same still-running
    // animation and nothing restarts.
    setOpen(true)
    setSpotlight(false)
    window.clearTimeout(spotlightTimer.current)
    // Sequenced behind the panel's own open rather than fired alongside it: scrolling a container
    // that is still growing lands in the wrong place, and a pulse on a field still sliding into
    // view reads as jitter rather than as a cue. "nearest" leaves an already-visible field where
    // it is instead of scrolling for the sake of it.
    spotlightTimer.current = window.setTimeout(() => {
      barRef.current?.querySelector<HTMLInputElement>("[data-promo-input]")?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      setSpotlight(true)
      // Ends on its own rather than looping — a pulse still going while someone is typing their
      // code stops being a cue and becomes a distraction.
      spotlightTimer.current = window.setTimeout(() => setSpotlight(false), SPOTLIGHT_MS)
    }, PANEL_OPEN_MS)
  }

  // A floating card (inset from the screen edges, fully rounded, its own shadow) — not full-bleed
  // chrome — with the handle as its topmost element. The row is the last flex child and never
  // moves; the handle is the first and always sits at the card's top edge, so as the panel between
  // them grows the card's top edge (and the handle riding on it) rises while the row stays put —
  // like pulling a car boot's parcel-shelf divider up by its strap.
  return <div
    ref={barRef}
    className="fixed inset-x-3 z-[60] overflow-hidden rounded-2xl border border-border bg-card shadow-xl sm:hidden"
    style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
  >
    {/* Both of the things customers were missing behind the old bare drag handle — the offer entry
        and the fare breakdown — now sit here as named, always-visible controls. The row still
        drags open/closed for anyone who reaches for that gesture, but nothing depends on
        discovering it. */}
    {canExpand && (
      <div
        onPointerDown={handleHandlePointerDown}
        onPointerMove={handleHandlePointerMove}
        onPointerUp={handleHandlePointerUp}
        onPointerCancel={() => { dragRef.current = null }}
        className="flex touch-none items-center justify-between gap-2 px-3 pb-2 pt-2.5"
      >
        <div className="min-w-0">
          {appliedPromo
            ? <span className="flex min-w-0 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 py-1 pl-2.5 pr-1 text-xs font-medium text-primary">
                <TicketPercent className="size-3.5 shrink-0" />
                <span className="truncate font-mono">{appliedPromo.code}</span>
                <button type="button" onClick={onRemovePromo} aria-label={`Remove promo code ${appliedPromo.code}`} className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-primary/15">
                  <X className="size-3.5" />
                </button>
              </span>
            : canApplyPromo && <button type="button" onClick={openPromo} className="flex items-center gap-1.5 rounded-full border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium transition-transform duration-150 hover:bg-secondary/70 active:scale-95">
                <TicketPercent className="size-3.5 shrink-0" />
                Apply offer
              </button>}
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex shrink-0 items-center gap-1 rounded-full px-2 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? "Hide" : "Trip summary"}
          {/* Matched to the panel so the chevron turns with it rather than finishing first. */}
          <ChevronUp className={cn("size-3.5 transition-transform [transition-timing-function:cubic-bezier(0.4,0,0.2,1)]", open ? "rotate-180 duration-500" : "duration-300")} />
        </button>
      </div>
    )}
    {/* Height-animated, not mount/unmount-animated: this is what makes the handle read as rising
        with the card's own top edge, rather than the panel popping in at full size behind a
        handle that never moved. Kept mounted (once a fare exists) so the max-height transition has
        something to measure and animate.
        inert while collapsed: max-height:0 only clips the panel visually, so without it the promo
        field stays tabbable and is still announced by screen readers from behind a closed panel. */}
    {canExpand && (
      <div
        inert={!open}
        data-promo-spotlight={spotlight ? "" : undefined}
        // An even curve, not an aggressive ease-out. Sharp ease-outs (easeOutQuint and friends)
        // put most of the travel into the first fifth of the duration, so the panel reads as
        // snapping open in a fraction of its actual time and then crawling — raising the duration
        // alone only lengthens the crawl. This one spreads the movement across the whole
        // transition, so half a second actually feels like half a second.
        className={cn(
          "overflow-y-auto transition-[max-height] [transition-timing-function:cubic-bezier(0.4,0,0.2,1)]",
          open ? "duration-500" : "duration-300",
        )}
        // Falls back to the cap for the first render, before the content has been measured.
        style={{ maxHeight: open ? (panelHeight ? `${panelHeight}px` : "65vh") : "0px" }}
      >
        <div ref={contentRef} className="border-t border-border p-4">{summary}</div>
      </div>
    )}
    <div className={cn("flex items-center justify-between gap-3 px-4 py-3", canExpand && "border-t border-border")}>
      {price != null
        ? <span className="min-w-0"><span className="block text-[11px] font-medium text-muted-foreground">{priceLabel}</span><span className="text-lg font-semibold">{formatCurrency(price)}</span></span>
        : <span className="text-xs text-muted-foreground">Price shown once<br />a vehicle's picked</span>}
      {showReview
        ? <Button onClick={onSubmit} disabled={isPending} className="shrink-0">{isPending && <Loader2 className="size-4 animate-spin" />}Confirm booking</Button>
        : <Button onClick={onNext} className="shrink-0">Continue<ArrowRight className="size-4" /></Button>}
    </div>
  </div>
}
function Heading({ title, desc }: { title: string; desc: string }) { return <div className="mb-5"><h2 className="text-xl font-semibold tracking-tight">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{desc}</p></div> }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div className="space-y-1.5"><Label className="text-sm">{label}</Label>{children}</div> }
function TripStep({ pickup, setPickup, dropoff, setDropoff, pickupDate, setPickupDate, pickupTime, setPickupTime, today, stops, setStops, stopPricing }: { pickup: PlaceSelection | null; setPickup: (value: PlaceSelection | null) => void; dropoff: PlaceSelection | null; setDropoff: (value: PlaceSelection | null) => void; pickupDate: string; setPickupDate: (value: string) => void; pickupTime: string; setPickupTime: (value: string) => void; today: string; stops: PlaceSelection[]; setStops: (value: PlaceSelection[]) => void; stopPricing: StopPricing }) {
  const [dateOpen, setDateOpen] = useState(false)
  const isToday = pickupDate === today
  // For a same-day pickup, the earliest selectable slot is "now" rounded up to the
  // 15-minute grid — not an arbitrary slot further out.
  const minTimeToday = minPickupTimeToday()
  const availableTimes = isToday ? TIME_SLOTS.filter((t) => t >= minTimeToday) : TIME_SLOTS
  function handleDateChange(value: string) {
    if (value && value < today) { toast.error("Pickup date can't be in the past."); setPickupDate(today); return }
    setPickupDate(value)
  }
  function handleTimeChange(value: string) {
    if (isToday && value && value < minTimeToday) { toast.error("Pickup time can't be in the past."); setPickupTime(minTimeToday); return }
    setPickupTime(value)
  }
  function addStop() { if (stops.length < MAX_STOPS) setStops([...stops, { placeId: "", address: "", lat: NaN, lng: NaN }]) }
  function updateStop(index: number, value: PlaceSelection) { setStops(stops.map((s, i) => (i === index ? value : s))) }
  function removeStop(index: number) { setStops(stops.filter((_, i) => i !== index)) }
  return <div><Heading title="Plan your trip" desc="Set where we collect you and where you are heading." /><div className="sm:hidden"><RouteCard pickup={pickup} dropoff={dropoff} stops={stops} maxStops={MAX_STOPS} pricePerStop={stopPricing.pricePerStop} onPickupChange={setPickup} onDropoffChange={setDropoff} onStopsChange={setStops} /></div><div className="mt-4 grid gap-4 sm:mt-0 sm:grid-cols-2"><div className="hidden sm:contents"><Field label="Pickup location"><DestinationPicker defaultValue={pickup?.address} placeholder="Start typing a pickup address" onSelect={setPickup} onClear={() => setPickup(null)} /></Field><Field label="Drop-off location"><DestinationPicker defaultValue={dropoff?.address} placeholder="Start typing a drop-off address" onSelect={setDropoff} onClear={() => setDropoff(null)} /></Field></div><div className="grid grid-cols-2 gap-4 sm:contents"><Field label="Pickup date">
    <Popover open={dateOpen} onOpenChange={setDateOpen}>
      <PopoverTrigger render={<Button variant="outline" className="w-full justify-start gap-2 font-normal" />}>
        <CalendarIcon className="size-4 text-muted-foreground" />
        {pickupDate ? formatDate(pickupDate) : "Select date"}
      </PopoverTrigger>
      <PopoverContent align="start">
        <Calendar
          mode="single"
          required
          selected={pickupDate ? new Date(`${pickupDate}T00:00:00`) : undefined}
          onSelect={(date) => { if (!date) return; handleDateChange(localDate(date)); setDateOpen(false) }}
          disabled={{ before: new Date(`${today}T00:00:00`) }}
        />
      </PopoverContent>
    </Popover>
  </Field><Field label="Pickup time">
    <TimePicker value={pickupTime} onChange={handleTimeChange} times={availableTimes} />
  </Field></div></div>
  <div className="mt-6 hidden sm:block">
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm font-medium">Stops along the way (optional)</p>
      {stopPricing.pricePerStop > 0 && <span className="text-xs text-muted-foreground">+{formatCurrency(stopPricing.pricePerStop)} per stop</span>}
    </div>
    {stops.length > 0 && <div className="mt-2 space-y-2">
      {stops.map((stop, index) => (
        <div key={index} className="flex items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium text-muted-foreground">{index + 1}</span>
          <div className="flex-1"><DestinationPicker defaultValue={stop.address} placeholder={`Stop ${index + 1} address`} onSelect={(place) => updateStop(index, place)} onClear={() => updateStop(index, { placeId: "", address: "", lat: NaN, lng: NaN })} /></div>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => removeStop(index)} aria-label={`Remove stop ${index + 1}`}><X className="size-4" /></Button>
        </div>
      ))}
    </div>}
    {stops.length < MAX_STOPS && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={addStop}><MapPinPlus className="size-4" />Add a stop</Button>}
  </div>
  </div>
}
type VehicleStepProps = {
  vehicleId: string
  setVehicleId: (value: string) => void
  vehicles: VehicleClass[]
  loading: boolean
  routeError: boolean
  onRetryRoute: () => void
  promotion: SitePromotion
  returnDiscount: ReturnTripDiscount
  priceFor: (item: VehicleClass, withReturn: boolean, beforeOffers?: boolean) => JourneyPrice | null
  wantsReturn: boolean
  setWantsReturn: (value: boolean) => void
  returnValid: boolean
  returnLoading: boolean
  returnError: boolean
  onRetryReturn: () => void
  returnFields: React.ReactNode
  returnPickupAddress: string
  returnDropoffAddress: string
}
function VehicleStep({ vehicleId, setVehicleId, vehicles, loading, routeError, onRetryRoute, promotion, returnDiscount, priceFor, wantsReturn, setWantsReturn, returnValid, returnLoading, returnError, onRetryReturn, returnFields, returnPickupAddress, returnDropoffAddress }: VehicleStepProps) {
  // Every figure here is the whole booking as it will be charged (lib/pricing.ts): one way, or —
  // on a return — both legs together, so the price picked here is the price paid at the end.
  const priceOf = (item: VehicleClass) => {
    const current = priceFor(item, wantsReturn)
    const withReturn = wantsReturn ? current : priceFor(item, true)
    const before = current ? priceFor(item, wantsReturn, true) : null
    return { current, withReturn, before }
  }
  // "Add return trip" on a card books that vehicle as a return; the date/time fields above the
  // cards then ask for the return pickup if it isn't set yet.
  function addReturn(item: VehicleClass) {
    setVehicleId(item.id)
    setWantsReturn(true)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  const pricePending = loading || (wantsReturn && returnLoading)
  const discounted = promotion.active || (wantsReturn && returnDiscount.active)

  const mainPrice = (item: VehicleClass, size: "sm" | "lg") => {
    const { current, before } = priceOf(item)
    if (!current) {
      // No price yet and nothing has failed: it's on its way (this also covers the first render,
      // before the route lookup has even started).
      const failed = routeError || (wantsReturn && returnError)
      if (pricePending || !failed) return <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Pricing…</span>
      // No route (it failed): the lowest fare the vehicle can be, as before.
      return <span className={cn("font-semibold", size === "lg" ? "text-[17px] tracking-[-0.01em]" : "")}>{routeError && !wantsReturn ? `from ${formatCurrency(item.minFare)}` : "—"}</span>
    }
    return <>
      {wantsReturn && <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Return total</span>}
      <span className="flex items-baseline gap-1.5">
        {before && before.total > current.total && <span className={cn("text-muted-foreground line-through", size === "lg" ? "text-xs" : "text-sm")}>{formatCurrency(before.total)}</span>}
        <span className={cn("font-semibold", size === "lg" && "text-[17px] tracking-[-0.01em]", discounted && "text-primary")}>{formatCurrency(current.total)}</span>
      </span>
      {wantsReturn && current.returnLeg && <span className="text-[11px] text-muted-foreground">{formatCurrency(current.outbound.total)} out + {formatCurrency(current.returnLeg.total)} back</span>}
    </>
  }
  // On a one-way booking, the price of the same vehicle as a return — tap it to switch.
  const returnOffer = (item: VehicleClass) => {
    if (wantsReturn) return null
    const { current, withReturn } = priceOf(item)
    if (!current) return null
    if (returnError) return null
    return <button type="button" onClick={() => addReturn(item)} aria-label={withReturn ? `Add return trip in the ${item.name}: ${formatCurrency(withReturn.total)} in total` : `Add return trip in the ${item.name}`}
      className="relative z-10 inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/10 active:scale-95">
      <Repeat className="size-3" />
      {withReturn ? <>Return: {formatCurrency(withReturn.total)}</> : returnLoading ? <>Return: <Loader2 className="size-3 animate-spin" /></> : "Add return"}
    </button>
  }

  return <div>
    <Heading title="Pick your vehicle" desc={loading ? "Calculating your route…" : "Fares are fixed and include all taxes, tolls, and gratuity."} />

    {/* Trip type — same control as the homepage quote form. */}
    <div role="radiogroup" aria-label="Trip type" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-secondary p-1">
      {([[false, "One Way", ArrowRight], [true, "Return Trip", Repeat]] as const).map(([value, label, Icon]) => {
        const active = wantsReturn === value
        return <button key={label} type="button" role="radio" aria-checked={active} onClick={() => setWantsReturn(value)}
          className={cn("flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors", active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          <Icon aria-hidden className={cn("size-4", active && "text-amber-400")} />{label}
        </button>
      })}
    </div>

    {wantsReturn && <div className={cn("mb-4 rounded-2xl border p-4", returnValid ? "border-primary/30 bg-primary/5" : "border-primary bg-primary/5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{returnValid ? "Your return pickup" : "When should we pick you up for the return?"}</p>
        {returnDiscount.active && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{returnDiscount.discountPercent}% off the return</span>}
      </div>
      {returnPickupAddress && returnDropoffAddress && <p className="mt-1 text-xs text-muted-foreground">{returnPickupAddress} → {returnDropoffAddress}</p>}
      <div className="mt-3">{returnFields}</div>
      <button type="button" onClick={() => setWantsReturn(false)} className="mt-3 text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground">Switch back to one way</button>
    </div>}

    {(routeError || (returnError && (wantsReturn || !loading))) && !pricePending && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm">
      <span className="flex items-center gap-2"><AlertCircle className="size-4 shrink-0 text-destructive" />{routeError ? "We couldn't calculate your route, so prices aren't final yet." : "We couldn't price the return journey."}</span>
      <Button type="button" size="sm" variant="outline" onClick={routeError ? onRetryRoute : onRetryReturn}>Try again</Button>
    </div>}

    {/* Phones: comparison list. A card is a full-size select button underneath its content, so the
        return offer inside it can be its own button (buttons can't nest). */}
    <div className="flex flex-col gap-2.5 sm:hidden">
      {vehicles.map((item, index) => {
        const selected = item.id === vehicleId
        return <div key={item.id}
          className={cn("animate-card-in relative flex w-full items-center gap-3 rounded-xl border bg-card p-2.5 text-left", selected ? "border-primary" : "border-border")}
          style={{ borderWidth: selected ? "1.5px" : "1px", boxShadow: selected ? "0 0 0 3px oklch(0.48 0.16 256 / 0.12)" : undefined, animationDelay: `${index * 60}ms` }}>
          <button type="button" onClick={() => setVehicleId(item.id)} aria-pressed={selected} aria-label={`Select ${item.name}`} className="absolute inset-0 rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />
          <span className="relative flex size-[58px] w-21 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary pointer-events-none">
            <Image src={item.image || "/placeholder.svg"} alt={vehicleImageAlt(item)} width={76} height={52} className="h-[52px] w-[76px] object-contain" />
          </span>
          <span className="pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[15px] font-semibold tracking-[-0.005em]">{item.name}</span>
            <span className="flex items-center gap-2.5 text-[12.5px] text-muted-foreground">
              <span className="flex items-center gap-1"><Users className="size-3.5" />{item.capacity}</span>
              <span className="flex items-center gap-1"><Briefcase className="size-3.5" />{item.luggage}</span>
              {item.handLuggage ? <span className="flex items-center gap-1" title="Hand bags"><Backpack className="size-3.5" />{item.handLuggage}</span> : null}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1 text-right">
            <span className="pointer-events-none flex flex-col items-end">{mainPrice(item, "lg")}</span>
            {returnOffer(item)}
            {selected && <span className="pointer-events-none flex size-5 items-center justify-center rounded-full bg-primary"><Check className="size-3 text-primary-foreground" strokeWidth={3.5} /></span>}
          </span>
        </div>
      })}
    </div>

    {/* Wider screens keep the picture cards. */}
    <div className="hidden gap-4 sm:grid sm:grid-cols-2">
      {vehicles.map((item, index) => {
        const selected = item.id === vehicleId
        // Unselected cards stay the same white card + secondary image panel as the selected one —
        // selection is a soft primary halo + corner check mark, not a competing flat-color fill.
        return <div key={item.id}
          className={cn("animate-card-in relative overflow-hidden rounded-2xl border bg-card text-left", selected ? "border-primary" : "border-border")}
          style={{ borderWidth: selected ? "1.5px" : "1px", boxShadow: selected ? "0 0 0 3px oklch(0.48 0.16 256 / 0.12), 0 6px 16px oklch(0.48 0.16 256 / 0.14)" : "0 1px 2px oklch(0.21 0.03 256 / 0.04)", animationDelay: `${index * 150}ms` }}>
          <button type="button" onClick={() => setVehicleId(item.id)} aria-pressed={selected} aria-label={`Select ${item.name}`} className="absolute inset-0 z-[1] rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary" />
          <div className="relative aspect-[4/3] bg-secondary">
            <Image src={item.image || "/placeholder.svg"} alt={vehicleImageAlt(item)} fill className="object-contain p-1.5" sizes="(max-width: 640px) 100vw, 320px" />
            {selected && <span className="absolute right-2.5 top-2.5 flex size-6 items-center justify-center rounded-full bg-primary shadow-sm"><Check className="size-3.5 text-primary-foreground" strokeWidth={3} /></span>}
          </div>
          <div className="p-4"><h3 className="font-semibold">{item.name}</h3><div className="mt-1 flex gap-3 text-xs text-muted-foreground"><span className="flex items-center gap-1"><Users className="size-3.5" />{item.capacity}</span><span className="flex items-center gap-1"><Briefcase className="size-3.5" />{item.luggage}</span>{item.handLuggage ? <span className="flex items-center gap-1" title="Hand bags"><Backpack className="size-3.5" />{item.handLuggage}</span> : null}</div><div className="my-3 border-t border-border" />
            <div className="flex flex-col items-start gap-0.5">{mainPrice(item, "sm")}</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {promotion.active && <span className="inline-block rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{promotion.discountPercent}% off</span>}
              <span className="relative z-[2]">{returnOffer(item)}</span>
            </div>
          </div>
        </div>
      })}
    </div>
  </div>
}
function DetailsStep(props: any) { return <div><Heading title="Passenger details" desc="We'll send your confirmation and driver details to your email." /><div className="grid gap-4 sm:grid-cols-2">{props.customer ? <><div className="rounded-xl border bg-secondary/40 px-4 py-3 text-sm sm:col-span-2"><p className="text-muted-foreground">Booking as</p><p className="font-medium">{props.customer.name}</p><p className="text-muted-foreground">{props.customer.email}{props.customer.phone && ` · ${props.customer.phone}`}</p></div>{/* Google sign-ups have no phone yet; the driver needs one. */}{!props.customer.phone && <Field label="Phone"><Input type="tel" value={props.phone} onChange={(e) => props.setPhone(e.target.value)} /></Field>}</> : <><Field label="Full name"><Input value={props.customerName} onChange={(e) => props.setCustomerName(e.target.value)} /></Field><Field label="Email"><Input type="email" value={props.email} onChange={(e) => props.setEmail(e.target.value)} /></Field><Field label="Phone"><Input type="tel" value={props.phone} onChange={(e) => props.setPhone(e.target.value)} /></Field></>}<Field label="Flight number (optional)"><Input value={props.flightNumber} onChange={(e) => props.setFlightNumber(e.target.value.toUpperCase())} /></Field><div className="grid grid-cols-2 gap-4 sm:contents"><Field label="Passengers"><Select value={String(props.passengers)} onValueChange={(value) => props.setPassengers(Number(value))}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Array.from({ length: props.maxCapacity }, (_, index) => index + 1).map((value) => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}</SelectContent></Select></Field><Field label="Bags"><Select value={String(Math.min(props.bags, props.maxLuggage))} onValueChange={(value) => props.setBags(Number(value))}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Array.from({ length: props.maxLuggage + 1 }, (_, index) => index).map((value) => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}</SelectContent></Select></Field></div><div className="sm:col-span-2"><p className="mb-2 text-sm font-medium">Trip add-ons</p><div className="grid gap-2 sm:grid-cols-2">{props.addOns.map((addOn: BookingAddOn) => {
              const checked = props.selectedAddOnIds.includes(addOn.id)
              // Same selectable-card language as the payment method picker below (border-primary +
              // ring + tint when picked) instead of a bare, unstyled native checkbox.
              const description = addOnDescription(addOn.name)
              const tooltipId = `add-on-tip-${addOn.id}`
              // Hover (desktop) / tap (touch) shows the add-on's detail in a floating tooltip.
              return <AddOnTooltip key={addOn.id} id={tooltipId} content={description}><label className={cn("flex h-full cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5 text-sm", checked ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card")}>
                <span className="flex items-center gap-3">
                  <input type="checkbox" className="sr-only" aria-describedby={description ? tooltipId : undefined} checked={checked} onChange={() => props.setSelectedAddOnIds(checked ? props.selectedAddOnIds.filter((id: string) => id !== addOn.id) : [...props.selectedAddOnIds, addOn.id])} />
                  <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-[4px] border", checked ? "border-primary bg-primary text-primary-foreground" : "border-border text-transparent")}><Check className="size-3.5" strokeWidth={3} /></span>
                  <span className="font-medium">{addOn.name}</span>
                </span>
                <span className={cn("font-medium", checked && "text-primary")}>{addOn.price === 0 ? "Free" : formatCurrency(addOn.price)}</span>
              </label></AddOnTooltip>
            })}</div></div><div className="sm:col-span-2"><Field label="Notes for your driver (optional)"><Textarea value={props.notes} onChange={(e) => props.setNotes(e.target.value)} rows={3} /></Field></div></div><ReturnTripOption {...props} /></div> }
// The return date/time pickers. The earliest return is just after the outbound pickup (and never in
// the past) — the same rule as the homepage quote form (returnTimeSlots).
function ReturnDateTimeFields({ pickupDate, pickupTime, today, returnDate, setReturnDate, returnTime, setReturnTime }: { pickupDate: string; pickupTime: string; today: string; returnDate: string; setReturnDate: (value: string) => void; returnTime: string; setReturnTime: (value: string) => void }) {
  const [returnDateOpen, setReturnDateOpen] = useState(false)
  const minReturnDate = pickupDate && pickupDate > today ? pickupDate : today
  const returnAvailableTimes = returnTimeSlots(pickupDate, pickupTime, returnDate, today)
  function handleReturnDateChange(value: string) {
    if (value && value < minReturnDate) { toast.error("Return date can't be before your pickup date."); setReturnDate(minReturnDate); return }
    setReturnDate(value)
  }
  function handleReturnTimeChange(value: string) {
    if (value && !returnAvailableTimes.includes(value)) { toast.error("Your return must be after your pickup."); return }
    setReturnTime(value)
  }
  return <div className="grid grid-cols-2 gap-4">
    <Field label="Return date">
      <Popover open={returnDateOpen} onOpenChange={setReturnDateOpen}>
        <PopoverTrigger render={<Button variant="outline" className="w-full justify-start gap-2 font-normal" />}>
          <CalendarIcon className="size-4 text-muted-foreground" />
          {returnDate ? formatDate(returnDate) : "Select date"}
        </PopoverTrigger>
        <PopoverContent align="start">
          <Calendar
            mode="single"
            required
            selected={returnDate ? new Date(`${returnDate}T00:00:00`) : undefined}
            onSelect={(date) => { if (!date) return; handleReturnDateChange(localDate(date)); setReturnDateOpen(false) }}
            disabled={{ before: new Date(`${minReturnDate}T00:00:00`) }}
          />
        </PopoverContent>
      </Popover>
    </Field>
    <Field label="Return time">
      <TimePicker value={returnTime} onChange={handleReturnTimeChange} times={returnAvailableTimes} />
    </Field>
  </div>
}
function ReturnTripOption(props: any) {
  const { pickup, dropoff, wantsReturn, setWantsReturn, returnDiscount, returnAddressSame, setReturnAddressSame, returnPickup, setReturnPickup, returnDropoff, setReturnDropoff, returnLegPrice, returnFields } = props
  const returnFare: number | null = returnLegPrice ? returnLegPrice.total : null
  const savings: number = returnLegPrice ? returnLegPrice.returnDiscountAmount : 0

  return <div className={cn("mt-6 rounded-2xl border-2 p-4 sm:p-5", wantsReturn ? "border-primary bg-primary/5" : "border-primary/40 bg-primary/5")}>
    <label className="flex cursor-pointer items-start gap-3">
      <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Repeat className="size-5" />
      </span>
      <span className="flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold">Add a return trip</span>
          {returnDiscount.active && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{returnDiscount.discountPercent}% OFF</span>}
        </span>
        <span className="mt-1 block text-sm font-medium text-foreground">
          {returnDiscount.active && savings > 0
            ? `Book now and save ${formatCurrency(savings)} on your return leg.`
            : returnDiscount.active
              ? `Save ${returnDiscount.discountPercent}% on your return leg.`
              : "We'll drive you back too — just pick a date, time, and locations."}
        </span>
      </span>
      {/* Same custom rounded checkbox as the trip add-ons below, instead of the browser's square
          native one. */}
      <input type="checkbox" className="sr-only" checked={wantsReturn} onChange={(e) => setWantsReturn(e.target.checked)} />
      <span className={cn("mt-1.5 flex size-5 shrink-0 items-center justify-center rounded-[4px] border", wantsReturn ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-transparent")}><Check className="size-3.5" strokeWidth={3} /></span>
    </label>
    {wantsReturn && <div className="mt-4 border-t border-primary/20 pt-4">
      <p className="mb-2 text-sm font-medium">Return locations</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => setReturnAddressSame(true)} className={cn("rounded-xl border p-3 text-left text-sm", returnAddressSame ? "border-primary bg-primary/5 ring-1 ring-primary font-medium" : "border-border bg-card text-muted-foreground")}>
          Same as above (reversed)
          {returnAddressSame && dropoff && pickup && <span className="mt-0.5 block text-xs text-muted-foreground">{dropoff.address} → {pickup.address}</span>}
        </button>
        <button type="button" onClick={() => setReturnAddressSame(false)} className={cn("rounded-xl border p-3 text-left text-sm", !returnAddressSame ? "border-primary bg-primary/5 ring-1 ring-primary font-medium" : "border-border bg-card text-muted-foreground")}>
          Different addresses
        </button>
      </div>
      {!returnAddressSame && <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Return pickup location"><DestinationPicker defaultValue={returnPickup?.address} placeholder="Start typing a pickup address" onSelect={setReturnPickup} onClear={() => setReturnPickup(null)} /></Field>
        <Field label="Return drop-off location"><DestinationPicker defaultValue={returnDropoff?.address} placeholder="Start typing a drop-off address" onSelect={setReturnDropoff} onClear={() => setReturnDropoff(null)} /></Field>
      </div>}
      <div className="mt-4">{returnFields}</div>
      {returnFare != null && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary/10 px-3.5 py-2.5">
        <span className="text-sm font-medium">Return leg fare</span>
        <span className="flex items-baseline gap-1.5">
          {savings > 0 && <span className="text-sm text-muted-foreground line-through">{formatCurrency(returnFare + savings)}</span>}
          <span className="text-lg font-semibold text-primary">{formatCurrency(returnFare)}</span>
          {savings > 0 && <span className="text-xs font-medium text-primary">save {formatCurrency(savings)}</span>}
        </span>
      </div>}
    </div>}
  </div>
}
function ReviewStep(props: any) {
  const journey: JourneyPrice | null = props.journey
  const rows = [
    [props.wantsReturn ? "Outbound" : "Route", `${props.pickup} → ${props.dropoff}`],
    ...(props.stops.length ? [["Stops", `${props.stops.map((s: PlaceSelection, i: number) => `${i + 1}. ${s.address}`).join(", ")}${journey && journey.outbound.stopsTotal > 0 ? ` (+${formatCurrency(journey.outbound.stopsTotal)})` : ""}`]] : []),
    ["Pickup", `${formatDate(props.pickupDate)} at ${props.pickupTime}`],
    ...(props.wantsReturn ? [["Return", `${props.returnPickupAddress} → ${props.returnDropoffAddress}`], ["Return pickup", `${formatDate(props.returnDate)} at ${props.returnTime}`]] : []),
    ["Vehicle", props.vehicle],
    ["Party", `${props.passengers} passenger${props.passengers === 1 ? "" : "s"}, ${props.bags} bag${props.bags === 1 ? "" : "s"}`],
    ["Add-ons", props.addOns.length ? props.addOns.map((addOn: BookingAddOn) => `${addOn.name} (${addOn.price === 0 ? "Free" : formatCurrency(addOn.price)})`).join(", ") : "None"],
    ["Passenger", props.customerName],
    ["Contact", `${props.email} · ${props.phone}`],
  ]
  return <div><Heading title="Review your trip" desc="Double-check the details below, then confirm your booking." /><div className="divide-y rounded-2xl border bg-card">{rows.map(([label, value]) => <div key={label} className="flex justify-between gap-3 px-5 py-3.5 text-sm"><span className="shrink-0 text-muted-foreground">{label}</span><span className="text-right font-medium">{value}</span></div>)}</div>
  {/* The price breakdown — the same figures the vehicle cards and summary showed, and what's charged. */}
  <div className={cn("mt-6 rounded-2xl border p-4", props.wantsReturn ? "border-primary/30 bg-primary/5" : "bg-card")}>
    {journey ? <div className="space-y-2 text-sm">
      {props.wantsReturn && journey.returnLeg ? <>
        <div className="flex justify-between gap-3"><span className="text-muted-foreground">Outbound · {formatDate(props.pickupDate)} {props.pickupTime}</span><span className="font-medium">{formatCurrency(journey.outbound.total)}</span></div>
        <div className="flex justify-between gap-3"><span className="flex flex-wrap items-center gap-1.5 text-muted-foreground"><Repeat className="size-3.5 text-primary" />Return · {formatDate(props.returnDate)} {props.returnTime}{props.returnDiscount.active && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{props.returnDiscount.discountPercent}% off</span>}</span><span className="font-medium">{formatCurrency(journey.returnLeg.total)}</span></div>
      </> : null}
      {props.appliedPromo && journey.outbound.discountAmount > 0 && <p className="text-xs text-muted-foreground">Includes promo {props.appliedPromo.code} (−{formatCurrency(journey.outbound.discountAmount)}{props.wantsReturn ? " on the outbound" : ""})</p>}
      <div className={cn("flex items-end justify-between gap-3", props.wantsReturn && "border-t border-primary/20 pt-3")}><span className="font-semibold">{props.wantsReturn ? "Return total" : "Total"}</span><span className="text-xl font-semibold">{formatCurrency(journey.total)}</span></div>
    </div> : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Calculating your fare…</p>}
  </div>
  <div className="mt-6"><p className="mb-2 text-sm font-medium">How would you like to pay?</p><PaymentMethodPicker value={props.paymentMethod} onChange={props.setPaymentMethod} /><p className="mt-2 text-xs text-muted-foreground">{props.wantsReturn ? "Applies to both your outbound and return trip." : ""}</p></div></div>
}
export function PaymentMethodPicker({ value, onChange }: { value: PaymentMethod; onChange: (value: PaymentMethod) => void }) {
  const options: { id: PaymentMethod; icon: typeof CreditCard; title: string; desc: string }[] = [
    { id: "card", icon: CreditCard, title: "Pay securely", desc: "Redirected to Stripe's secure checkout after you confirm." },
    { id: "cash", icon: Banknote, title: "Pay cash to driver", desc: "Settle the fare with your driver at the end of the trip." },
  ]
  return <div className="grid gap-3 sm:grid-cols-2">{options.map((option) => { const selected = option.id === value; return <button key={option.id} type="button" onClick={() => onChange(option.id)} className={cn("flex items-start gap-3 rounded-2xl border p-4 text-left", selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card")}><span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", selected ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}><option.icon className="size-4" /></span><span><span className="block text-sm font-semibold">{option.title}</span><span className="mt-0.5 block text-xs text-muted-foreground">{option.desc}</span></span></button> })}</div>
}
function Summary({ showMap, pickup, dropoff, stops, journey, journeyBeforeOffers, priceLoading, vehicle, pickupDate, pickupTime, promotion, promoInput, setPromoInput, appliedPromo, promoPending, onApplyPromo, onRemovePromo, wantsReturn, returnDate, returnTime, returnDiscount, paymentMethod, distanceMiles, durationMinutes, distanceLoading }: { showMap: boolean; pickup: PlaceSelection | null; dropoff: PlaceSelection | null; stops: PlaceSelection[]; journey: JourneyPrice | null; journeyBeforeOffers: JourneyPrice | null; priceLoading: boolean; vehicle?: VehicleClass; pickupDate: string; pickupTime: string; promotion: SitePromotion; promoInput: string; setPromoInput: (value: string) => void; appliedPromo: AppliedPromo | null; promoPending: boolean; onApplyPromo: () => void; onRemovePromo: () => void; wantsReturn: boolean; returnDate: string; returnTime: string; returnDiscount: ReturnTripDiscount; paymentMethod: PaymentMethod; distanceMiles: number | null; durationMinutes: number | null; distanceLoading: boolean }) {
  const routeBadge = distanceMiles != null ? `${formatMiles(distanceMiles)}${durationMinutes != null ? ` · ~${formatDuration(durationMinutes)}` : ""}` : undefined
  const outbound = journey?.outbound
  const returnLeg = journey?.returnLeg
  // Vehicle fare with the congestion charge folded in (it isn't broken out as its own line).
  const fare = outbound ? outbound.vehicleFare + outbound.congestionCharge : null
  const fareBefore = journeyBeforeOffers ? journeyBeforeOffers.outbound.vehicleFare + journeyBeforeOffers.outbound.congestionCharge : null
  const offers = [promotion.active && `${promotion.discountPercent}% site-wide discount`, wantsReturn && returnDiscount.active && `${returnDiscount.discountPercent}% return-trip discount`].filter(Boolean).join(" and ")
  return <aside className="h-fit min-w-0 space-y-4 lg:sticky lg:top-24">{showMap && pickup && dropoff && <TripMap originLat={pickup.lat} originLng={pickup.lng} originLabel={pickup.address} originTime={pickupTime || undefined} destLat={dropoff.lat} destLng={dropoff.lng} destLabel={dropoff.address} waypoints={stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))} routeBadge={routeBadge} /> }<div className="rounded-2xl border border-border/70 bg-card p-5"><h3 className="font-semibold">Trip summary</h3><div className="mt-4 space-y-3 text-sm"><Line label="Pickup" value={pickup?.address || "—"} />{stops.filter((s) => s.address).map((stop, i) => <Line key={i} label={`Stop ${i + 1}`} value={stop.address} />)}<Line label="Drop-off" value={dropoff?.address || "—"} /><Line label="When" value={pickupDate ? `${formatDate(pickupDate)} · ${pickupTime}` : "—"} />{wantsReturn && <Line label="Return" value={returnDate && returnTime ? `${formatDate(returnDate)} · ${returnTime}` : "—"} />}<Line label="Distance" value={distanceMiles != null ? formatMiles(distanceMiles) : distanceLoading ? "Calculating…" : "—"} /><Line label="Vehicle" value={vehicle?.name || "—"} />
    {fare != null && <div className="flex items-start justify-between gap-3"><span className="text-muted-foreground">{wantsReturn ? "Outbound fare" : "Fare"}</span><span className="text-right font-medium">{fareBefore != null && fareBefore > fare && <span className="mr-1.5 text-muted-foreground line-through">{formatCurrency(fareBefore)}</span>}<span className={cn(fareBefore != null && fareBefore > fare && "text-primary")}>{formatCurrency(fare)}</span></span></div>}
    {outbound && outbound.stopsTotal > 0 && <Line label={`Stops (${stops.length} × ${formatCurrency(outbound.stopsTotal / stops.length)})`} value={formatCurrency(outbound.stopsTotal)} />}
    {outbound && outbound.addOnsTotal > 0 && <Line label="Add-ons" value={formatCurrency(outbound.addOnsTotal)} />}
    {appliedPromo && outbound && outbound.discountAmount > 0 && <Line label={`Promo (${appliedPromo.code})`} value={`-${formatCurrency(outbound.discountAmount)}`} />}
    {returnLeg && <div className="flex items-start justify-between gap-3"><span className="text-muted-foreground">Return fare</span><span className="text-right font-medium">{journeyBeforeOffers?.returnLeg && journeyBeforeOffers.returnLeg.total > returnLeg.total && <span className="mr-1.5 text-muted-foreground line-through">{formatCurrency(journeyBeforeOffers.returnLeg.total)}</span>}<span className={cn(journeyBeforeOffers?.returnLeg && journeyBeforeOffers.returnLeg.total > returnLeg.total && "text-primary")}>{formatCurrency(returnLeg.total)}</span></span></div>}
  </div>{journey && <div className="mt-4 border-t pt-4">{appliedPromo ? <div className="flex items-center justify-between gap-2"><span className="font-mono text-sm font-medium">{appliedPromo.code}</span><Button size="sm" variant="ghost" onClick={onRemovePromo}>Remove</Button></div> : <div className="flex gap-2"><Input data-promo-input="" value={promoInput} onChange={(e) => setPromoInput(e.target.value.toUpperCase())} placeholder="Promo code" className="flex-1" /><Button size="sm" variant="outline" disabled={promoPending || !promoInput.trim()} onClick={onApplyPromo}>{promoPending ? <Loader2 className="size-4 animate-spin" /> : "Apply"}</Button></div>}</div>}
  <div className="mt-5 border-t pt-4"><div className="flex items-end justify-between"><span className="text-sm text-muted-foreground">{wantsReturn ? "Return total" : "Total fare"}</span><span className="text-2xl font-semibold">{journey ? formatCurrency(journey.total) : vehicle && priceLoading ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : "—"}</span></div>{journey && offers && <p className="mt-1 text-right text-xs text-primary">Includes {offers}</p>}{wantsReturn && <p className="mt-1 text-xs text-muted-foreground">{paymentMethod === "cash" ? "Booked as two separate trips, each paid in cash to your driver." : "Booked as two separate trips, charged together in one secure payment."}</p>}</div></div></aside>
}
function Line({ label, value }: { label: string; value: string }) { return <div className="flex items-start justify-between gap-3"><span className="text-muted-foreground">{label}</span><span className="text-right font-medium">{value}</span></div> }
