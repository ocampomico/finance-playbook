import { describe, expect, it } from 'vitest'
import { getTaxYear } from '../data/tax'
import { budgetCsv, csvCell, csvFilename, evaluateFoo, stepsCsv, splitBudget, toCsv, type BudgetPlan, type FooInputs, type Profile } from './index'

const BOM = '﻿'
const body = (csv: string) => csv.slice(BOM.length)
const lines = (csv: string) => body(csv).split('\r\n').slice(0, -1)

describe('csvCell', () => {
  it('leaves plain text and numbers alone', () => {
    expect(csvCell('Rent')).toBe('Rent')
    expect(csvCell(1234.5)).toBe('1234.5')
    expect(csvCell(0)).toBe('0')
  })

  it('quotes commas, quotes and newlines (RFC 4180)', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('line one\nline two')).toBe('"line one\nline two"')
    expect(csvCell('cr\rlf')).toBe('"cr\rlf"')
  })

  it('writes empty cells for missing or non-finite values', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell('')).toBe('')
    expect(csvCell(Number.NaN)).toBe('')
    expect(csvCell(Number.POSITIVE_INFINITY)).toBe('')
  })

  it('prefixes text that a spreadsheet would run as a formula', () => {
    expect(csvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(csvCell('+1')).toBe("'+1")
    expect(csvCell('-5')).toBe("'-5")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('\tx')).toBe("'\tx")
    expect(csvCell('\rx')).toBe('"\'\rx"')
  })

  it('quotes after prefixing when the formula also has a comma', () => {
    expect(csvCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"')
  })

  it('does not prefix negative numbers stored as numbers', () => {
    expect(csvCell(-5)).toBe('-5')
    expect(csvCell(-0.25)).toBe('-0.25')
  })

  it('only checks the first character', () => {
    expect(csvCell('Car - used')).toBe('Car - used')
    expect(csvCell('me@example')).toBe('me@example')
  })

  it('keeps unicode as is', () => {
    expect(csvCell('Café ☕ 日本')).toBe('Café ☕ 日本')
    expect(csvCell('Ñandú, 🐦')).toBe('"Ñandú, 🐦"')
  })
})

describe('toCsv', () => {
  it('starts with a UTF-8 BOM and uses CRLF line endings', () => {
    const csv = toCsv(['A', 'B'], [[1, 'x']])
    expect(csv.startsWith(BOM)).toBe(true)
    expect(body(csv)).toBe('A,B\r\n1,x\r\n')
  })

  it('writes just the header when there are no rows', () => {
    expect(toCsv(['A', 'B'], [])).toBe(`${BOM}A,B\r\n`)
  })

  it('survives a round trip through UTF-8 bytes with unicode intact', () => {
    const csv = toCsv(['Name'], [['Épargne 💰']])
    const bytes = new TextEncoder().encode(csv)
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe(csv)
  })
})

describe('csvFilename', () => {
  it('uses the local date', () => {
    expect(csvFilename(new Date(2026, 0, 5, 23, 30))).toBe('finance-playbook-2026-01-05.csv')
    expect(csvFilename(new Date(2026, 10, 29), 'budget')).toBe('finance-playbook-budget-2026-11-29.csv')
  })
})

const tax = getTaxYear(2026)
const profile: Profile = {
  salary: 100_000,
  payFrequency: 'biweekly',
  nextPayDate: '2026-11-20',
  filingStatus: 'single',
  state: 'CA',
  age: 30,
  k401Pct: 2,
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
  cash: 1_500,
  highestDeductible: 2_000,
  monthlyExpenses: 3_000,
  emergencyMonths: 3,
  aprThreshold: 8,
  hasMatch: true,
  matchPct: 4,
  rothEligible: true,
  rothYtd: 0,
  hsaCoverage: 'none',
  hsaYtd: 0,
  k401Ytd: 0,
  otherInvestingMonthly: 0,
  debts: [{ id: 'd', name: '=Visa, "gold"', balance: 600, startBalance: 1_000, apr: 24, minPayment: 25, kind: 'consumer' }],
  goals: [],
  skipGoals: true,
}

describe('stepsCsv', () => {
  const result = evaluateFoo(profile, foo, tax)
  const rows = lines(stepsCsv(result))

  it('has a header and one row per step', () => {
    expect(rows[0]).toBe('Step,Title,Status,Current step,Progress %,Unit,Amount so far,Target,Remaining,Detail,Next action')
    expect(rows).toHaveLength(10)
  })

  it('writes amounts as bare numbers with no currency symbols', () => {
    expect(rows[1]).toBe('1,Cover your deductible,In progress,Yes,75,USD,1500,2000,500,"$1,500 of $2,000","Add $500 to savings to cover your $2,000 deductible."')
    expect(rows[2].startsWith('2,Get the full employer match,In progress,No,50,Percent,2,4,2,')).toBe(true)
    expect(rows[3].startsWith('3,Pay off high-interest debt,In progress,No,40,USD,400,1000,600,')).toBe(true)
  })

  it('escapes user-entered names that end up in the action text', () => {
    expect(rows[3].endsWith(`"Pay off $600 of high-interest debt, starting with =Visa, ""gold"" ($600 at 24%)."`)).toBe(true)
  })

  it('leaves progress and amounts blank for steps that do not apply', () => {
    expect(rows[8]).toBe('8,Save for big costs ahead,Not applicable,No,,,,,,Marked not applicable,')
  })
})

describe('budgetCsv', () => {
  const plan: BudgetPlan = {
    buckets: [
      { id: 'needs', name: 'Needs', pct: 50 },
      { id: 'wants', name: 'Wants', pct: 30 },
      { id: 'savings', name: 'Savings', pct: 20 },
    ],
    takeHomeOverride: 5_000,
    lineItems: [
      { id: '1', name: 'Rent, utilities', bucket: 'needs', amount: 1_800.5 },
      { id: '2', name: '-Refund', bucket: 'wants', amount: -50 },
      { id: '3', name: 'Roth IRA', bucket: 'savings', amount: 500 },
    ],
    savedSplits: [],
  }

  it('writes one row per line item with numbers left as numbers', () => {
    const rows = lines(budgetCsv(plan, splitBudget(plan, 0)))
    expect(rows).toEqual([
      'Item,Bucket,Monthly amount,Share of take-home %,Savings destination',
      '"Rent, utilities",Needs,1800.5,36,',
      "'-Refund,Wants,-50,-1,",
      'Roth IRA,Savings,500,10,Roth IRA',
    ])
  })

  it('writes just the header with no line items and no take-home', () => {
    const empty = { ...plan, lineItems: [], takeHomeOverride: null }
    expect(budgetCsv(empty, splitBudget(empty, 0))).toBe(`${BOM}Item,Bucket,Monthly amount,Share of take-home %,Savings destination\r\n`)
  })
})
