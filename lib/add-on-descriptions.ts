import { Baby, Flower2, Sparkles, UserRound, type LucideIcon } from "lucide-react"

// Customer-facing detail for booking add-ons, shown in the hover/tap tooltip and on the quote
// form's add-on cards. Add-ons live in the database (admins can rename them), so we match on
// keywords in the name rather than on ids.
const DESCRIPTIONS: Array<{ match: (name: string) => boolean; text: string; icon: LucideIcon }> = [
  {
    match: (name) => name.includes("meet") && name.includes("greet"),
    text: "Your driver will meet you in the arrivals hall with a personalised name board, allowing up to 60 minutes of waiting time after your flight lands or your scheduled pick-up time.",
    icon: UserRound,
  },
  {
    match: (name) => name.includes("bouquet"),
    text: "A beautiful bouquet presented by your driver upon arrival.",
    icon: Flower2,
  },
  {
    match: (name) => name.includes("child seat") || name.includes("booster"),
    text: "Free upon request. Please specify your child's age when booking. Subject to availability; not guaranteed.",
    icon: Baby,
  },
]

function find(name: string) {
  const normalized = name.toLowerCase()
  return DESCRIPTIONS.find((entry) => entry.match(normalized))
}

export function addOnDescription(name: string): string | undefined {
  return find(name)?.text
}

export function addOnIcon(name: string): LucideIcon {
  return find(name)?.icon ?? Sparkles
}
