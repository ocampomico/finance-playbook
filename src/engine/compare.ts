import benchmarks from '../data/benchmarks.json'
import rates from '../data/rates.json'
import type { ProjectionSettings } from './projection'
import type { FooInputs, Profile } from './types'

export { benchmarks }

export interface CompareSettings {
  /** Two-letter state code, empty for the country only, or null to follow the paycheck's state. */
  state: string | null
  /** Before-tax income of everyone at home; null uses the salary, bonus, and RSUs entered. */
  householdIncome: number | null
}

export const DEFAULT_COMPARE: CompareSettings = { state: null, householdIncome: null }

export type MetricId = 'income' | 'netWorth' | 'retirement' | 'cash' | 'savingRate'

export interface Metric {
  id: MetricId
  unit: 'usd' | 'pct'
  /** Null when nothing has been entered yet. */
  you: number | null
  /** Null when the Census sample is too small to publish. Missing when there is no such figure. */
  state?: number | null
  us: number
  age?: number
}

const inBand = <T extends { from: number; to: number | null }>(bands: T[], age: number): T => bands.find((b) => b.to === null || age <= b.to) ?? bands[bands.length - 1]

export const ownIncome = (p: Profile) => p.salary + p.bonusAnnual + p.rsuAnnual + (p.partner?.salary ?? 0)

/** Everything entered except the home: accounts, cash, and goals, minus debt other than a mortgage. */
export function netWorthWithoutHome(foo: FooInputs, balances: ProjectionSettings['balances']): number {
  const invested = Object.values(balances).reduce((a, b) => a + b, 0)
  const goals = foo.goals.reduce((a, g) => a + g.balance, 0)
  const debt = foo.debts.filter((d) => d.kind !== 'mortgage').reduce((a, d) => a + d.balance, 0)
  return foo.cash + invested + goals - debt
}

export interface CompareInputs {
  profile: Profile
  foo: FooInputs
  balances: ProjectionSettings['balances']
  settings: CompareSettings
  /** Share of take-home saved, as a decimal, or null without a paycheck. */
  savingsRate: number | null
}

export function compareState(settings: CompareSettings, profile: Profile): string {
  const code = settings.state ?? profile.state
  return code in benchmarks.states ? code : ''
}

export function compare({ profile, foo, balances, settings, savingsRate }: CompareInputs): Metric[] {
  const { us, ages, incomeByAge, states } = benchmarks
  const local = (states as Record<string, { income: number; netWorth: number | null; cash: number | null; retirement: number | null }>)[compareState(settings, profile)]
  const band = inBand(ages, profile.age)
  const income = settings.householdIncome ?? ownIncome(profile)
  const retirement = balances.k401 + balances.ira
  const worth = netWorthWithoutHome(foo, balances)
  const entered = foo.cash > 0 || foo.debts.some((d) => d.balance > 0) || Object.values(balances).some((b) => b > 0)
  return [
    { id: 'income', unit: 'usd', you: income > 0 ? income : null, state: local?.income, us: us.income, age: inBand(incomeByAge, profile.age).income },
    { id: 'netWorth', unit: 'usd', you: entered ? worth : null, state: local?.netWorth, us: us.netWorth, age: band.netWorth },
    { id: 'retirement', unit: 'usd', you: retirement > 0 ? retirement : null, state: local?.retirement, us: us.retirement, age: band.retirement },
    { id: 'cash', unit: 'usd', you: foo.cash > 0 ? foo.cash : null, state: local?.cash, us: us.cash, age: band.cash },
    { id: 'savingRate', unit: 'pct', you: savingsRate === null ? null : savingsRate * 100, us: rates.personalSaving.value },
  ]
}

/** How many entered figures are at or above a benchmark, out of those that have one. */
export function ahead(metrics: Metric[], key: 'state' | 'us' | 'age'): { ahead: number; of: number } {
  const both = metrics.filter((m) => m.you !== null && typeof m[key] === 'number')
  return { ahead: both.filter((m) => m.you! >= m[key]!).length, of: both.length }
}
