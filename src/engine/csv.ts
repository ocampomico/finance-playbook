import { lineItemDest } from './budget'
import type { BudgetPlan, BudgetResult, FooResult, SavingsDest, StepStatus } from './types'

export type CsvCell = string | number | null | undefined

export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  done: 'Done',
  'in-progress': 'In progress',
  'not-started': 'Not started',
  na: 'Not applicable',
}

export const SAVINGS_DEST_LABEL: Record<SavingsDest, string> = {
  cash: 'Cash savings',
  roth: 'Roth IRA',
  brokerage: 'Brokerage',
  hsa: 'HSA',
  debt: 'Extra debt payment',
  other: 'Something else',
}

// Spreadsheets run a cell as a formula when it starts with one of these.
const FORMULA_START = /^[=+\-@\t\r]/

/**
 * One CSV field. Numbers are written bare so spreadsheets read them as numbers,
 * which also means a negative number is never mistaken for a formula. Text that
 * could be read as a formula gets a leading single quote.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const text = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** A full CSV file: UTF-8 BOM for Excel, a header row, CRLF line endings (RFC 4180). */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(','))
  return `﻿${lines.join('\r\n')}\r\n`
}

/** `finance-playbook-2026-11-29.csv`, or with a kind: `finance-playbook-budget-2026-11-29.csv`. Uses the local date. */
export function csvFilename(date: Date, kind?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return `finance-playbook-${kind ? `${kind}-` : ''}${day}.csv`
}

const round = (n: number, digits = 2) => {
  const f = 10 ** digits
  return Math.round(n * f) / f
}

export function playbookCsv(result: FooResult): string {
  const header = ['Step', 'Title', 'Status', 'Current step', 'Progress %', 'Unit', 'Amount so far', 'Target', 'Remaining', 'Detail', 'Next action']
  const rows = result.steps.map((s) => {
    const a = s.amounts
    return [
      s.n,
      s.title,
      STEP_STATUS_LABEL[s.status],
      s.n === result.currentStep ? 'Yes' : 'No',
      s.status === 'na' ? null : round(s.progress * 100, 1),
      a ? (a.unit === 'usd' ? 'USD' : 'Percent') : null,
      a ? round(a.current) : null,
      a ? round(a.target) : null,
      a ? round(a.remaining) : null,
      s.detail,
      s.action,
    ]
  })
  return toCsv(header, rows)
}

export function budgetCsv(plan: BudgetPlan, result: BudgetResult): string {
  const bucketName = new Map(plan.buckets.map((b) => [b.id, b.name]))
  const header = ['Item', 'Bucket', 'Monthly amount', 'Share of take-home %', 'Savings destination']
  const rows = plan.lineItems.map((l) => [
    l.name,
    bucketName.get(l.bucket) ?? l.bucket,
    round(l.amount),
    result.takeHome > 0 ? round((l.amount / result.takeHome) * 100, 1) : null,
    l.bucket === 'savings' ? SAVINGS_DEST_LABEL[lineItemDest(l)] : null,
  ])
  return toCsv(header, rows)
}
