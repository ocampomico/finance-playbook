import type { Balances } from './projection'

/** Balances on one saved month. Net worth is the only figure always there; past months may have just that. */
export interface ProgressEntry {
  /** YYYY-MM */
  month: string
  netWorth: number
}

/** The projection as it stood when tracking started: net worth now and at the end of each year, in future dollars. */
export interface ProgressPlan {
  month: string
  yearly: number[]
}

export interface Progress {
  entries: ProgressEntry[]
  plan: ProgressPlan | null
}

export const NO_PROGRESS: Progress = { entries: [], plan: null }

const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s)
const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export const monthOf = (isoDate: string) => isoDate.slice(0, 7)

export const monthsBetween = (from: string, to: string) => {
  const [y1, m1] = from.split('-').map(Number)
  const [y2, m2] = to.split('-').map(Number)
  return (y2 - y1) * 12 + m2 - m1
}

/** Adds a month, or replaces it when it is already saved. The first one also sets the plan to compare with. */
export function saveMonth(p: Progress, entry: ProgressEntry, yearly: number[]): Progress {
  const entries = [...p.entries.filter((e) => e.month !== entry.month), entry].sort((a, b) => a.month.localeCompare(b.month))
  return { entries, plan: p.plan ?? { month: entry.month, yearly } }
}

/** What the plan expected for a month, or null outside its range. */
export function plannedAt(plan: ProgressPlan, month: string): number | null {
  const years = monthsBetween(plan.month, month) / 12
  if (years < 0 || years > plan.yearly.length - 1) return null
  const i = Math.floor(years)
  const next = plan.yearly[Math.min(i + 1, plan.yearly.length - 1)]
  return plan.yearly[i] + (next - plan.yearly[i]) * (years - i)
}

export const snapshot = (month: string, b: Balances): ProgressEntry => ({ month, netWorth: Math.round(b.netWorth) })

export function hydrateProgress(raw: unknown): Progress {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Progress>
  const entries = Array.isArray(r.entries) ? r.entries.filter((e) => isMonth(e?.month) && isNumber(e.netWorth)).map(({ month, netWorth }) => ({ month, netWorth })) : []
  entries.sort((a, b) => a.month.localeCompare(b.month))
  const plan = r.plan && isMonth(r.plan.month) && Array.isArray(r.plan.yearly) && r.plan.yearly.length > 0 && r.plan.yearly.every(isNumber) ? r.plan : null
  return { entries, plan }
}
