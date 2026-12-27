import { k401Limit } from './tax'
import {
  PERIODS_PER_YEAR,
  type FooInputs,
  type FooResult,
  type Profile,
  type StepAmounts,
  type StepResult,
  type StepStatus,
  type TaxYear,
} from './types'

const usd = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const pct = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('en-US')}%`
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
const amounts = (unit: StepAmounts['unit'], current: number, target: number): StepAmounts => ({
  unit,
  current,
  target,
  remaining: Math.max(0, target - current),
})

/** The checklist, in order. The projection uses the same names. */
export const STEP_TITLES = [
  'Cover your deductible',
  'Get the full employer match',
  'Pay off high-interest debt',
  'Build an emergency fund',
  'Fund your Roth IRA and HSA',
  'Max out your 401(k)',
  'Invest 25% of your income',
  'Save for big costs ahead',
  'Pay off low-interest debt',
]

/** Step 7's target: invest this share of gross income. */
export const INVESTING_TARGET = 0.25

function status(progress: number): StepStatus {
  if (progress >= 1) return 'done'
  return progress > 0 ? 'in-progress' : 'not-started'
}

export function iraLimit(age: number, tax: TaxYear): number {
  const { limit, catchUp, catchUpAge } = tax.limits.ira
  return limit + (age >= catchUpAge ? catchUp : 0)
}

/**
 * Most you can put straight into a Roth IRA at your income. The IRS lowers the limit across a
 * range of income, rounds it up to the next $10, and never sets it between $0 and $200. Income
 * here is pay minus 401(k) and payroll HSA, a close stand-in for the figure on a tax return.
 */
export function rothLimit(profile: Profile, tax: TaxYear, householdIncome?: number): number {
  const full = iraLimit(profile.age, tax)
  const [lo, hi] = tax.limits.rothPhaseOut[profile.filingStatus]
  const pay = profile.salary + profile.bonusAnnual + profile.rsuAnnual
  const gross = profile.filingStatus === 'mfj' ? Math.max(pay, householdIncome ?? 0) : pay
  const k401 = Math.min((profile.salary * profile.k401Pct) / 100, k401Limit(profile.age, tax))
  const income = gross - k401 - profile.hsaPerPaycheck * PERIODS_PER_YEAR[profile.payFrequency]
  if (income <= lo) return full
  if (income >= hi) return 0
  return Math.max(200, Math.ceil(((full * (hi - income)) / (hi - lo)) / 10) * 10)
}

export function hsaLimit(coverage: FooInputs['hsaCoverage'], age: number, tax: TaxYear): number {
  if (coverage === 'none') return 0
  const { catchUp, catchUpAge } = tax.limits.hsa
  return tax.limits.hsa[coverage] + (age >= catchUpAge ? catchUp : 0)
}

/** Share of gross income invested per year (401(k) + payroll HSA + other investing). */
export function investingRate(profile: Profile, foo: FooInputs, tax: TaxYear): number {
  if (profile.salary <= 0) return 0
  const k401 = Math.min((profile.salary * profile.k401Pct) / 100, k401Limit(profile.age, tax))
  const hsa = profile.hsaPerPaycheck * PERIODS_PER_YEAR[profile.payFrequency]
  return (k401 + hsa + foo.otherInvestingMonthly * 12) / profile.salary
}

/**
 * Check the nine steps against the user's numbers. Each step reports
 * partial progress; the current step is the first that is not done or N/A.
 */
export function evaluateFoo(profile: Profile, foo: FooInputs, tax: TaxYear, householdIncome?: number): FooResult {
  const periods = PERIODS_PER_YEAR[profile.payFrequency]
  const rate = investingRate(profile, foo, tax)
  const steps: StepResult[] = []
  const push = (s: Omit<StepResult, 'status'> & { status?: StepStatus }) =>
    steps.push({ ...s, progress: clamp01(s.progress), status: s.status ?? status(s.progress) })

  // 1. Cover your deductible
  {
    const target = foo.highestDeductible
    const p = target > 0 ? foo.cash / target : foo.cash > 0 ? 1 : 0
    push({
      n: 1,
      title: STEP_TITLES[0],
      explain: 'Keep enough cash to cover your highest insurance deductible so a surprise bill does not become debt.',
      progress: p,
      detail: target > 0 ? `${usd(Math.min(foo.cash, target))} of ${usd(target)}` : 'Enter your highest deductible',
      action:
        target <= 0
          ? 'Enter your highest insurance deductible and your savings balance.'
          : p < 1
            ? `Add ${usd(target - foo.cash)} to savings to cover your ${usd(target)} deductible.`
            : null,
      amounts: target > 0 ? amounts('usd', Math.min(foo.cash, target), target) : undefined,
    })
  }

  // 2. Get the full employer match
  {
    const na = !foo.hasMatch || foo.matchPct <= 0
    const p = na ? 0 : profile.k401Pct / foo.matchPct
    const gapPct = Math.max(0, foo.matchPct - profile.k401Pct)
    push({
      n: 2,
      title: STEP_TITLES[1],
      explain: 'Contribute enough to your employer plan to get the full match. It is an instant return on your money.',
      progress: p,
      status: na ? 'na' : undefined,
      detail: na ? 'No employer match' : `Contributing ${pct(profile.k401Pct)} of ${pct(foo.matchPct)} needed`,
      action:
        na || p >= 1
          ? null
          : `Raise your 401(k) contribution from ${pct(profile.k401Pct)} to ${pct(foo.matchPct)} (about ${usd((profile.salary * gapPct) / 100 / periods)} more per paycheck).`,
      amounts: na ? undefined : amounts('pct', Math.min(profile.k401Pct, foo.matchPct), foo.matchPct),
    })
  }

  // 3. Pay off high-interest debt
  {
    const high = foo.debts.filter((d) => d.apr >= foo.aprThreshold && d.balance > 0)
    const owed = sum(high.map((d) => d.balance))
    const start = sum(high.map((d) => Math.max(d.startBalance, d.balance)))
    const worst = [...high].sort((a, b) => b.apr - a.apr)[0]
    push({
      n: 3,
      title: STEP_TITLES[2],
      explain: `Pay off debt at or above ${pct(foo.aprThreshold)} APR. Few investments reliably beat that rate.`,
      note: 'The APR cutoff is your call. Change it under Debts.',
      progress: owed <= 0 ? 1 : 1 - owed / start,
      status: owed <= 0 ? 'done' : owed < start ? 'in-progress' : 'not-started',
      detail: owed <= 0 ? `No debt at or above ${pct(foo.aprThreshold)} APR` : `${usd(owed)} remaining across ${high.length} debt${high.length === 1 ? '' : 's'}`,
      action:
        owed <= 0
          ? null
          : `Pay off ${usd(owed)} of high-interest debt, starting with ${worst.name || 'the highest APR'} (${usd(worst.balance)} at ${pct(worst.apr)}).`,
      amounts: start > 0 ? amounts('usd', start - owed, start) : undefined,
    })
  }

  // 4. Build an emergency fund (cash kept for the deductible counts toward it)
  {
    const target = foo.monthlyExpenses * foo.emergencyMonths
    const p = target > 0 ? foo.cash / target : 0
    push({
      n: 4,
      title: STEP_TITLES[3],
      explain: `Build ${foo.emergencyMonths} months of living expenses in liquid savings. Your deductible fund counts toward it.`,
      progress: p,
      detail: target > 0 ? `${usd(Math.min(foo.cash, target))} of ${usd(target)}` : 'Enter your monthly expenses',
      action:
        target <= 0
          ? 'Enter your monthly expenses to size your emergency fund.'
          : p < 1
            ? `Add ${usd(target - foo.cash)} to reach your ${foo.emergencyMonths}-month emergency fund.`
            : null,
      amounts: target > 0 ? amounts('usd', Math.min(foo.cash, target), target) : undefined,
    })
  }

  // 5. Fund your Roth IRA and HSA
  {
    const rothTarget = foo.rothEligible ? rothLimit(profile, tax, householdIncome) : 0
    const hsaTarget = hsaLimit(foo.hsaCoverage, profile.age, tax)
    const target = rothTarget + hsaTarget
    const rothGap = Math.max(0, rothTarget - foo.rothYtd)
    const hsaGap = Math.max(0, hsaTarget - foo.hsaYtd)
    const funded = rothTarget - rothGap + (hsaTarget - hsaGap)
    const parts = [
      rothGap > 0 ? `${usd(rothGap)} to your Roth IRA` : '',
      hsaGap > 0 ? `${usd(hsaGap)} to your HSA` : '',
    ].filter(Boolean)
    const [lo, hi] = tax.limits.rothPhaseOut[profile.filingStatus]
    push({
      n: 5,
      title: STEP_TITLES[4],
      explain: 'Fund tax-free growth: a Roth IRA, and an HSA if you have a high-deductible health plan.',
      note:
        foo.rothEligible && rothTarget < iraLimit(profile.age, tax)
          ? `The ${tax.year} Roth IRA limit shrinks between ${usd(lo)} and ${usd(hi)} of income. At yours, ${rothTarget > 0 ? `you can put in ${usd(rothTarget)}` : 'you cannot contribute directly'}.`
          : undefined,
      progress: target > 0 ? funded / target : 0,
      status: target <= 0 ? 'na' : undefined,
      detail: target > 0 ? `${usd(funded)} of ${usd(target)} for ${tax.year}` : 'Not eligible for either account',
      action: target <= 0 || parts.length === 0 ? null : `Contribute ${parts.join(' and ')} to max them for ${tax.year}.`,
      amounts: target > 0 ? amounts('usd', funded, target) : undefined,
    })
  }

  // 6. Max out your 401(k)
  {
    const limit = k401Limit(profile.age, tax)
    const gap = Math.max(0, limit - foo.k401Ytd)
    const byRate = rate >= INVESTING_TARGET
    push({
      n: 6,
      title: STEP_TITLES[5],
      explain: 'Raise 401(k)/403(b)/457 contributions toward the annual limit, or until you invest 25% of gross income.',
      progress: byRate ? 1 : foo.k401Ytd / limit,
      detail: byRate
        ? `Investing ${pct(rate * 100)} of gross, at or above the 25% target`
        : `${usd(Math.min(foo.k401Ytd, limit))} of ${usd(limit)} for ${tax.year}`,
      action: byRate || gap <= 0 ? null : `Contribute ${usd(gap)} more to your employer plan to reach the ${tax.year} limit of ${usd(limit)}.`,
      amounts: amounts('usd', Math.min(foo.k401Ytd, limit), limit),
    })
  }

  // 7. Invest 25% of your income
  {
    const gapMonthly = Math.max(0, ((INVESTING_TARGET - rate) * profile.salary) / 12)
    push({
      n: 7,
      title: STEP_TITLES[6],
      explain: 'Put 25% or more of your gross income into investments, counting every account.',
      progress: rate / INVESTING_TARGET,
      detail: profile.salary > 0 ? `Investing ${pct(rate * 100)} of gross (target 25%)` : 'Enter your salary',
      action: profile.salary > 0 && rate < INVESTING_TARGET ? `Invest ${usd(gapMonthly)} more per month to reach 25% of gross income.` : null,
      amounts: profile.salary > 0 ? amounts('pct', rate * 100, INVESTING_TARGET * 100) : undefined,
    })
  }

  // 8. Save for big costs ahead
  {
    const goals = foo.goals.filter((g) => g.target > 0)
    const target = sum(goals.map((g) => g.target))
    const funded = sum(goals.map((g) => Math.min(g.balance, g.target)))
    const next = goals.find((g) => g.balance < g.target)
    const na = foo.skipGoals
    push({
      n: 8,
      title: STEP_TITLES[7],
      explain: 'Set money aside for costs you know are coming, such as college or a car.',
      progress: target > 0 ? funded / target : 0,
      status: na ? 'na' : undefined,
      detail: na ? 'Marked not applicable' : target > 0 ? `${usd(funded)} of ${usd(target)} across ${goals.length} goal${goals.length === 1 ? '' : 's'}` : 'No goals yet',
      action: na
        ? null
        : target <= 0
          ? 'Add a goal with a target amount, or mark this step not applicable.'
          : next
            ? `Add ${usd(next.target - next.balance)} to ${next.name || 'your goal'} (${usd(target - funded)} left across all goals).`
            : null,
      amounts: na || target <= 0 ? undefined : amounts('usd', funded, target),
    })
  }

  // 9. Pay off low-interest debt
  {
    const low = foo.debts.filter((d) => d.apr < foo.aprThreshold && d.balance > 0)
    const owed = sum(low.map((d) => d.balance))
    const start = sum(low.map((d) => Math.max(d.startBalance, d.balance)))
    const worst = [...low].sort((a, b) => b.apr - a.apr)[0]
    push({
      n: 9,
      title: STEP_TITLES[8],
      explain: 'With the rest in place, pay down what is left at a low rate, usually the mortgage.',
      progress: owed <= 0 ? 1 : 1 - owed / start,
      status: owed <= 0 ? 'done' : owed < start ? 'in-progress' : 'not-started',
      detail: owed <= 0 ? 'No low-interest debt' : `${usd(owed)} remaining across ${low.length} debt${low.length === 1 ? '' : 's'}`,
      action: owed <= 0 ? null : `Put extra toward ${worst.name || 'your debt'} (${usd(worst.balance)} at ${pct(worst.apr)}); ${usd(owed)} of low-interest debt remains.`,
      amounts: start > 0 ? amounts('usd', start - owed, start) : undefined,
    })
  }

  const current = steps.find((s) => s.status !== 'done' && s.status !== 'na')
  return { steps, currentStep: current?.n ?? null, investingRate: rate }
}
