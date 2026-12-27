import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getTaxYear, taxYearFor } from './data/tax'
import {
  calcExtras,
  calcPartnerTakeHome,
  calcTakeHome,
  brokerageItems,
  savingsByDest,
  DEFAULT_COMPARE,
  DEFAULT_PROJECTION,
  DEFAULT_TEMPLATE,
  evaluateFoo,
  hydrateProgress,
  isValidIsoDate,
  NO_PROGRESS,
  normalizeWithdrawalPct,
  splitBudget,
  todayIso,
  type BudgetPlan,
  type CompareSettings,
  type FooInputs,
  type Partner,
  type PaydayRecord,
  type Progress,
  type ProjectionSettings,
  type SavingsPlan,
  type Profile,
  type TemplateItem,
} from './engine'

const STORAGE_KEY = 'finance-playbook:v1'

export interface AppState {
  version: 1
  taxYear: number
  /** Calendar year the app was last opened in, so January can start the year's contributions over. */
  openedYear: number
  profile: Profile
  foo: FooInputs
  budget: BudgetPlan
  checklist: { template: TemplateItem[]; paydays: Record<string, PaydayRecord> }
  projection: ProjectionSettings
  compare: CompareSettings
  progress: Progress
  /** ISO date the checklist balances were last edited. */
  balancesUpdatedAt: string | null
}

const thisYear = () => Number(todayIso().slice(0, 4))

export const DEFAULT_PARTNER: Partner = { salary: 0, age: 30, k401Pct: 0, matchPct: 0, preTaxMonthly: 0, k401Ytd: 0, rothYtd: 0 }

export function defaultState(): AppState {
  return {
    version: 1,
    taxYear: taxYearFor(thisYear()),
    openedYear: thisYear(),
    profile: {
      salary: 0,
      payFrequency: 'biweekly',
      nextPayDate: todayIso(),
      filingStatus: 'single',
      state: 'CA',
      localTaxPct: 0,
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
      partner: null,
    },
    foo: {
      cash: 0,
      highestDeductible: 0,
      monthlyExpenses: 0,
      emergencyMonths: 3,
      aprThreshold: 8,
      hasMatch: true,
      matchPct: 0,
      rothEligible: true,
      rothYtd: 0,
      hsaCoverage: 'none',
      hsaYtd: 0,
      k401Ytd: 0,
      otherInvestingMonthly: 0,
      debts: [],
      goals: [],
      skipGoals: false,
    },
    budget: {
      buckets: [
        { id: 'needs', name: 'Needs', pct: 50 },
        { id: 'wants', name: 'Wants', pct: 30 },
        { id: 'savings', name: 'Savings and debt', pct: 20 },
      ],
      takeHomeOverride: null,
      lineItems: [],
      savedSplits: [],
    },
    checklist: { template: DEFAULT_TEMPLATE, paydays: {} },
    projection: DEFAULT_PROJECTION,
    compare: DEFAULT_COMPARE,
    progress: NO_PROGRESS,
    balancesUpdatedAt: null,
  }
}

/** Sample profile: steps 1-3 met, emergency fund half funded. */
export function sampleState(): AppState {
  const s = defaultState()
  return {
    ...s,
    profile: {
      ...s.profile,
      salary: 95_000,
      k401Pct: 6,
      healthPremiumPerPaycheck: 85,
      hsaPerPaycheck: 50,
    },
    foo: {
      ...s.foo,
      cash: 9_000,
      highestDeductible: 3_000,
      monthlyExpenses: 6_000,
      matchPct: 4,
      hsaCoverage: 'self',
      hsaYtd: 1_100,
      rothYtd: 2_000,
      k401Ytd: 4_900,
      otherInvestingMonthly: 200,
      debts: [{ id: 'sample-car', name: 'Car loan', balance: 11_200, startBalance: 18_000, apr: 4.5, minPayment: 340, kind: 'car' }],
      goals: [{ id: 'sample-529', name: '529 plan', target: 20_000, balance: 2_500 }],
    },
    budget: {
      ...s.budget,
      lineItems: [
        { id: 'sample-rent', name: 'Rent', bucket: 'needs', amount: 2_100 },
        { id: 'sample-groceries', name: 'Groceries', bucket: 'needs', amount: 520 },
      ],
    },
    projection: { ...s.projection, balances: { k401: 31_000, ira: 6_500, hsa: 1_500, brokerage: 3_000 }, employerMatchPct: 4 },
    balancesUpdatedAt: todayIso(),
  }
}

/** Older saves kept one "invested today" number; treat it as the 401(k) balance. */
function hydrateProjection(raw: unknown): ProjectionSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ProjectionSettings> & { currentInvested?: number }
  const { currentInvested, ...rest } = r
  const balances = { ...DEFAULT_PROJECTION.balances, ...(typeof currentInvested === 'number' ? { k401: currentInvested } : {}), ...rest.balances }
  // Saves from before the FIRE target have neither field and pick up the defaults.
  const fireSpending = typeof rest.fireSpending === 'number' && rest.fireSpending >= 0 ? rest.fireSpending : null
  const fireIncome = typeof rest.fireIncome === 'number' && rest.fireIncome >= 0 ? rest.fireIncome : 0
  const withdrawalTaxPct = typeof rest.withdrawalTaxPct === 'number' && rest.withdrawalTaxPct >= 0 ? rest.withdrawalTaxPct : null
  return { ...DEFAULT_PROJECTION, ...rest, balances, fireSpending, fireIncome, withdrawalTaxPct, withdrawalPct: normalizeWithdrawalPct(rest.withdrawalPct) }
}

/** Saved payday lists keep their own copy of the text, so the tab's old name is swapped here. */
function renameTab(items: TemplateItem[]): TemplateItem[] {
  return items.map((t) => (t.text === 'Update balances in the Playbook' ? { ...t, text: 'Update balances on the Annual checklist tab' } : t))
}

/** Merge untrusted saved or imported data over defaults, section by section. */
export function hydrate(raw: unknown): AppState {
  const d = defaultState()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Partial<AppState>
  const profile = { ...d.profile, ...r.profile }
  if (!isValidIsoDate(profile.nextPayDate)) profile.nextPayDate = d.profile.nextPayDate
  // Saves from before the app kept track of the year are dated by their balances.
  const openedYear = typeof r.openedYear === 'number' ? r.openedYear : Number(r.balancesUpdatedAt?.slice?.(0, 4)) || d.openedYear
  // A new calendar year moves the tax tables along, and the yearly contribution totals start over.
  const newYear = openedYear < d.openedYear
  const startOver = newYear ? { k401Ytd: 0, rothYtd: 0 } : {}
  const partner = profile.partner && typeof profile.partner === 'object' ? { ...DEFAULT_PARTNER, ...profile.partner, ...startOver } : null
  return {
    version: 1,
    taxYear: typeof r.taxYear === 'number' && !newYear ? r.taxYear : d.taxYear,
    openedYear: d.openedYear,
    profile: { ...profile, partner, deductions: Array.isArray(profile.deductions) ? profile.deductions : [] },
    foo: {
      ...d.foo,
      ...r.foo,
      ...startOver,
      ...(newYear && { hsaYtd: 0 }),
      debts: Array.isArray(r.foo?.debts) ? r.foo.debts : [],
      goals: Array.isArray(r.foo?.goals) ? r.foo.goals : [],
    },
    budget: {
      ...d.budget,
      ...r.budget,
      buckets: Array.isArray(r.budget?.buckets) && r.budget.buckets.length === 3 ? r.budget.buckets : d.budget.buckets,
      lineItems: Array.isArray(r.budget?.lineItems) ? r.budget.lineItems : [],
      savedSplits: Array.isArray(r.budget?.savedSplits) ? r.budget.savedSplits.filter((s) => Array.isArray(s) && s.length === 3) : [],
    },
    checklist: {
      template: Array.isArray(r.checklist?.template) ? renameTab(r.checklist.template) : d.checklist.template,
      paydays: r.checklist?.paydays && typeof r.checklist.paydays === 'object' ? r.checklist.paydays : {},
    },
    projection: hydrateProjection(r.projection),
    compare: {
      state: typeof r.compare?.state === 'string' ? r.compare.state : null,
      householdIncome: typeof r.compare?.householdIncome === 'number' && r.compare.householdIncome > 0 ? r.compare.householdIncome : null,
    },
    progress: hydrateProgress(r.progress),
    balancesUpdatedAt: typeof r.balancesUpdatedAt === 'string' ? r.balancesUpdatedAt : null,
  }
}

function load(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? hydrate(JSON.parse(raw)) : defaultState()
  } catch {
    return defaultState()
  }
}

type Updater = (s: AppState) => AppState

interface Store {
  state: AppState
  update: (fn: Updater) => void
  setProfile: (patch: Partial<Profile>) => void
  /** Patch the partner's numbers. */
  setPartner: (patch: Partial<Partner>) => void
  /** Patch checklist inputs and stamp the "balances updated" date. */
  setFoo: (patch: Partial<FooInputs>) => void
  setBudget: (patch: Partial<BudgetPlan>) => void
  setProjection: (patch: Partial<ProjectionSettings>) => void
  setCompare: (patch: Partial<CompareSettings>) => void
  replace: (s: AppState) => void
  reset: () => void
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(load)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // Storage unavailable (private mode, quota): the app still works for this session.
    }
  }, [state])

  const update = useCallback((fn: Updater) => setState(fn), [])
  const store = useMemo<Store>(
    () => ({
      state,
      update,
      setProfile: (patch) => update((s) => ({ ...s, profile: { ...s.profile, ...patch } })),
      setPartner: (patch) => update((s) => ({ ...s, profile: { ...s.profile, partner: { ...(s.profile.partner ?? DEFAULT_PARTNER), ...patch } } })),
      setFoo: (patch) => update((s) => ({ ...s, foo: { ...s.foo, ...patch }, balancesUpdatedAt: todayIso() })),
      setBudget: (patch) => update((s) => ({ ...s, budget: { ...s.budget, ...patch } })),
      setProjection: (patch) => update((s) => ({ ...s, projection: { ...s.projection, ...patch } })),
      setCompare: (patch) => update((s) => ({ ...s, compare: { ...s.compare, ...patch } })),
      replace: (s) => setState(s),
      reset: () => {
        try {
          localStorage.removeItem(STORAGE_KEY)
        } catch {
          // ignore
        }
        setState(defaultState())
      },
    }),
    [state, update],
  )

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

export function useStore(): Store {
  const s = useContext(Ctx)
  if (!s) throw new Error('useStore must be used inside StoreProvider')
  return s
}

/** Everything the screens derive from the profile, computed once per state change. */
export function useDerived() {
  const { state } = useStore()
  return useMemo(() => {
    const tax = getTaxYear(state.taxYear)
    // Planning a year that hasn't started: nothing has gone in yet.
    const aheadOfYear = tax.year > thisYear()
    const nothingYet = { k401Ytd: 0, rothYtd: 0 }
    const profile = aheadOfYear && state.profile.partner ? { ...state.profile, partner: { ...state.profile.partner, ...nothingYet } } : state.profile
    const pay = calcTakeHome(profile, tax)
    const partnerPay = calcPartnerTakeHome(profile, tax)
    const extras = calcExtras(profile, tax)
    const budget = splitBudget(state.budget, (pay.net + (partnerPay?.net ?? 0)) / 12)
    // Savings line items, when tagged, are the source of truth for investing outside payroll.
    const itemized = savingsByDest(state.budget)
    const tagged = itemized.roth + itemized.brokerage + itemized.hsa + itemized.cash + itemized.debt
    // Brokerage money typed in on its own counts along with the line items, unless one covers it.
    const brokerage = brokerageItems(state.budget).length > 0 ? itemized.brokerage : state.foo.otherInvestingMonthly
    const savings = { ...itemized, brokerage }
    // Left blank, monthly expenses follow the budget: its needs items, or the needs share without any.
    const needs = budget.buckets.find((b) => b.id === 'needs')
    const budgetExpenses = Math.round(needs?.assigned || needs?.amount || 0)
    const fooInputs: FooInputs = {
      ...state.foo,
      ...(aheadOfYear && { ...nothingYet, hsaYtd: 0 }),
      otherInvestingMonthly: savings.roth + savings.brokerage + savings.hsa,
      monthlyExpenses: state.foo.monthlyExpenses || budgetExpenses,
    }
    const householdIncome = state.compare.householdIncome ?? undefined
    const foo = evaluateFoo(profile, fooInputs, tax, householdIncome)

    // Savings line items drive the projection when they exist; otherwise fall back to the savings bucket.
    const bucketAmount = budget.buckets.find((b) => b.id === 'savings')?.amount ?? 0
    const plan: SavingsPlan =
      tagged > 0
        ? { monthlySavings: savings.roth + savings.brokerage + savings.hsa + savings.cash + savings.debt, current: savings }
        : { monthlySavings: Math.max(bucketAmount, savings.brokerage), current: savings }
    // Take-home with pre-tax savings added back, and the share of it that gets saved.
    const payrollSaving = pay.k401Annual + pay.hsaAnnual + (partnerPay?.k401Annual ?? 0)
    const available = budget.takeHome * 12 + payrollSaving
    const savingsRate = available > 0 ? Math.min(1, (plan.monthlySavings * 12 + payrollSaving) / available) : null
    const current = foo.steps.find((s) => s.n === foo.currentStep) ?? null
    return { tax, aheadOfYear, profile, pay, partnerPay, extras, foo, fooInputs, budget, savings, tagged, current, plan, savingsRate, budgetExpenses, householdIncome }
  }, [state])
}

export const newId = () => crypto.randomUUID()
