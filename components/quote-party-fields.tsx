"use client"

import { useState } from "react"
import { Accessibility, Baby, Briefcase, ChevronDown, Luggage, Minus, Plus, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

// Largest vehicle in the fleet (8-seater minibus) — see VEHICLE_CLASSES in lib/fleet.ts.
export const MAX_QUOTE_PASSENGERS = 8
// Per-type cap; the vehicle step limits the real total by the chosen vehicle's luggage space.
const MAX_PER_TYPE = 8

export const LUGGAGE_TYPES = [
  { id: "cabin", label: "Small/Cabin", icon: Briefcase },
  { id: "medium", label: "Medium Suitcase (20 kg)", icon: Luggage },
  { id: "large", label: "Large Suitcase (26 kg)", icon: Luggage },
  { id: "wheelchair", label: "Wheel Chair Foldable", icon: Accessibility },
  { id: "pushchair", label: "Pushchair Child", icon: Baby },
] as const

export type LuggageCounts = Partial<Record<(typeof LUGGAGE_TYPES)[number]["id"], number>>

export function luggageTotal(counts: LuggageCounts) {
  return Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0)
}

/** Items that need boot space — everything except small/cabin bags, which go in the cabin.
 *  This is the "bags" count the booking flow checks against a vehicle's luggage capacity. */
export function bootItems(counts: LuggageCounts) {
  return luggageTotal(counts) - (counts.cabin ?? 0)
}

/** "2 × Medium Suitcase (20 kg), 1 × Pushchair Child" — handed to the driver via booking notes. */
export function luggageSummary(counts: LuggageCounts) {
  return LUGGAGE_TYPES.filter((t) => (counts[t.id] ?? 0) > 0).map((t) => `${counts[t.id]} × ${t.label}`).join(", ")
}

export function QuotePartyFields({ passengers, onPassengersChange, luggage, onLuggageChange }: {
  passengers: number
  onPassengersChange: (value: number) => void
  luggage: LuggageCounts
  onLuggageChange: (value: LuggageCounts) => void
}) {
  const [open, setOpen] = useState(false)
  const total = luggageTotal(luggage)
  const set = (id: keyof LuggageCounts, n: number) => onLuggageChange({ ...luggage, [id]: Math.max(0, Math.min(MAX_PER_TYPE, n)) })

  return (
    <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4">
      <div className="space-y-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Passengers</Label>
        <Select value={String(passengers)} onValueChange={(value) => onPassengersChange(Number(value))}>
          <SelectTrigger className="w-full" aria-label="Passengers">
            <span className="flex items-center gap-2"><Users className="size-4 text-muted-foreground" /><SelectValue /></span>
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: MAX_QUOTE_PASSENGERS }, (_, i) => i + 1).map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Luggage</Label>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button variant="outline" className="w-full justify-between gap-2 font-normal" />}>
            <span className="flex min-w-0 items-center gap-2"><Luggage className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{total} selected</span></span>
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-2">
            <p className="px-2 pt-1 pb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Select luggage types</p>
            <div className="max-h-64 divide-y overflow-y-auto">
              {LUGGAGE_TYPES.map(({ id, label, icon: Icon }) => {
                const count = luggage[id] ?? 0
                return (
                  <div key={id} className="flex items-center justify-between gap-3 px-2 py-2.5">
                    <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary"><Icon className="size-3.5 text-muted-foreground" /></span>
                      <span className="leading-tight">{label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Button type="button" size="icon-xs" className="rounded-full" disabled={count === 0} onClick={() => set(id, count - 1)} aria-label={`Fewer ${label}`}><Minus /></Button>
                      <span className="w-4 text-center text-sm tabular-nums" aria-live="polite">{count}</span>
                      <Button type="button" size="icon-xs" className="rounded-full" disabled={count >= MAX_PER_TYPE} onClick={() => set(id, count + 1)} aria-label={`More ${label}`}><Plus /></Button>
                    </span>
                  </div>
                )
              })}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
