import type { BudgetResult } from './types'
import type { ProjectionPoint } from './projection'

export const DEFAULT_WITHDRAWAL_PCT = 4
const MIN_WITHDRAWAL_PCT = 3
const MAX_WITHDRAWAL_PCT = 5
const WITHDRAWAL_STEP = 0.25

/** Withdrawal rates offered in the picker: 3% to 5% in quarter-point steps. */
export const WITHDRAWAL_RATES: number[] = Array.from(
  { length: (MAX_WITHDRAWAL_PCT - MIN_WITHDRAWAL_PCT) / WITHDRAWAL_STEP + 1 },
  (_, i) => MIN_WITHDRAWAL_PCT + i * WITHDRAWAL_STEP,
)

/** Snap a saved or imported rate onto the picker's range so the select always has a match. */
export function normalizeWithdrawalPct(pct: unknown): number {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return DEFAULT_WITHDRAWAL_PCT
  const snapped = Math.round(pct / WITHDRAWAL_STEP) * WITHDRAWAL_STEP
  return Math.min(MAX_WITHDRAWAL_PCT, Math.max(MIN_WITHDRAWAL_PCT, snapped))
}

/** Yearly spending the budget plans for: needs plus wants, times twelve. */
export function budgetAnnualSpending(budget: BudgetResult): number {
  return budget.buckets.filter((b) => b.id !== 'savings').reduce((s, b) => s + b.amount, 0) * 12
}

/** Portfolio that covers a year of spending at the given withdrawal rate. 0 when there is nothing to cover. */
export function fireNumber(annualSpending: number, withdrawalPct: number): number {
  if (!(annualSpending > 0) || !(withdrawalPct > 0)) return 0
  return annualSpending / (withdrawalPct / 100)
}

/** What the portfolio has to pay for each year once other income is counted. */
export function fireGap(annualSpending: number, otherIncome: number): number {
  return Math.max(0, annualSpending - Math.max(0, otherIncome))
}

/** The FIRE number as a multiple of yearly spending: 4% is 25 times. */
export const spendingMultiple = (withdrawalPct: number): number => 100 / withdrawalPct

/** Return after inflation, as a decimal. */
export const realReturn = (returnPct: number, inflationPct: number): number => (1 + returnPct / 100) / (1 + inflationPct / 100) - 1

/**
 * Years of saving, from zero, until the portfolio covers your spending. Only the savings rate
 * matters: it sets both what you invest and what you live on. Rates are decimals. Null when it
 * never gets there.
 */
export function yearsToFire(savingsRate: number, real: number, withdrawalPct: number): number | null {
  if (savingsRate >= 1) return 0
  if (!(savingsRate > 0) || !(withdrawalPct > 0)) return null
  // Target portfolio, counted in years of savings.
  const target = (1 - savingsRate) / savingsRate / (withdrawalPct / 100)
  if (Math.abs(real) < 1e-9) return target
  const growth = 1 + target * real
  return growth > 0 ? Math.log(growth) / Math.log(1 + real) : null
}

export interface FireCrossing {
  /** Index into the balances; also the number of years from now. */
  index: number
  age: number
  /** Balance at that point, in the same units it was given. */
  balance: number
}

// Absorbs floating point drift so a balance that lands exactly on the target counts as reaching it.
const EPS = 0.005

/** First point whose balance reaches the target, or null if none does (or there is no target). */
export function findFireCrossing(balances: { age: number; balance: number }[], target: number): FireCrossing | null {
  if (!(target > 0)) return null
  const index = balances.findIndex((b) => b.balance >= target - EPS)
  return index === -1 ? null : { index, age: balances[index].age, balance: balances[index].balance }
}

export interface FireResult {
  /** FIRE number in today's dollars. */
  target: number
  /** The target in each point's nominal dollars, so it keeps its buying power across the chart. */
  nominalTargets: number[]
  crossing: (FireCrossing & { nominalBalance: number }) | null
}

/**
 * Compare a scenario's net worth against the FIRE number. Spending is entered in
 * today's dollars, so the comparison is too: each point's net worth is divided by
 * its deflator, the same way the projection's "today's dollars" view does it.
 */
export function fireTarget(points: ProjectionPoint[], scenario: 'foo' | 'pace', annualSpending: number, withdrawalPct: number): FireResult {
  const target = fireNumber(annualSpending, withdrawalPct)
  const real = points.map((p) => ({ age: p.age, balance: p[scenario].netWorth / p.deflator }))
  const hit = findFireCrossing(real, target)
  return {
    target,
    nominalTargets: points.map((p) => target * p.deflator),
    crossing: hit && { ...hit, nominalBalance: points[hit.index][scenario].netWorth },
  }
}
