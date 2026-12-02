"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"

type Side = "right" | "left" | "bottom" | "top"
type Position = { top: number; left: number; side: Side; arrow: number }

const GAP = 10
const EDGE = 8

/**
 * Floating description beside an add-on card. Mouse: shows on hover. Touch/pen: shows on
 * tap and closes on a tap elsewhere. Keyboard: shows while the option has visible focus.
 * Rendered into <body> with fixed positioning so overflow-hidden parents can't clip it.
 */
export function AddOnTooltip({ id, content, children, className }: { id: string; content?: string; children: ReactNode; className?: string }) {
  const anchorRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const lastPointer = useRef<string>("mouse")
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<Position>({ top: 0, left: 0, side: "right", arrow: 0 })

  useEffect(() => setMounted(true), [])

  const place = useCallback(() => {
    const anchor = anchorRef.current, tip = tipRef.current
    if (!anchor || !tip) return
    const r = anchor.getBoundingClientRect()
    const w = tip.offsetWidth, h = tip.offsetHeight
    const vw = window.innerWidth, vh = window.innerHeight
    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))
    const centerY = r.top + r.height / 2, centerX = r.left + r.width / 2
    let side: Side, top: number, left: number
    if (r.right + GAP + w <= vw - EDGE) { side = "right"; left = r.right + GAP; top = clamp(centerY - h / 2, EDGE, vh - h - EDGE) }
    else if (r.left - GAP - w >= EDGE) { side = "left"; left = r.left - GAP - w; top = clamp(centerY - h / 2, EDGE, vh - h - EDGE) }
    else {
      side = r.bottom + GAP + h <= vh - EDGE || r.top - GAP - h < EDGE ? "bottom" : "top"
      top = side === "bottom" ? r.bottom + GAP : r.top - GAP - h
      left = clamp(centerX - w / 2, EDGE, vw - w - EDGE)
    }
    const arrow = side === "left" || side === "right" ? clamp(centerY - top, 12, h - 12) : clamp(centerX - left, 12, w - 12)
    setPos({ top, left, side, arrow })
  }, [])

  useLayoutEffect(() => { if (open) place() }, [open, place])

  useEffect(() => {
    if (!open) return
    const onOutside = (e: PointerEvent) => { if (!anchorRef.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    document.addEventListener("pointerdown", onOutside)
    document.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
      document.removeEventListener("pointerdown", onOutside)
      document.removeEventListener("keydown", onKey)
    }
  }, [open, place])

  if (!content) return <div className={className}>{children}</div>

  const offset = { right: "translate-x-1", left: "-translate-x-1", bottom: "translate-y-1", top: "-translate-y-1" }[pos.side]
  const arrowStyle = pos.side === "left" || pos.side === "right" ? { top: pos.arrow } : { left: pos.arrow }
  const arrowClass = { right: "-left-[5px] border-l border-b", left: "-right-[5px] border-r border-t", bottom: "-top-[5px] border-l border-t", top: "-bottom-[5px] border-r border-b" }[pos.side]

  return <>
    <div
      ref={anchorRef}
      className={className}
      onPointerDown={(e) => { lastPointer.current = e.pointerType }}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setOpen(true) }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse") setOpen(false) }}
      onClick={() => { if (lastPointer.current !== "mouse") setOpen(true) }}
      onFocus={(e) => { if (e.target.matches(":focus-visible")) setOpen(true) }}
      onBlur={() => { if (lastPointer.current === "mouse") setOpen(false) }}
    >
      {children}
    </div>
    {mounted && createPortal(
      <div
        ref={tipRef}
        id={id}
        role="tooltip"
        style={{ top: pos.top, left: pos.left }}
        className={cn(
          "pointer-events-none fixed z-50 w-64 max-w-[calc(100vw-16px)] rounded-xl border border-border/70 bg-popover px-3.5 py-2.5 text-xs leading-relaxed text-popover-foreground shadow-lg transition-[opacity,transform,visibility] duration-200 ease-out",
          open ? "visible translate-x-0 translate-y-0 opacity-100" : cn("invisible opacity-0", offset),
        )}
      >
        <span aria-hidden className={cn("absolute size-2.5 -translate-y-1/2 rotate-45 bg-popover border-border/70", (pos.side === "top" || pos.side === "bottom") && "-translate-x-1/2 translate-y-0", arrowClass)} style={arrowStyle} />
        <span className="relative">{content}</span>
      </div>,
      document.body,
    )}
  </>
}
