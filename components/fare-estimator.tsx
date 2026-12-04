"use client"

import { useEffect, useState } from "react"
import { ArrowRight, ArrowRightLeft, Calendar as CalendarIcon, MapPinPlus, Repeat, X } from "lucide-react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { DestinationPicker, type PlaceSelection } from "@/components/destination-picker"
import { RouteCard } from "@/components/route-search"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { TimePicker } from "@/components/ui/time-picker"
import { formatCurrency } from "@/lib/fleet"
import { formatDate, localDate, minPickupTimeToday, returnTimeSlots, TIME_SLOTS } from "@/lib/datetime"
import type { BookingAddOn, StopPricing } from "@/lib/types"
import { JourneyAddOns } from "@/components/booking/journey-add-ons"
import { QuotePartyFields, bootItems, luggageSummary, luggageTotal, type LuggageCounts } from "@/components/quote-party-fields"
import { toast } from "sonner"
import { clearQuoteDraft, readQuoteDraft, saveQuoteDraft } from "@/lib/quote-draft"

// The calendar (react-day-picker + date-fns, ~30 KB) only shows once the date popover opens, so it
// is kept out of the first load and fetched as soon as the visitor reaches for the date button.
const loadCalendar = () => import("@/components/ui/calendar").then((m) => m.Calendar)
const Calendar = dynamic(loadCalendar, { ssr: false, loading: () => <div className="h-[18.5rem] w-[15.5rem]" aria-busy="true" /> })

const NO_STOP_PRICING: StopPricing = { pricePerStop: 0, updatedAt: "" }
// Mirrors the server-side cap in lib/actions.ts and the booking flow's Trip step — keep in sync.
const MAX_STOPS = 3

export function FareEstimator({
  stopPricing = NO_STOP_PRICING,
  addOns = [],
  layout = "card",
  defaultDropoff,
  onContinue,
  extraParams,
  persist = true,
}: {
  stopPricing?: StopPricing
  /** Active booking add-ons, offered as "Journey Add-ons" and carried to /book pre-selected. */
  addOns?: BookingAddOn[]
  layout?: "card" | "hub"
  /** Prefills the To field, e.g. the airport on an airport page. */
  defaultDropoff?: PlaceSelection
  /** Called just before going to /book, e.g. for analytics. */
  onContinue?: () => void
  /** Extra query parameters carried to /book, e.g. the source place for attribution. */
  extraParams?: Record<string, string>
  /** Restores the trip last entered in any quote form or on /book (sessionStorage), and saves it on submit. On by default. */
  persist?: boolean
}) {
  const router = useRouter()
  const [pickup, setPickup] = useState<PlaceSelection | null>(null)
  const [dropoff, setDropoff] = useState<PlaceSelection | null>(defaultDropoff ?? null)
  const [stops, setStops] = useState<PlaceSelection[]>([])
  const [selectedAddOnIds, setSelectedAddOnIds] = useState<string[]>([])
  const [passengers, setPassengers] = useState(1)
  const [returnTrip, setReturnTrip] = useState(false)
  const [luggage, setLuggage] = useState<LuggageCounts>({})
  const [pickupDate, setPickupDate] = useState("")
  const [pickupTime, setPickupTime] = useState("")
  const [dateOpen, setDateOpen] = useState(false)
  const [returnDate, setReturnDate] = useState("")
  const [returnTime, setReturnTime] = useState("")
  const [returnDateOpen, setReturnDateOpen] = useState(false)
  const today = localDate(new Date())
  const isToday = pickupDate === today
  // For a same-day pickup, the earliest selectable slot is "now" rounded up to the
  // 15-minute grid — not an arbitrary slot further out.
  const minTimeToday = minPickupTimeToday()
  const availableTimes = isToday ? TIME_SLOTS.filter((t) => t >= minTimeToday) : TIME_SLOTS
  // The return can't be before the outbound pickup, nor in the past.
  const minReturnDate = pickupDate && pickupDate > today ? pickupDate : today
  const returnTimes = returnTimeSlots(pickupDate, pickupTime, returnDate, today)
  const hasInput = Boolean(returnTrip || pickup || (dropoff && !defaultDropoff) || stops.length || pickupDate || pickupTime || selectedAddOnIds.length || passengers !== 1 || luggageTotal(luggage))

  // Read after mount, not in the useState initialisers: sessionStorage doesn't exist on the
  // server, and reading it during render would make the first client render differ from the HTML.
  useEffect(() => {
    if (!persist) return
    const draft = readQuoteDraft(localDate(new Date()))
    if (!draft) return
    // A page that fixes its own destination (an airport page) keeps it; everything else comes back.
    // If the saved pick-up is that same place (a trip from the airport), pick-up is left empty
    // rather than showing one place in both fields.
    const pickupIsFixedDropoff = Boolean(defaultDropoff && draft.pickup && draft.pickup.address === defaultDropoff.address)
    setPickup(pickupIsFixedDropoff ? null : draft.pickup)
    setDropoff(defaultDropoff ?? draft.dropoff)
    setStops(draft.stops)
    setPickupDate(draft.pickupDate)
    setPickupTime(draft.pickupTime)
    setReturnTrip(Boolean(draft.returnTrip))
    setReturnDate(draft.returnDate ?? "")
    setReturnTime(draft.returnTime ?? "")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persist])

  function clearForm() {
    setPickup(null)
    setDropoff(defaultDropoff ?? null)
    setStops([])
    setPickupDate("")
    setPickupTime("")
    setSelectedAddOnIds([])
    setPassengers(1)
    setLuggage({})
    setReturnTrip(false)
    setReturnDate("")
    setReturnTime("")
    clearQuoteDraft()
  }

  // Defends against the date having rolled over to a new day while the tab was open.
  useEffect(() => {
    if (pickupDate && pickupDate < today) setPickupDate(today)
  }, [pickupDate, today])

  // Moving the outbound later can leave the return before it: clear what no longer fits.
  useEffect(() => {
    if (returnDate && returnDate < minReturnDate) { setReturnDate(""); setReturnTime("") }
    else if (returnTime && !returnTimes.includes(returnTime)) setReturnTime("")
  }, [returnDate, returnTime, minReturnDate, returnTimes])

  // If a time was picked before the date (so it wasn't yet checked against the lead-time
  // floor), re-validate it once the date lands on today — otherwise a too-soon time can stay
  // selected. Mirrors the same effect in the booking flow's Trip step.
  useEffect(() => {
    if (pickupDate === today && pickupTime) {
      const minTime = minPickupTimeToday()
      if (pickupTime < minTime) setPickupTime(minTime)
    }
  }, [pickupDate, today])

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

  function continueToBooking() {
    if (!pickup || !dropoff || !pickupDate || !pickupTime) {
      toast.error("Add your route, date, and pickup time to see your fixed price.")
      return
    }
    if (returnTrip && (!returnDate || !returnTime)) {
      toast.error("Choose a date and time for your return trip.")
      return
    }
    const validStops = stops.filter((s) => s.address && Number.isFinite(s.lat) && Number.isFinite(s.lng))
    const params = new URLSearchParams({
      pickupAddress: pickup.address, pickupLat: String(pickup.lat), pickupLng: String(pickup.lng), pickupPlaceId: pickup.placeId,
      dropoffAddress: dropoff.address, dropoffLat: String(dropoff.lat), dropoffLng: String(dropoff.lng), dropoffPlaceId: dropoff.placeId,
      pickupDate, pickupTime,
      ...(validStops.length > 0 ? { stops: JSON.stringify(validStops) } : {}),
      ...(selectedAddOnIds.length > 0 ? { addOns: selectedAddOnIds.join(",") } : {}),
      // Party size and luggage prefill the booking's Details step; the luggage breakdown (incl.
      // wheelchair / pushchair) goes to the driver notes since bookings only store a bag count.
      passengers: String(passengers),
      // Opens /book with "Book a return trip" already ticked; the return date/time is picked there.
      ...(returnTrip ? { returnTrip: "1", returnDate, returnTime } : {}),
      ...(luggageTotal(luggage) > 0 ? { bags: String(bootItems(luggage)), notes: `Luggage: ${luggageSummary(luggage)}` } : {}),
      ...extraParams,
    })
    if (persist) saveQuoteDraft({ pickup, dropoff, stops: validStops, pickupDate, pickupTime, returnTrip, returnDate, returnTime })
    onContinue?.()
    router.push(`/book?${params.toString()}`)
  }

  return (
    <div
      className={`@container w-full overflow-hidden rounded-2xl border border-border/70 bg-card p-5 text-foreground shadow-xl shadow-primary/5 sm:p-6 ${
        layout === "hub" ? "lg:p-5" : ""
      }`}
    >
      <div role="radiogroup" aria-label="Trip type" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-secondary p-1">
        {([[false, "One Way", ArrowRight], [true, "Return Trip", Repeat]] as const).map(([value, label, Icon]) => {
          const active = returnTrip === value
          return (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setReturnTrip(value)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
                active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon aria-hidden className={`size-4 ${active ? "text-amber-400" : ""}`} />
              {label}
            </button>
          )
        })}
      </div>
      <div className="sm:hidden">
        <RouteCard bare pickup={pickup} dropoff={dropoff} stops={stops} maxStops={MAX_STOPS} pricePerStop={stopPricing.pricePerStop} onPickupChange={setPickup} onDropoffChange={setDropoff} onStopsChange={setStops} />
      </div>
      <div
        className={`hidden gap-4 sm:grid @min-[480px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @min-[480px]:items-end ${
          layout === "hub" ? "lg:gap-3" : ""
        }`}
      >
        <LocationField label="From" placeholder="Airport, address or postcode" value={pickup?.address} onSelect={setPickup} onClear={() => setPickup(null)} />
        <div className="hidden pb-2.5 items-center text-muted-foreground @min-[480px]:flex"><ArrowRightLeft className="size-4" /></div>
        <LocationField label="To" placeholder="Airport, address or postcode" value={dropoff?.address} onSelect={setDropoff} onClear={() => setDropoff(null)} />
      </div>
      <div className="mt-4 hidden sm:block">
        {stops.length > 0 && <div className="mb-2 space-y-2">
          {stops.map((stop, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium text-muted-foreground">{index + 1}</span>
              <div className="min-w-0 flex-1"><DestinationPicker defaultValue={stop.address} placeholder={`Stop ${index + 1} address`} onSelect={(place) => updateStop(index, place)} onClear={() => updateStop(index, { placeId: "", address: "", lat: NaN, lng: NaN })} /></div>
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => removeStop(index)} aria-label={`Remove stop ${index + 1}`}><X className="size-4" /></Button>
            </div>
          ))}
        </div>}
        {stops.length < MAX_STOPS && <Button type="button" variant="outline" size="sm" onClick={addStop}><MapPinPlus className="size-4" />Add a stop{stopPricing.pricePerStop > 0 && ` (${formatCurrency(stopPricing.pricePerStop)} each)`}</Button>}
      </div>
      <div
        className={`mt-4 grid grid-cols-2 gap-3 sm:gap-4 ${
          layout === "hub" ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-3" : ""
        }`}
      >
        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Date</Label>
          <Popover open={dateOpen} onOpenChange={setDateOpen}>
            <PopoverTrigger render={<Button variant="outline" className="w-full justify-start gap-2 font-normal" onPointerEnter={() => void loadCalendar()} onFocus={() => void loadCalendar()} />}>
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
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Time</Label>
          <TimePicker value={pickupTime} onChange={handleTimeChange} times={availableTimes} />
        </div>
      </div>
      {returnTrip && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Return Pickup Date</Label>
            <Popover open={returnDateOpen} onOpenChange={setReturnDateOpen}>
              <PopoverTrigger render={<Button variant="outline" className="w-full justify-start gap-2 font-normal" onPointerEnter={() => void loadCalendar()} onFocus={() => void loadCalendar()} />}>
                <CalendarIcon className="size-4 text-muted-foreground" />
                {returnDate ? formatDate(returnDate) : "Select date"}
              </PopoverTrigger>
              <PopoverContent align="start">
                <Calendar
                  mode="single"
                  required
                  selected={returnDate ? new Date(`${returnDate}T00:00:00`) : undefined}
                  onSelect={(date) => { if (!date) return; setReturnDate(localDate(date)); setReturnDateOpen(false) }}
                  disabled={{ before: new Date(`${minReturnDate}T00:00:00`) }}
                />
              </PopoverContent>
            </Popover>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-muted-foreground">Return Pickup Time</Label>
            <TimePicker value={returnTime} onChange={setReturnTime} times={returnTimes} />
          </div>
        </div>
      )}
      <QuotePartyFields passengers={passengers} onPassengersChange={setPassengers} luggage={luggage} onLuggageChange={setLuggage} />
      <JourneyAddOns addOns={addOns} selectedIds={selectedAddOnIds} onChange={setSelectedAddOnIds} />
      <Button className="mt-5 w-full bg-[#075fbd] font-bold text-white shadow-lg shadow-[#075fbd]/25 hover:bg-[#054d99]" size="lg" onClick={continueToBooking}>Get My Fixed Price <ArrowRight className="size-4" /></Button>
      {persist && hasInput && (
        <div className="mt-2 text-center">
          <button type="button" onClick={clearForm} className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            Clear form
          </button>
        </div>
      )}
    </div>
  )
}

function LocationField({ label, placeholder, value, onSelect, onClear }: { label: string; placeholder: string; value?: string; onSelect: (place: PlaceSelection) => void; onClear: () => void }) {
  return <div className="min-w-0 space-y-1.5"><Label className="text-xs font-medium text-muted-foreground">{label}</Label><DestinationPicker defaultValue={value} placeholder={placeholder} onSelect={onSelect} onClear={onClear} /></div>
}
