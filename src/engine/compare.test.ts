import { describe, expect, it } from 'vitest'
import { getTaxYear } from '../data/tax'
import { defaultState, hydrate, sampleState } from '../state'
import { ahead, benchmarks, compare, evaluateFoo, netWorthWithoutHome, paychecksThisYear, rothLimit, type CompareInputs } from './index'

const tax = getTaxYear(2026)
const s = sampleState()
const inputs = (patch: Partial<CompareInputs> = {}): CompareInputs => ({
  profile: s.profile,
  foo: s.foo,
  balances: s.projection.balances,
  settings: { state: null, householdIncome: null },
  savingsRate: 0.2,
  ...patch,
})
const metric = (i: CompareInputs, id: string) => compare(i).find((m) => m.id === id)!

describe('comparing with state and US medians', () => {
  it('counts accounts, cash, and goals, less debt, and leaves the mortgage out', () => {
    // 42,000 invested + 9,000 cash + 2,500 goal - 11,200 car loan
    expect(netWorthWithoutHome(s.foo, s.projection.balances)).toBe(42_300)
    const mortgage = { id: 'm', name: 'House', balance: 400_000, startBalance: 400_000, apr: 6, minPayment: 0, kind: 'mortgage' as const }
    expect(netWorthWithoutHome({ ...s.foo, debts: [...s.foo.debts, mortgage] }, s.projection.balances)).toBe(42_300)
  })

  it('uses the paycheck state and the right age band', () => {
    const m = metric(inputs(), 'netWorth')
    expect(m).toMatchObject({ state: 88_080, us: 64_810, age: 22_870 })
    expect(metric(inputs({ profile: { ...s.profile, age: 35 } }), 'netWorth').age).toBe(55_390)
    expect(metric(inputs({ profile: { ...s.profile, age: 90 } }), 'netWorth').age).toBe(108_500)
    expect(metric(inputs({ profile: { ...s.profile, age: 45 } }), 'income').age).toBe(103_430)
  })

  it('tells an unpublished state figure apart from no state', () => {
    expect(metric(inputs({ settings: { state: 'WY', householdIncome: null } }), 'netWorth').state).toBeNull()
    expect(metric(inputs({ settings: { state: '', householdIncome: null } }), 'netWorth').state).toBeUndefined()
  })

  it('counts only figures that were entered', () => {
    const d = defaultState()
    const empty = compare({ profile: d.profile, foo: d.foo, balances: d.projection.balances, settings: d.compare, savingsRate: null })
    expect(empty.every((m) => m.you === null)).toBe(true)
    expect(ahead(empty, 'us')).toEqual({ ahead: 0, of: 0 })
    // $95,000 income and 20% saved are ahead of the US; 42,300, 37,500, and 9,000 are behind
    expect(ahead(compare(inputs()), 'us')).toEqual({ ahead: 2, of: 5 })
    expect(ahead(compare(inputs()), 'state').of).toBe(4)
  })

  it('has every state, with gaps only where Census withholds the figure', () => {
    const states = Object.values(benchmarks.states)
    expect(states).toHaveLength(51)
    expect(states.every((x) => x.income > 40_000)).toBe(true)
    expect(states.filter((x) => x.netWorth === null)).toHaveLength(8)
  })

  it('loads saves from before the comparison existed', () => {
    expect(hydrate({ profile: s.profile }).compare).toEqual({ state: null, householdIncome: null })
    expect(hydrate({ compare: { state: 'TX', householdIncome: 'lots' } }).compare).toEqual({ state: 'TX', householdIncome: null })
  })
})

describe('Roth IRA limit from income', () => {
  const at = (salary: number, more = {}, household?: number) => rothLimit({ ...s.profile, salary, k401Pct: 0, hsaPerPaycheck: 0, ...more }, tax, household)

  it('is full below the phase-out, reduced inside it, and zero above', () => {
    expect(at(153_000)).toBe(7_500)
    expect(at(160_500)).toBe(3_750)
    expect(at(167_900)).toBe(200)
    expect(at(168_000)).toBe(0)
  })

  it('takes pre-tax 401(k) contributions off income first', () => {
    expect(at(168_000, { k401Pct: 10 })).toBe(7_500)
  })

  it('uses household income only when filing jointly', () => {
    expect(at(150_000, { filingStatus: 'mfj' }, 300_000)).toBe(0)
    expect(at(150_000, { filingStatus: 'single' }, 300_000)).toBe(7_500)
  })

  it('leaves the Roth out of step 5 when income is too high', () => {
    const r = evaluateFoo({ ...s.profile, salary: 400_000 }, { ...s.foo, hsaCoverage: 'none' }, tax)
    expect(r.steps[4].status).toBe('na')
  })
})

describe('paychecks so far this year', () => {
  it('counts pay dates from January 1 through today', () => {
    expect(paychecksThisYear('2026-01-02', 'biweekly', '2026-01-01')).toBe(0)
    expect(paychecksThisYear('2026-01-02', 'biweekly', '2026-01-30')).toBe(3)
    // An anchor later in the year still counts the dates before it
    expect(paychecksThisYear('2026-12-18', 'biweekly', '2026-12-26')).toBe(26)
    expect(paychecksThisYear('2027-01-15', 'monthly', '2026-12-26')).toBe(12)
  })
})
