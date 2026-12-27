import type { Balances, ProjectionPoint, ProjectionSettings } from './projection'
import { bracketTax, stateIncomeTax } from './tax'
import type { FilingStatus, TaxYear } from './types'

/** Federal and state income tax on a year of retirement income with no paycheck. */
export function retirementTax(income: number, status: FilingStatus, state: string, tax: TaxYear): number {
  const federal = bracketTax(Math.max(0, income - tax.federal.standardDeduction[status]), tax.federal.brackets[status])
  const table = tax.states[state]
  return federal + (table?.taxesRetirement ? stateIncomeTax(table, income, status, federal).tax : 0)
}

export interface WithdrawalPlan {
  /** Yearly spending the savings have to cover after tax, in today's dollars. */
  need: number
  /** Other yearly income, taxed first. */
  otherIncome: number
  /** Share of the need that comes from pre-tax accounts, 0 to 1. */
  preTaxShare: number
  status: FilingStatus
  state: string
}

/**
 * Average tax rate on 401(k) and traditional IRA withdrawals in retirement: the withdrawal has to
 * cover its share of spending plus its own tax. Uses today's tables, which rise with inflation.
 */
export function withdrawalTaxRate(plan: WithdrawalPlan, tax: TaxYear): number {
  const wanted = plan.need * plan.preTaxShare
  if (wanted <= 0) return 0
  const base = retirementTax(plan.otherIncome, plan.status, plan.state, tax)
  const owed = (withdrawal: number) => retirementTax(plan.otherIncome + withdrawal, plan.status, plan.state, tax) - base
  let low = wanted
  let high = wanted * 3
  for (let i = 0; i < 50; i++) {
    const mid = (low + high) / 2
    if (mid - owed(mid) < wanted) low = mid
    else high = mid
  }
  return Math.max(0, owed(high) / high)
}

/** The traditional part of the IRA grows with the market. Everything added later is Roth. */
const traditionalAt = (s: ProjectionSettings, years: number, ira: number) =>
  Math.min(ira, Math.min(s.traditionalIra, s.balances.ira) * (1 + s.annualReturnPct / 100) ** years)

/** Share of the invested money at the end of the projection that has not been taxed yet. */
export function preTaxShare(points: ProjectionPoint[], scenario: 'foo' | 'pace', s: ProjectionSettings): number {
  const years = points.length - 1
  const b = points[years][scenario]
  const total = b.invested + b.cash
  return total > 0 ? Math.min(1, (b.k401 + traditionalAt(s, years, b.ira)) / total) : 0
}

/** The same projection with income tax taken out of the 401(k) and the traditional part of the IRA. */
export function afterTaxPoints(points: ProjectionPoint[], s: ProjectionSettings, rate: number): ProjectionPoint[] {
  if (rate <= 0) return points
  const net = (b: Balances, years: number): Balances => {
    const k401 = b.k401 * rate
    const ira = traditionalAt(s, years, b.ira) * rate
    return { ...b, k401: b.k401 - k401, ira: b.ira - ira, invested: b.invested - k401 - ira, netWorth: b.netWorth - k401 - ira }
  }
  return points.map((p, i) => ({ ...p, foo: net(p.foo, i), pace: net(p.pace, i) }))
}
