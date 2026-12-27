import { useState } from 'react'
import { monthOf, monthsBetween, plannedAt, saveMonth, snapshot, todayIso, type Balances, type Progress } from '../engine'
import { useStore } from '../state'
import { Button, Card, Num, formatDate, usd, usdCompact } from '../ui'

const W = 640
const H = 200
const PAD = { top: 12, right: 12, bottom: 26, left: 52 }

const monthName = (month: string, style: 'short' | 'long' = 'short') => formatDate(`${month}-01`, { month: style, year: 'numeric' })

/** Saved months as dots on a line, with the plan dashed behind them. */
function ProgressChart({ progress }: { progress: Progress }) {
  const { entries, plan } = progress
  const first = entries[0].month
  const last = entries[entries.length - 1].month
  const span = Math.max(1, monthsBetween(first, last))
  const planned = plan ? entries.map((e) => plannedAt(plan, e.month)) : []
  const values = [...entries.map((e) => e.netWorth), ...planned.filter((v) => v !== null)]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const room = (max - min || Math.abs(max) || 1) * 0.12
  const [low, high] = [min - room, max + room]
  const x = (month: string) => PAD.left + (monthsBetween(first, month) / span) * (W - PAD.left - PAD.right)
  const y = (v: number) => H - PAD.bottom - ((v - low) / (high - low)) * (H - PAD.top - PAD.bottom)
  const line = (points: [string, number][]) => points.map(([m, v], i) => `${i ? 'L' : 'M'}${x(m).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const plannedPoints = entries.flatMap((e, i): [string, number][] => (typeof planned[i] === 'number' ? [[e.month, planned[i]]] : []))

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label={`Net worth from ${monthName(first, 'long')} to ${monthName(last, 'long')}, going from ${usd(entries[0].netWorth)} to ${usd(entries[entries.length - 1].netWorth)}. Every month is in the list below.`}
    >
      {[min, max].map((v, i) => (
        <g key={i}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--line)" />
          <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="num">
            {usdCompact(v)}
          </text>
        </g>
      ))}
      <text x={PAD.left} y={H - 6} fontSize="11" fill="var(--muted)">
        {monthName(first)}
      </text>
      <text x={W - PAD.right} y={H - 6} textAnchor="end" fontSize="11" fill="var(--muted)">
        {monthName(last)}
      </text>
      {plannedPoints.length > 1 && <path d={line(plannedPoints)} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="5 4" />}
      <path d={line(entries.map((e) => [e.month, e.netWorth]))} fill="none" stroke="var(--ink)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {entries.map((e) => (
        <circle key={e.month} cx={x(e.month)} cy={y(e.netWorth)} r="4.5" fill="var(--ink)" stroke="var(--card)" strokeWidth="2" />
      ))}
    </svg>
  )
}

/** Save net worth once a month and see it against the plan. `yearly` is the plan as projected today. */
export function ProgressCard({ yearly, current }: { yearly: number[]; current: Balances }) {
  const { state, update } = useStore()
  const { progress } = state
  const { entries, plan } = progress
  const thisMonth = monthOf(todayIso())
  const [month, setMonth] = useState('')
  const [amount, setAmount] = useState(0)

  const setProgress = (next: Progress) => update((s) => ({ ...s, progress: next }))
  const saved = entries.find((e) => e.month === thisMonth)
  const now = snapshot(thisMonth, current)
  const last = entries[entries.length - 1]
  const expected = plan && last ? plannedAt(plan, last.month) : null
  const gap = last && expected !== null ? last.netWorth - expected : 0
  const canAdd = /^\d{4}-\d{2}$/.test(month) && month < thisMonth && amount > 0

  return (
    <Card title="Your progress" aside={last ? `Last saved ${monthName(last.month)}` : undefined}>
      {entries.length === 0 && <p className="mb-3 text-sm text-muted">Save your net worth once a month to see how you are doing against today's plan. It stays in this browser.</p>}
      {last && (
        <p className="mb-3 text-sm" aria-live="polite">
          <span className="num font-semibold">{usd(last.netWorth)}</span> in {monthName(last.month, 'long')}
          {plan && expected !== null && last.month > plan.month && (
            <>
              ,{' '}
              <span className="num">
                {Math.abs(gap) < 500 ? 'right on plan' : `${usd(Math.abs(gap))} ${gap > 0 ? 'ahead of' : 'behind'} plan`}
              </span>
            </>
          )}
          .
        </p>
      )}
      {entries.length > 1 && (
        <>
          <ProgressChart progress={progress} />
          {plan && last.month > plan.month && (
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
              <span aria-hidden="true" className="inline-block w-3.5 shrink-0 border-t-[1.5px] border-dashed border-muted" />
              Plan from {monthName(plan.month)}, in future dollars
            </p>
          )}
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant={saved ? 'secondary' : 'primary'} onClick={() => setProgress(saveMonth(progress, now, yearly))} disabled={saved?.netWorth === now.netWorth}>
          {saved ? `Update ${monthName(thisMonth)}` : `Save ${monthName(thisMonth)}`}
        </Button>
        <span className="text-xs text-muted">
          {saved?.netWorth === now.netWorth ? 'Saved. Update your balances next month and save again.' : `Net worth ${usd(now.netWorth)}, from the balances on this tab`}
        </span>
      </div>

      <details className="mt-3 border-t border-line pt-3 text-sm">
        <summary className="cursor-pointer font-medium">{entries.length > 0 ? 'Saved months' : 'Add past months'}</summary>
        {entries.length > 0 && (
          <ul className="num mt-2 divide-y divide-line">
            {[...entries].reverse().map((e) => (
              <li key={e.month} className="flex items-center justify-between gap-3 py-1">
                <span>{monthName(e.month)}</span>
                <span className="ml-auto font-medium">{usd(e.netWorth)}</span>
                <Button variant="ghost" onClick={() => setProgress({ ...progress, entries: entries.filter((x) => x.month !== e.month) })}>
                  Remove<span className="sr-only"> {monthName(e.month)}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="min-w-0 text-[13px] font-medium text-muted">
            <span className="mb-1.5 block">Past month</span>
            <input
              type="month"
              max={thisMonth}
              value={month}
              placeholder="2026-01"
              onChange={(e) => setMonth(e.target.value)}
              className="num h-10 w-full min-w-0 rounded-lg border border-field bg-card px-3 text-[15px] text-ink"
            />
          </label>
          <Num label="Net worth then" prefix="$" value={amount} onChange={setAmount} />
          <Button
            disabled={!canAdd}
            onClick={() => {
              const { entries: next } = saveMonth(progress, { month, netWorth: Math.round(amount) }, yearly)
              // A past month has no plan of its own, so it leaves the plan alone.
              setProgress({ entries: next, plan })
              setMonth('')
              setAmount(0)
            }}
          >
            Add
          </Button>
        </div>
        {plan && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => setProgress({ entries, plan: { month: thisMonth, yearly } })}>Start a new plan from today</Button>
            <span className="text-xs text-muted">After a big change, such as a new job or a baby.</span>
          </div>
        )}
      </details>
    </Card>
  )
}
