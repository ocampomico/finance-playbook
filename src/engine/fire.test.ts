import { describe, expect, it } from 'vitest'
import { getTaxYear } from '../data/tax'
import { hydrate } from '../state'
import {
  budgetAnnualSpending,
  DEFAULT_PROJECTION,
  findFireCrossing,
  fireGap,
  fireNumber,
  fireTarget,
  normalizeWithdrawalPct,
  projectFoo,
  realReturn,
  spendingMultiple,
  splitBudget,
  WITHDRAWAL_RATES,
  yearsToFire,
  type FooInputs,
  type Profile,
} from './index'

const tax = getTaxYear(2026)

const profile: Profile = {
  salary: 0,
  payFrequency: 'biweekly',
  nextPayDate: '2026-11-20',
  filingStatus: 'single',
  state: 'CA',
  age: 30,
  k401Pct: 0,
  healthPremiumPerPaycheck: 0,
  hsaPerPaycheck: 0,
  deductions: [],
  bonusAnnual: 0,
  k401OnBonus: false,
  rsuAnnual: 0,
  esppPct: 0,
  esppDiscountPct: 15,
  localTaxPct: 0,
  partner: null,
}

const foo: FooInputs = {
  cash: 0,
  highestDeductible: 0,
  monthlyExpenses: 0,
  emergencyMonths: 3,
  aprThreshold: 8,
  hasMatch: false,
  matchPct: 0,
  rothEligible: false,
  rothYtd: 0,
  hsaCoverage: 'none',
  hsaYtd: 0,
  k401Ytd: 0,
  otherInvestingMonthly: 0,
  debts: [],
  goals: [],
  skipGoals: false,
}

const series = (balances: number[], startAge = 30) => balances.map((balance, i) => ({ age: startAge + i, balance }))

describe('FIRE number', () => {
  it('divides spending by the withdrawal rate', () => {
    expect(fireNumber(40_000, 4)).toBe(1_000_000)
    expect(fireNumber(60_000, 3)).toBeCloseTo(2_000_000, 6)
    expect(fireNumber(50_000, 5)).toBeCloseTo(1_000_000, 6)
  })

  it('is 0 with no spending or no rate', () => {
    expect(fireNumber(0, 4)).toBe(0)
    expect(fireNumber(-1, 4)).toBe(0)
    expect(fireNumber(40_000, 0)).toBe(0)
    expect(fireNumber(Number.NaN, 4)).toBe(0)
  })

  it('offers 3% to 5% in quarter-point steps', () => {
    expect(WITHDRAWAL_RATES).toHaveLength(9)
    expect(WITHDRAWAL_RATES[0]).toBe(3)
    expect(WITHDRAWAL_RATES[4]).toBe(4)
    expect(WITHDRAWAL_RATES[8]).toBe(5)
  })

  it('snaps saved rates into the allowed range', () => {
    expect(normalizeWithdrawalPct(undefined)).toBe(4)
    expect(normalizeWithdrawalPct('4')).toBe(4)
    expect(normalizeWithdrawalPct(Number.NaN)).toBe(4)
    expect(normalizeWithdrawalPct(3.3)).toBe(3.25)
    expect(normalizeWithdrawalPct(2)).toBe(3)
    expect(normalizeWithdrawalPct(9)).toBe(5)
    expect(normalizeWithdrawalPct(4.75)).toBe(4.75)
  })

  it("prefills spending from the budget's needs and wants", () => {
    const b = splitBudget(
      {
        buckets: [
          { id: 'needs', name: 'Needs', pct: 50 },
          { id: 'wants', name: 'Wants', pct: 30 },
          { id: 'savings', name: 'Savings', pct: 20 },
        ],
        takeHomeOverride: 5_000,
        lineItems: [],
        savedSplits: [],
      },
      0,
    )
    expect(budgetAnnualSpending(b)).toBeCloseTo(48_000, 6)
  })
})

describe('savings rate and FIRE', () => {
  // Mr. Money Mustache's published figures: 5% after inflation, 4% withdrawals, starting from zero
  it('matches the published years for 10% and 50% savings rates', () => {
    expect(yearsToFire(0.1, 0.05, 4)).toBeCloseTo(51.4, 1)
    expect(yearsToFire(0.5, 0.05, 4)).toBeCloseTo(16.6, 1)
  })

  it('is a straight division when the return only matches inflation', () => {
    expect(yearsToFire(0.5, 0, 4)).toBe(25)
  })

  it('handles saving nothing, saving everything, and never getting there', () => {
    expect(yearsToFire(0, 0.05, 4)).toBeNull()
    expect(yearsToFire(1, 0.05, 4)).toBe(0)
    expect(yearsToFire(0.1, -0.05, 4)).toBeNull()
  })

  it('takes inflation out of the return', () => {
    expect(realReturn(7, 3)).toBeCloseTo(0.0388, 4)
    expect(realReturn(3, 3)).toBe(0)
  })

  it('subtracts other income from what the portfolio pays for', () => {
    expect(fireGap(40_000, 10_000)).toBe(30_000)
    expect(fireGap(40_000, 50_000)).toBe(0)
    expect(spendingMultiple(4)).toBe(25)
  })
})

describe('FIRE crossing', () => {
  it('counts a balance that lands exactly on the target', () => {
    const hit = findFireCrossing(series([200_000, 600_000, 1_000_000, 1_400_000]), 1_000_000)
    expect(hit).toEqual({ index: 2, age: 32, balance: 1_000_000 })
  })

  it('returns null when the target is never reached', () => {
    expect(findFireCrossing(series([100, 200, 300]), 1_000)).toBeNull()
  })

  it('returns the first point when the balance is already past the target', () => {
    expect(findFireCrossing(series([2_000_000, 2_100_000]), 1_000_000)).toEqual({ index: 0, age: 30, balance: 2_000_000 })
  })

  it('returns null with no target', () => {
    expect(findFireCrossing(series([100, 200]), 0)).toBeNull()
  })

  it('finds the year with a 0% return, where the balance only grows by contributions', () => {
    // $1,000 a month into brokerage, no growth or inflation: $12,000 a year.
    const settings = { ...DEFAULT_PROJECTION, annualReturnPct: 0, salaryGrowthPct: 0, inflationPct: 0, retireAge: 45 }
    const plan = { monthlySavings: 1_000, current: { cash: 0, roth: 0, brokerage: 1_000, hsa: 0, debt: 0, other: 0 } }
    const r = projectFoo(profile, foo, settings, plan, tax, 0)
    expect(r.points[10].pace.netWorth).toBeCloseTo(120_000, 6)
    // $4,800 a year at 4% needs $120,000, reached exactly at year 10.
    const fire = fireTarget(r.points, 'pace', 4_800, 4)
    expect(fire.target).toBeCloseTo(120_000, 6)
    expect(fire.crossing?.index).toBe(10)
    expect(fire.crossing?.age).toBe(40)
    expect(fire.crossing?.nominalBalance).toBeCloseTo(120_000, 6)
    expect(fireTarget(r.points, 'pace', 50_000, 4).crossing).toBeNull()
  })

  it("compares in today's dollars and grows the target with inflation", () => {
    const settings = { ...DEFAULT_PROJECTION, annualReturnPct: 0, inflationPct: 3, retireAge: 32, balances: { k401: 0, ira: 0, hsa: 0, brokerage: 1_030_000 } }
    const plan = { monthlySavings: 0, current: { cash: 0, roth: 0, brokerage: 0, hsa: 0, debt: 0, other: 0 } }
    const r = projectFoo(profile, foo, settings, plan, tax, 0)
    // $1.03M is past a $1M target today, but a flat balance loses to 3% inflation within a year.
    const fire = fireTarget(r.points, 'pace', 40_000, 4)
    expect(fire.crossing?.index).toBe(0)
    expect(fire.nominalTargets[1]).toBeCloseTo(1_030_000, 6)
    expect(fireTarget(r.points, 'pace', 41_300, 4).crossing).toBeNull()
  })
})

describe('saved data from before the FIRE target', () => {
  it('fills in the new projection fields with defaults', () => {
    const s = hydrate({ projection: { annualReturnPct: 6, balances: { k401: 5_000 } } })
    expect(s.projection.fireSpending).toBeNull()
    expect(s.projection.withdrawalPct).toBe(4)
    expect(s.projection.annualReturnPct).toBe(6)
    expect(s.projection.balances.k401).toBe(5_000)
  })

  it('keeps saved FIRE settings and drops bad ones', () => {
    expect(hydrate({ projection: { fireSpending: 50_000, withdrawalPct: 3.5 } }).projection).toMatchObject({ fireSpending: 50_000, withdrawalPct: 3.5 })
    expect(hydrate({ projection: { fireSpending: 'x', withdrawalPct: 12 } }).projection).toMatchObject({ fireSpending: null, withdrawalPct: 5 })
  })
})

describe('saved data from before the checklist rename', () => {
  it('updates the old tab name in saved payday lists and keeps edited items', () => {
    const template = [
      { id: 'balances', text: 'Update balances in the Playbook', amountKey: 'none' },
      { id: 'mine', text: 'My own item', amountKey: 'none' },
    ]
    const s = hydrate({ checklist: { template, paydays: { '2026-11-20': { done: { mine: true } } } } })
    expect(s.checklist.template.map((t) => t.text)).toEqual(['Update balances on the Annual checklist tab', 'My own item'])
    expect(s.checklist.paydays['2026-11-20'].done.mine).toBe(true)
  })

  it('defaults other retirement income to 0', () => {
    expect(hydrate({ projection: { retireAge: 60 } }).projection.fireIncome).toBe(0)
    expect(hydrate({ projection: { fireIncome: -5 } }).projection.fireIncome).toBe(0)
    expect(hydrate({ projection: { fireIncome: 12_000 } }).projection.fireIncome).toBe(12_000)
  })
})
