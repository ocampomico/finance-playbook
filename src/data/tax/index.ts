// Tax data registry. A yearly update is a data change: add a folder for the
// new year, register it here, and nothing in the engine needs to change.
import type { Bracket, FederalTaxData, FilingStatus, LimitsData, StateTaxData, TaxYear } from '../../engine/types'
import federal2026 from './2026/federal.json'
import ca2026 from './2026/CA.json'
import limits2026 from './2026/limits.json'
import federal2027 from './2027/federal.json'
import ca2027 from './2027/CA.json'
import limits2027 from './2027/limits.json'
import statesJson from './states.json'

type ByStatus<T> = Record<FilingStatus, T>
/** Where each rate starts, as [income, rate]. */
type Steps = [number, number][]

interface StateYear {
  brackets: Steps | ByStatus<Steps>
  /** Standard deduction plus personal exemptions. "federal" follows the federal standard deduction. */
  deduction?: ByStatus<number> | 'federal'
  credit?: ByStatus<number>
}

type StateRecord = StateYear &
  Omit<Partial<StateTaxData>, 'brackets' | 'highIncome'> & {
    name: string
    sourceUrl: string
    highIncome?: { over: number; brackets: Steps }
    /** What the figures leave out. */
    note?: string
    /** What a law already on the books changes for 2027. */
    2027?: Partial<StateYear>
  }

/** Every state with an income tax on wages, except California, which has its own files. */
const STATES = statesJson as unknown as Record<string, StateRecord>

export const NO_INCOME_TAX: Record<string, string> = {
  AK: 'Alaska',
  FL: 'Florida',
  NV: 'Nevada',
  NH: 'New Hampshire',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  WA: 'Washington',
  WY: 'Wyoming',
}

const each = <T>(f: (s: FilingStatus) => T): ByStatus<T> => ({ single: f('single'), mfj: f('mfj'), hoh: f('hoh') })
const toBrackets = (steps: Steps): Bracket[] => steps.map(([, rate], i) => ({ rate, upTo: steps[i + 1]?.[0] ?? null }))

function buildState(code: string, record: StateRecord, year: number, federal: FederalTaxData): StateTaxData {
  const { 2027: next, brackets: base, deduction, credit, highIncome, note, ...rest } = record
  const figures: StateYear = { brackets: base, deduction, credit, ...(year >= 2027 ? next : {}) }
  const { brackets } = figures
  return {
    hsaDeductible: true,
    k401Deductible: true,
    healthDeductible: true,
    taxesRetirement: true,
    surtax: null,
    sdi: null,
    ...rest,
    code,
    asOf: '2026-12-26',
    status: year >= 2027 ? 'estimated' : 'published',
    source: [
      year >= 2027
        ? next
          ? 'Includes changes already in law for 2027. Anything the state has not published yet stays at 2026.'
          : 'No change in law for 2027. Amounts tied to inflation stay at 2026 until the state publishes them.'
        : `${year} rates and deductions.`,
      note,
    ]
      .filter(Boolean)
      .join(' '),
    standardDeduction: figures.deduction === 'federal' ? federal.standardDeduction : (figures.deduction ?? each(() => 0)),
    exemptionCredit: figures.credit ?? each(() => 0),
    brackets: each((s) => toBrackets(Array.isArray(brackets) ? brackets : brackets[s])),
    highIncome: highIncome && { over: highIncome.over, brackets: toBrackets(highIncome.brackets) },
  }
}

function buildYear(year: number, federal: FederalTaxData, california: StateTaxData, limits: LimitsData): TaxYear {
  const states = Object.entries(STATES).map(([code, record]) => [code, buildState(code, record, year, federal)] as const)
  return { year, federal, states: { ...Object.fromEntries(states), CA: california }, limits }
}

const ca = { k401Deductible: true, healthDeductible: true, taxesRetirement: true, ...ca2026 } as StateTaxData

export const TAX_YEARS: Record<number, TaxYear> = {
  2026: buildYear(2026, federal2026 as FederalTaxData, ca, limits2026 as LimitsData),
  2027: buildYear(2027, federal2027 as FederalTaxData, { ...ca, ...ca2027 } as StateTaxData, limits2027 as LimitsData),
}

const YEARS = Object.keys(TAX_YEARS).map(Number)
export const LATEST_TAX_YEAR = Math.max(...YEARS)

/** The tables for a calendar year, or the closest ones there are. */
export const taxYearFor = (calendarYear: number) => Math.min(LATEST_TAX_YEAR, Math.max(Math.min(...YEARS), calendarYear))

export function getTaxYear(year: number): TaxYear {
  return TAX_YEARS[year] ?? TAX_YEARS[LATEST_TAX_YEAR]
}
