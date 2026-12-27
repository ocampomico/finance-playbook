import {
  PERIODS_PER_YEAR,
  type Bracket,
  type ExtrasResult,
  type FilingStatus,
  type Partner,
  type PayLine,
  type Profile,
  type StateTaxData,
  type TakeHomeResult,
  type TaxYear,
} from './types'

/** IRS limit on ESPP stock purchased per year, measured at the undiscounted price. Fixed by statute, not indexed. */
export const ESPP_ANNUAL_STOCK_LIMIT = 25_000

/** Progressive tax on `taxable` using `brackets`. */
export function bracketTax(taxable: number, brackets: Bracket[]): number {
  let tax = 0
  let lower = 0
  for (const b of brackets) {
    const upper = b.upTo ?? Infinity
    if (taxable <= lower) break
    tax += (Math.min(taxable, upper) - lower) * b.rate
    lower = upper
  }
  return tax
}

/** Rate of the bracket that `taxable` falls into. */
export function marginalRate(taxable: number, brackets: Bracket[]): number {
  for (const b of brackets) {
    if (taxable <= (b.upTo ?? Infinity)) return b.rate
  }
  return brackets[brackets.length - 1]?.rate ?? 0
}

/** Annual 401(k) employee limit for a given age. */
export function k401Limit(age: number, tax: TaxYear): number {
  const { limit, catchUp, catchUpAge, superCatchUp, superCatchUpAges } = tax.limits.k401
  if (age >= superCatchUpAges[0] && age <= superCatchUpAges[1]) return limit + superCatchUp
  return limit + (age >= catchUpAge ? catchUp : 0)
}

/** Annual ESPP contribution, capped so the stock bought stays within the IRS limit. */
export function esppContribution(profile: Profile): { amount: number; capped: boolean } {
  const discount = Math.min(Math.max(profile.esppDiscountPct, 0), 99) / 100
  const wanted = (Math.max(0, profile.salary) * Math.max(0, profile.esppPct)) / 100
  const cap = ESPP_ANNUAL_STOCK_LIMIT * (1 - discount)
  return { amount: Math.min(wanted, cap), capped: wanted > cap }
}

/** How much of an amount is left at `income` when it shrinks to zero between two incomes. */
function phasedOut(income: number, from: number, to: number): number {
  if (income <= from) return 1
  return income >= to ? 0 : (to - income) / (to - from)
}

/** Part of the federal income tax a state lets you deduct. */
function deductibleFederalTax(state: StateTaxData, federalTax: number, income: number, fs: FilingStatus): number {
  const rule = state.federalTax
  if (!rule) return 0
  const share = rule.shares ? (rule.shares.find(([upTo]) => income <= upTo)?.[1] ?? 0) : 1
  const cap = rule.cap ? rule.cap[fs] * (rule.from && rule.to ? phasedOut(income, rule.from[fs], rule.to[fs]) : 1) : Infinity
  return Math.min(federalTax * share, cap)
}

/** State income tax on a year of income, after the state's own pre-tax items have come off. */
export function stateIncomeTax(state: StateTaxData, income: number, fs: FilingStatus, federalTax: number): { tax: number; taxable: number; marginal: number } {
  const phase = state.deductionPhaseOut
  const lost = phase ? phase.amount[fs] * (1 - phasedOut(income, phase.from[fs], phase.to[fs])) : 0
  const taxable = Math.max(0, income - state.standardDeduction[fs] + lost - deductibleFederalTax(state, federalTax, income, fs))
  const brackets = state.highIncome && taxable > state.highIncome.over ? state.highIncome.brackets : state.brackets[fs]
  const credit = state.exemptionCredit[fs] * (state.creditPhaseOut ? phasedOut(income, state.creditPhaseOut.from[fs], state.creditPhaseOut.to[fs]) : 1)

  let tax = bracketTax(taxable, brackets)
  let marginal = marginalRate(taxable, brackets)
  if (state.recapture) {
    const { from, over } = state.recapture
    brackets.slice(1).forEach((b, i) => {
      const start = brackets[i].upTo!
      if (taxable > start) tax += (b.rate - brackets[i].rate) * start * (1 - phasedOut(income, Math.max(from, start), Math.max(from, start) + over))
    })
  }
  if (state.flatTax && taxable > state.flatTax.over) tax += state.flatTax.amount
  tax = Math.max(0, tax - credit)
  if (state.surtax && taxable > state.surtax.over) {
    tax += (taxable - state.surtax.over) * state.surtax.rate
    marginal += state.surtax.rate
  }
  return { tax, taxable, marginal }
}

/** One person's yearly pay and what comes out before tax. */
interface Earner {
  gross: number
  k401: number
  health: number
  hsa: number
  otherPre: number
}

const NOBODY: Earner = { gross: 0, k401: 0, health: 0, hsa: 0, otherPre: 0 }

function partnerEarner(p: Partner, tax: TaxYear): Earner {
  const gross = Math.max(0, p.salary)
  return {
    ...NOBODY,
    gross,
    k401: Math.min((gross * Math.max(0, p.k401Pct)) / 100, k401Limit(p.age, tax)),
    otherPre: Math.min(gross, Math.max(0, p.preTaxMonthly) * 12),
  }
}

/** The user's pay as the partner's paycheck sees it. */
function profileEarner(profile: Profile, tax: TaxYear, bonus = 0, rsu = 0): Earner {
  const pay = compute({ ...profile, partner: null }, tax, bonus, rsu)
  const line = (key: string) => pay.lines.find((l) => l.key === key)?.annual ?? 0
  const pre = pay.lines.filter((l) => l.kind === 'pretax').reduce((s, l) => s + l.annual, 0)
  const own = { gross: pay.gross, k401: pay.k401Annual, health: line('health'), hsa: pay.hsaAnnual }
  return { ...own, otherPre: pre - own.k401 - own.health - own.hsa }
}

/**
 * Annual tax and deductions on base salary plus `bonus` and `rsu` income. On a joint return,
 * `other` is the second earner: income tax is worked out on both paychecks together and this
 * result carries a share in proportion to this person's taxable pay.
 */
function compute(profile: Profile, tax: TaxYear, bonus: number, rsu: number, other: Earner = NOBODY): TakeHomeResult {
  const periods = PERIODS_PER_YEAR[profile.payFrequency]
  const salary = Math.max(0, profile.salary)
  const gross = salary + bonus + rsu
  const fs = profile.filingStatus
  const fed = tax.federal
  const state = tax.states[profile.state] ?? null

  // Pre-tax deductions
  const k401Wanted = ((salary + (profile.k401OnBonus ? bonus : 0)) * Math.max(0, profile.k401Pct)) / 100
  const k401Cap = k401Limit(profile.age, tax)
  const k401 = Math.min(k401Wanted, k401Cap)
  const health = Math.max(0, profile.healthPremiumPerPaycheck) * periods
  const hsa = Math.max(0, profile.hsaPerPaycheck) * periods
  const customPre = profile.deductions.filter((d) => d.preTax)
  const customPost = profile.deductions.filter((d) => !d.preTax)
  const otherPre = customPre.reduce((s, d) => s + Math.max(0, d.amountPerPaycheck) * periods, 0)
  const espp = esppContribution(profile).amount
  const me: Earner = { gross, k401, health, hsa, otherPre }
  const share = (own: number, theirs: number) => (own + theirs > 0 ? own / (own + theirs) : 1)

  // Federal income tax
  const federalPay = (e: Earner) => Math.max(0, e.gross - e.k401 - e.health - e.hsa - e.otherPre)
  const federalTaxable = Math.max(0, federalPay(me) + federalPay(other) - fed.standardDeduction[fs])
  const jointFederalTax = bracketTax(federalTaxable, fed.brackets[fs])
  const federalTax = jointFederalTax * share(federalPay(me), federalPay(other))

  // FICA: 401(k) deferrals do not reduce FICA wages; cafeteria-plan items do.
  const ficaPay = (e: Earner) => Math.max(0, e.gross - e.health - e.hsa - e.otherPre)
  const ficaWages = ficaPay(me)
  const f = fed.fica
  const socialSecurity = Math.min(ficaWages, f.socialSecurityWageBase) * f.socialSecurityRate
  const overThreshold = Math.max(0, ficaWages + ficaPay(other) - f.additionalMedicareThreshold[fs])
  const medicare = ficaWages * f.medicareRate + overThreshold * f.additionalMedicareRate * share(ficaWages, ficaPay(other))

  // State income tax, SDI, and any city or county tax
  let stateTax = 0
  let stateTaxable = 0
  let sdi = 0
  let localTax = 0
  let marginalStateRate = 0
  if (state) {
    const statePay = (e: Earner) =>
      Math.max(0, e.gross - (state.k401Deductible ? e.k401 : 0) - (state.healthDeductible ? e.health + e.otherPre : 0) - (state.hsaDeductible ? e.hsa : 0))
    const joint = stateIncomeTax(state, statePay(me) + statePay(other), fs, jointFederalTax)
    const mine = share(statePay(me), statePay(other))
    stateTax = joint.tax * mine
    stateTaxable = joint.taxable
    marginalStateRate = joint.marginal
    if (state.sdi) {
      const sdiWages = Math.max(0, gross - health - otherPre)
      sdi = Math.min(sdiWages, state.sdi.wageBase ?? Infinity) * state.sdi.rate
    }
    if (state.local) localTax = ((state.local.on === 'taxable' ? joint.taxable * mine : gross) * Math.max(0, profile.localTaxPct)) / 100
  }

  const lines: PayLine[] = []
  const add = (key: string, label: string, annual: number, kind: PayLine['kind']) => {
    if (annual > 0) lines.push({ key, label, annual, kind })
  }
  add('k401', '401(k)', k401, 'pretax')
  add('health', 'Health premiums', health, 'pretax')
  add('hsa', 'HSA', hsa, 'pretax')
  for (const d of customPre) add(d.id, d.name || 'Pre-tax deduction', d.amountPerPaycheck * periods, 'pretax')
  add('federal', 'Federal income tax', federalTax, 'tax')
  add('ss', 'Social Security', socialSecurity, 'tax')
  add('medicare', 'Medicare', medicare, 'tax')
  if (state) {
    add('state', `${state.name} income tax`, stateTax, 'tax')
    if (state.sdi) add('sdi', state.sdi.label, sdi, 'tax')
    add('local', 'City or county tax', localTax, 'tax')
  }
  add('espp', 'ESPP', espp, 'posttax')
  for (const d of customPost) add(d.id, d.name || 'Post-tax deduction', d.amountPerPaycheck * periods, 'posttax')

  const totalTax = federalTax + socialSecurity + medicare + stateTax + sdi + localTax
  const net = gross - lines.reduce((s, l) => s + l.annual, 0)

  const assumptions = [
    `Tax year ${tax.year}. Federal tables as of ${fed.asOf}.`,
    `Standard deduction (${fed.standardDeduction[fs].toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}); no itemized deductions, credits, or other income.`,
    'Annual tax is computed first, then spread evenly across pay periods. Real withholding (IRS Pub. 15-T, your W-4) will differ slightly.',
    '401(k) deferrals are treated as traditional (pre-tax): they reduce income tax but not Social Security or Medicare wages.',
    'Health premiums, payroll HSA, and other pre-tax deductions are treated as cafeteria-plan items that reduce both income tax and FICA wages.',
  ]
  if (other.gross > 0) {
    assumptions.push('You file together, so income tax is worked out on both paychecks and split by each person\'s taxable pay.')
  }
  if (profile.bonusAnnual > 0 || profile.rsuAnnual > 0) {
    assumptions.push(
      'Regular paychecks are taxed as if base salary were your only income. Bonus and RSUs are shown separately, taxed on top at your highest brackets. Employers withhold on them at flat supplemental rates, so your refund or balance due will differ.',
    )
  }
  if (espp > 0) {
    assumptions.push('ESPP contributions come out of each paycheck after tax, on base salary. The discount is taxed as income when you sell, which is not modeled.')
  }
  if (state) {
    assumptions.push(
      state.status === 'estimated'
        ? `${state.name} figures for ${tax.year} are estimated. ${state.source}`
        : `${state.name} tables as of ${state.asOf}. ${state.source}`,
    )
    if (!state.hsaDeductible && hsa > 0) assumptions.push(`${state.name} taxes payroll HSA contributions.`)
    if (!state.k401Deductible && k401 > 0) assumptions.push(`${state.name} taxes 401(k) contributions now and leaves withdrawals in retirement alone.`)
    if (!state.healthDeductible && health + otherPre > 0) assumptions.push(`${state.name} taxes health premiums and other pre-tax payroll items.`)
    if (!state.sdi) assumptions.push('State payroll charges such as paid family leave are not included.')
  } else {
    assumptions.push('No state income tax applied.')
  }
  if (k401Wanted > k401Cap) {
    assumptions.push(`401(k) deferral capped at the ${tax.year} limit of $${k401Cap.toLocaleString('en-US')}.`)
  }

  return {
    taxYear: tax.year,
    periods,
    gross,
    lines,
    net,
    totalTax,
    effectiveTaxRate: gross > 0 ? totalTax / gross : 0,
    marginalFederalRate: marginalRate(federalTaxable, fed.brackets[fs]),
    marginalStateRate,
    federalTaxable,
    stateTaxable,
    k401Annual: k401,
    k401Capped: k401Wanted > k401Cap,
    hsaAnnual: hsa,
    esppAnnual: espp,
    assumptions,
  }
}

/** The partner's pay when both incomes go on one return. */
const jointPartner = (profile: Profile, tax: TaxYear): Earner => (profile.partner && profile.filingStatus === 'mfj' ? partnerEarner(profile.partner, tax) : NOBODY)

/**
 * Annual take-home estimate for regular paychecks (base salary only). Annual
 * tax is computed first; callers divide by `periods` for a per-paycheck view.
 * Bonus and RSUs are handled by `calcExtras`.
 */
export function calcTakeHome(profile: Profile, tax: TaxYear): TakeHomeResult {
  return compute(profile, tax, 0, 0, jointPartner(profile, tax))
}

/** The partner as a profile of their own. Unmarried partners are each taxed as single. */
export function partnerProfile(profile: Profile, partner: Partner): Profile {
  const joint = profile.filingStatus === 'mfj'
  return {
    ...profile,
    salary: partner.salary,
    payFrequency: 'monthly',
    filingStatus: joint ? 'mfj' : 'single',
    age: partner.age,
    k401Pct: partner.k401Pct,
    healthPremiumPerPaycheck: Math.min(partner.preTaxMonthly, partner.salary / 12),
    hsaPerPaycheck: 0,
    deductions: [],
    bonusAnnual: 0,
    rsuAnnual: 0,
    esppPct: 0,
    partner: null,
  }
}

/** The partner's yearly take-home, or null without one. */
export function calcPartnerTakeHome(profile: Profile, tax: TaxYear): TakeHomeResult | null {
  const { partner } = profile
  if (!partner || partner.salary <= 0) return null
  return compute(partnerProfile(profile, partner), tax, 0, 0, profile.filingStatus === 'mfj' ? profileEarner(profile, tax) : NOBODY)
}

/**
 * Bonus, RSUs, and ESPP. Bonus and RSU income is stacked on top of base salary,
 * so the tax attributed to it is the difference between total tax with and
 * without it, split in proportion to each amount.
 */
export function calcExtras(profile: Profile, tax: TaxYear): ExtrasResult {
  const bonus = Math.max(0, profile.bonusAnnual)
  const rsu = Math.max(0, profile.rsuAnnual)
  const other = jointPartner(profile, tax)
  const base = compute(profile, tax, 0, 0, other)
  const all = compute(profile, tax, bonus, rsu, other)
  // On a joint return a bonus also raises the tax on the partner's pay, and that belongs to the bonus.
  const spill = other.gross > 0 && profile.partner
    ? (() => {
        const partner = partnerProfile(profile, profile.partner)
        const taxWith = (b: number, r: number) => compute(partner, tax, 0, 0, profileEarner(profile, tax, b, r)).totalTax
        return taxWith(bonus, rsu) - taxWith(0, 0)
      })()
    : 0
  const extraTax = all.totalTax - base.totalTax + spill
  const extraK401 = all.k401Annual - base.k401Annual
  const extra = bonus + rsu
  const bonusTax = extra > 0 ? (extraTax * bonus) / extra : 0
  const rsuTax = extraTax - bonusTax

  const { amount: contribution, capped } = esppContribution(profile)
  const discount = Math.min(Math.max(profile.esppDiscountPct, 0), 99) / 100
  const stockValue = contribution / (1 - discount)

  const bonusNet = bonus - extraK401 - bonusTax
  const rsuNet = rsu - rsuTax
  return {
    bonus: { gross: bonus, k401: extraK401, tax: bonusTax, net: bonusNet },
    rsu: { gross: rsu, tax: rsuTax, net: rsuNet },
    espp: { contribution, stockValue, gain: stockValue - contribution, capped },
    totalGross: all.gross,
    totalTax: base.totalTax + extraTax,
    totalNet: base.net + bonusNet + rsuNet,
    effectiveTaxRate: all.gross > 0 ? (base.totalTax + extraTax) / all.gross : 0,
    marginalFederalRate: all.marginalFederalRate,
    marginalStateRate: all.marginalStateRate,
  }
}
