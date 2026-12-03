"use client"

import { AddOnTooltip } from "@/components/booking/add-on-tooltip"
import { addOnDescription, addOnIcon } from "@/lib/add-on-descriptions"
import { formatCurrency } from "@/lib/fleet"
import type { BookingAddOn } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Compact add-on picker for the quote form: small cards with a price badge, the name and a
 *  one-line description; the full description shows in a tooltip on hover (desktop) or tap (touch). */
export function JourneyAddOns({ addOns, selectedIds, onChange }: { addOns: BookingAddOn[]; selectedIds: string[]; onChange: (ids: string[]) => void }) {
  if (!addOns.length) return null
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Journey Add-ons:</span>
        <span className="text-xs text-muted-foreground">{selectedIds.length} selected</span>
      </div>
      <div className="grid grid-cols-1 gap-2 @min-[360px]:grid-cols-3">
        {/* Paid extras first, free ones (e.g. Child Seat) last. */}
        {[...addOns].sort((a, b) => Number(a.price === 0) - Number(b.price === 0)).map((addOn) => {
          const checked = selectedIds.includes(addOn.id)
          const description = addOnDescription(addOn.name)
          const Icon = addOnIcon(addOn.name)
          const tooltipId = `quote-add-on-tip-${addOn.id}`
          return (
            <AddOnTooltip key={addOn.id} id={tooltipId} content={description} className="min-w-0">
              {/* Narrow forms: one compact row per add-on (radio · name/description · price).
                  Wider forms (≥360px): three small cards (radio + price on top, name, one-line description).
                  The full description shows in the tooltip. */}
              <label className={cn(
                "grid h-full min-w-0 cursor-pointer items-center gap-x-2.5 gap-y-0.5 rounded-xl border p-2 transition-colors",
                "grid-cols-[auto_minmax(0,1fr)_auto] [grid-template-areas:'radio_name_badge'_'radio_desc_badge']",
                "@min-[360px]:grid-cols-[auto_minmax(0,1fr)] @min-[360px]:content-start @min-[360px]:gap-y-1.5 @min-[360px]:[grid-template-areas:'radio_badge'_'name_name'_'desc_desc']",
                checked ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-primary/40",
              )}>
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={checked}
                  aria-describedby={description ? tooltipId : undefined}
                  onChange={() => onChange(checked ? selectedIds.filter((id) => id !== addOn.id) : [...selectedIds, addOn.id])}
                />
                <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors [grid-area:radio]", checked ? "border-primary bg-primary" : "border-border")}>
                  {checked && <span className="size-1.5 rounded-full bg-primary-foreground" />}
                </span>
                <span className={cn("justify-self-end rounded-md px-1.5 py-0.5 text-[11px] font-semibold [grid-area:badge]", checked ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
                  {addOn.price === 0 ? "Free" : `+${formatCurrency(addOn.price)}`}
                </span>
                {/* Name on one line at a size that fits the whole name ("VIP Meet & Greet"); it only
                    wraps on a card too narrow for it. The description stays one truncated line, read in
                    full in the tooltip. */}
                <span className="flex min-w-0 items-center gap-1 text-[12px] font-semibold leading-tight tracking-tight text-foreground [grid-area:name]">
                  <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-words">{addOn.name}</span>
                </span>
                {description && <span className="truncate text-[10.5px] text-muted-foreground [grid-area:desc]">{description}</span>}
              </label>
            </AddOnTooltip>
          )
        })}
      </div>
    </div>
  )
}
