import { describe, expect, it } from 'vitest'
import { getTaxYear } from '../data/tax'
import { DEFAULT_PARTNER, defaultState, hydrate } from '../state'
import {
  afterTaxPoints,
  bracketTax,
  calcExtras,
  calcPartnerTakeHome,
  calcTakeHome,
  DEFAULT_PROJECTION,
  evaluateFoo,
  hydrateProgress,
  k401Limit,
  NO_PROGRESS,
  partnerRothLimit,
  plannedAt,
  projectFoo,
  retirementTax,
  rothLimit,
  saveMonth,
  stateIncomeTax,
  withdrawalTaxRate,
  type Partner,
  type Profile,
} from './index'

const tax = getTaxYear(2026)
const base = defaultState()
const profile = (over: Partial<Profile> = {}): Profile => ({ ...base.profile, salary: 100_000, ...over })
const partner = (over: Partial<Partner> = {}): Partner => ({ ...DEFAULT_PARTNER, salary: 60_000, ...over })
const line = (r: { lines: { key: string; annual: number }[] }, key: string) => r.lines.find((l) => l.key === key)?.annual ?? 0

describe('tax years', () => {
  it('uses the 2027 IRS limits', () => {
    const next = getTaxYear(2027)
    expect(k401Limit(30, next)).toBe(25_500)
    expect(k401Limit(52, next)).toBe(34_000)
    expect(next.federal.standardDeduction.mfj).toBe(33_200)
    expect(next.states.CA.sdi?.rate).toBe(0.014)
    expect(next.states.CA.brackets).toEqual(tax.states.CA.brackets)
  })

  it('has the larger catch-up only from 60 to 63', () => {
    expect([59, 60, 63, 64].map((age) => k401Limit(age, tax))).toEqual([32_500, 35_750, 35_750, 32_500])
  })
})

describe('state income tax', () => {
  const on = (code: string, income: number, status: 'single' | 'mfj' = 'single', year = 2026) => {
    const t = getTaxYear(year)
    const federal = bracketTax(Math.max(0, income - t.federal.standardDeduction[status]), t.federal.brackets[status])
    return stateIncomeTax(t.states[code], income, status, federal).tax
  }

  it('covers every state with a tax on wages, in both years', () => {
    for (const year of [2026, 2027]) {
      const { states } = getTaxYear(year)
      expect(Object.keys(states)).toHaveLength(42)
      for (const s of Object.values(states)) {
        for (const status of ['single', 'mfj', 'hoh'] as const) {
          const tops = s.brackets[status].map((b) => b.upTo ?? Infinity)
          expect(tops).toEqual([...tops].sort((a, b) => a - b))
          expect(tops.at(-1)).toBe(Infinity)
        }
      }
    }
  })

  it('matches published examples', () => {
    expect(on('HI', 75_000)).toBeCloseTo(3_896, 0)
    expect(on('HI', 75_000, 'single', 2027)).toBeCloseTo(3_431, 0)
    expect(on('NC', 75_000, 'single', 2027)).toBeCloseTo(2_172.5, 1)
    // $60,000 leaves a $9,550 deduction in South Carolina, with cuts rounded to $10.
    expect(on('SC', 60_000)).toBeCloseTo(1_662, -1)
  })

  it('takes back the lower New York brackets as income rises', () => {
    // Fully phased in at $157,650 of income: 5.9% on every taxable dollar.
    expect(on('NY', 170_000)).toBeCloseTo((170_000 - 8_000) * 0.059, 0)
  })

  it('lets Pennsylvania tax 401(k) contributions but not withdrawals', () => {
    const pa = calcTakeHome(profile({ state: 'PA', k401Pct: 10 }), tax)
    expect(line(pa, 'state')).toBeCloseTo(3_070, 2)
    expect(retirementTax(50_000, 'single', 'PA', tax)).toBe(retirementTax(50_000, 'single', 'TX', tax))
  })

  it('adds a city or county tax where there is one', () => {
    expect(line(calcTakeHome(profile({ state: 'PA', localTaxPct: 3.735 }), tax), 'local')).toBeCloseTo(3_735, 2)
    expect(line(calcTakeHome(profile({ state: 'CA', localTaxPct: 3 }), tax), 'local')).toBe(0)
  })
})

describe('two incomes', () => {
  it('taxes a joint return on both paychecks together', () => {
    const p = profile({ filingStatus: 'mfj', partner: partner() })
    const mine = calcTakeHome(p, tax)
    const theirs = calcPartnerTakeHome(p, tax)!
    const together = calcTakeHome(profile({ salary: 160_000, filingStatus: 'mfj' }), tax)
    for (const key of ['federal', 'state', 'medicare', 'ss']) expect(line(mine, key) + line(theirs, key)).toBeCloseTo(line(together, key), 2)
    expect(line(mine, 'federal') / line(theirs, 'federal')).toBeCloseTo(100 / 60, 6)
  })

  it('caps Social Security per person, not per household', () => {
    const p = profile({ salary: 184_500, filingStatus: 'mfj', partner: partner({ salary: 184_500 }) })
    expect(line(calcTakeHome(p, tax), 'ss') + line(calcPartnerTakeHome(p, tax)!, 'ss')).toBeCloseTo(2 * 184_500 * 0.062, 2)
  })

  it('counts the whole household cost of a bonus', () => {
    const p = profile({ filingStatus: 'mfj', bonusAnnual: 80_000, partner: partner({ salary: 150_000 }) })
    const total = (q: Profile) => calcTakeHome(q, tax).totalTax + calcPartnerTakeHome(q, tax)!.totalTax
    const extra = calcExtras(p, tax).bonus.tax
    expect(extra).toBeCloseTo(total({ ...p, salary: 180_000, bonusAnnual: 0 }) - total(p), 2)
  })

  it('taxes unmarried partners as two single people', () => {
    const p = profile({ partner: partner() })
    expect(calcTakeHome(p, tax).net).toBe(calcTakeHome(profile(), tax).net)
    expect(calcPartnerTakeHome(p, tax)!.net).toBeCloseTo(calcTakeHome(profile({ salary: 60_000 }), tax).net, 6)
  })

  it('shares one Roth income range on a joint return', () => {
    const p = profile({ salary: 180_000, filingStatus: 'mfj', partner: partner({ salary: 80_000 }) })
    expect(rothLimit(p, tax)).toBe(0)
    expect(partnerRothLimit(p, tax)).toBe(0)
    expect(partnerRothLimit({ ...p, filingStatus: 'single' }, tax)).toBe(7_500)
  })

  it('needs both matches and both 401(k)s to finish those steps', () => {
    const p = profile({ k401Pct: 4, partner: partner({ matchPct: 5, k401Pct: 2 }) })
    const { steps } = evaluateFoo(p, { ...base.foo, matchPct: 4, k401Ytd: 24_500 }, tax)
    expect(steps[1].status).toBe('in-progress')
    expect(steps[1].action).toContain("partner's")
    expect(steps[5].amounts).toMatchObject({ current: 24_500, target: 49_000 })
  })

  it('projects the partner the same as one person with both contributions', () => {
    const none = { cash: 0, roth: 0, brokerage: 0, hsa: 0, debt: 0, other: 0 }
    const settings = { ...DEFAULT_PROJECTION, retireAge: 40, employerMatchPct: 0 }
    const foo = { ...base.foo, rothEligible: false }
    const run = (p: Profile) => projectFoo(p, foo, settings, { monthlySavings: 0, current: none }, tax, 0).points.at(-1)!.pace.k401
    expect(run(profile({ k401Pct: 10, partner: partner({ k401Pct: 10 }) }))).toBeCloseTo(run(profile({ salary: 160_000, k401Pct: 10 })), 2)
  })
})

describe('tax on withdrawals', () => {
  const plan = { need: 60_000, otherIncome: 0, preTaxShare: 1, status: 'single' as const, state: 'CA' }

  it('covers the spending and its own tax', () => {
    const rate = withdrawalTaxRate(plan, tax)
    const withdrawal = 60_000 / (1 - rate)
    expect(withdrawal - retirementTax(withdrawal, 'single', 'CA', tax)).toBeCloseTo(60_000, 0)
    expect(rate).toBeGreaterThan(0.1)
    expect(rate).toBeLessThan(0.2)
  })

  it('is zero when nothing comes from pre-tax money, or it all fits in the deduction', () => {
    expect(withdrawalTaxRate({ ...plan, preTaxShare: 0 }, tax)).toBe(0)
    expect(withdrawalTaxRate({ ...plan, need: 5_000 }, tax)).toBe(0)
  })

  it('only touches the 401(k) and the traditional part of the IRA', () => {
    const none = { cash: 0, roth: 0, brokerage: 0, hsa: 0, debt: 0, other: 0 }
    const s = { ...DEFAULT_PROJECTION, retireAge: 40, balances: { k401: 100_000, ira: 50_000, hsa: 0, brokerage: 10_000 }, traditionalIra: 20_000 }
    const { points } = projectFoo(profile({ salary: 0 }), base.foo, s, { monthlySavings: 0, current: none }, tax, 0)
    const after = afterTaxPoints(points, s, 0.2)
    const growth = 1.07 ** 10
    expect(after[10].pace.k401).toBeCloseTo(80_000 * growth, 2)
    expect(after[10].pace.ira).toBeCloseTo(46_000 * growth, 2)
    expect(after[10].pace.brokerage).toBeCloseTo(10_000 * growth, 2)
    expect(points[10].pace.netWorth - after[10].pace.netWorth).toBeCloseTo(24_000 * growth, 2)
  })
})

describe('progress', () => {
  it('keeps the first plan and one entry per month, in order', () => {
    let p = saveMonth(NO_PROGRESS, { month: '2026-12', netWorth: 100 }, [100, 200, 400])
    p = saveMonth(p, { month: '2027-06', netWorth: 170 }, [9, 9])
    p = saveMonth(p, { month: '2027-06', netWorth: 180 }, [9, 9])
    p = saveMonth(p, { month: '2026-03', netWorth: 50 }, [9, 9])
    expect(p.entries.map((e) => [e.month, e.netWorth])).toEqual([['2026-03', 50], ['2026-12', 100], ['2027-06', 180]])
    expect(p.plan?.yearly).toEqual([100, 200, 400])
    expect(plannedAt(p.plan!, '2027-06')).toBe(150)
    expect(plannedAt(p.plan!, '2028-12')).toBe(400)
    expect(plannedAt(p.plan!, '2026-11')).toBeNull()
  })

  it('drops anything malformed from an import', () => {
    expect(hydrateProgress({ entries: [{ month: 'soon', netWorth: 1 }, { month: '2026-01', netWorth: 'x' }, null], plan: { month: '2026-01', yearly: [] } })).toEqual(NO_PROGRESS)
  })
})

describe('a new calendar year', () => {
  const year = new Date().getFullYear()
  const saved = (openedYear: number) => ({ ...base, openedYear, taxYear: openedYear, foo: { ...base.foo, k401Ytd: 9_000, hsaYtd: 500 }, profile: { ...base.profile, partner: partner({ k401Ytd: 700 }) } })

  it('starts the yearly totals over', () => {
    const s = hydrate(saved(year - 1))
    expect([s.foo.k401Ytd, s.foo.hsaYtd, s.profile.partner?.k401Ytd]).toEqual([0, 0, 0])
    expect(s.openedYear).toBe(year)
  })

  it('leaves them alone within the year', () => {
    const s = hydrate(saved(year))
    expect([s.foo.k401Ytd, s.foo.hsaYtd, s.profile.partner?.k401Ytd]).toEqual([9_000, 500, 700])
  })
})
