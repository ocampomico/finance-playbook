import { useMemo, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  afterTaxPoints,
  budgetAnnualSpending,
  fireGap,
  fireNumber,
  fireTarget,
  PERIODS_PER_YEAR,
  preTaxShare,
  projectFoo,
  realReturn,
  spendingMultiple,
  WITHDRAWAL_RATES,
  withdrawalTaxRate,
  yearsToFire,
  type Balances,
  type InvestedAccount,
  type ProjectionPoint,
  type StepForecast,
} from '../engine'
import rates from '../data/rates.json'
import { useChartMarker } from '../marker'
import { useDerived, useStore } from '../state'
import { Button, Card, Grid, Hero, Num, Select, Toggle, usd, usdCompact } from '../ui'
import { ProgressCard } from './Progress'

type Scenario = 'foo' | 'pace'
type SeriesKey = 'netWorth' | InvestedAccount | 'cash'

const SCENARIOS: { id: Scenario; label: string }[] = [
  { id: 'foo', label: 'Following the checklist' },
  { id: 'pace', label: 'Current allocations' },
]

// Fixed order and fixed colors: an account keeps its color whether or not others are shown.
const SERIES: { key: SeriesKey; label: string; color: string; width: number }[] = [
  { key: 'netWorth', label: 'Net worth', color: 'var(--ink)', width: 2.5 },
  { key: 'k401', label: '401(k)', color: 'var(--series-1)', width: 2 },
  { key: 'ira', label: 'IRA', color: 'var(--series-2)', width: 2 },
  { key: 'brokerage', label: 'Brokerage', color: 'var(--series-3)', width: 2 },
  { key: 'cash', label: 'Cash', color: 'var(--series-4)', width: 2 },
  { key: 'hsa', label: 'HSA', color: 'var(--series-5)', width: 2 },
]

/** How far below and above the expected return the weak and strong markets sit, in points a year. */
const SPREAD = 2

const W = 640
const H = 300
const PAD = { top: 12, right: 12, bottom: 28, left: 52 }

/** Slides the marker along the line from one point to the next. */
const GLIDE = 'transition-transform duration-100 ease-out'

/** Round a maximum up to a tidy axis ceiling with four intervals. */
function niceMax(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] }
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  return { top: step * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * step) }
}

function Swatch({ color }: { color: string }) {
  return <span aria-hidden="true" className="inline-block h-0.5 w-3.5 shrink-0 rounded-full" style={{ background: color }} />
}

function Chart({
  points,
  series,
  value,
  label,
  target,
  band,
}: {
  points: ProjectionPoint[]
  series: typeof SERIES
  value: (p: ProjectionPoint, k: SeriesKey) => number
  label: string
  /** FIRE target per point, in the chart's units, and the index where net worth first reaches it. */
  target?: { values: number[]; hit: number | null }
  /** Net worth in a weak and a strong market, shaded behind the lines. */
  band?: { low: number[]; high: number[] }
}) {
  const n = points.length
  const { top, ticks } = niceMax(Math.max(...points.flatMap((p) => series.map((s) => value(p, s.key))), ...(target?.values ?? []), ...(band?.high ?? [])))
  const x = (i: number) => PAD.left + (n > 1 ? (i / (n - 1)) * (W - PAD.left - PAD.right) : 0)
  const y = (v: number) => H - PAD.bottom - (Math.min(top, Math.max(0, v)) / top) * (H - PAD.top - PAD.bottom)
  const path = (k: SeriesKey) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(value(p, k)).toFixed(1)}`).join('')
  const everyN = n > 32 ? 10 : 5
  const indexAt = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * W
    const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (n - 1))
    return Math.min(n - 1, Math.max(0, i))
  }
  const { at, pinned, open, below, handlers } = useChartMarker(n, indexAt)
  const h = at !== null ? points[at] : null

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        // pan-y leaves up and down swipes to the page and sideways drags to the chart
        className={`w-full touch-pan-y select-none [-webkit-touch-callout:none] ${pinned ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
        role="img"
        aria-label={label}
        {...handlers}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)" className="num">
              {usdCompact(t)}
            </text>
          </g>
        ))}
        {band && (
          <path
            d={`${band.high.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}${band.low
              .map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .reverse()
              .join('')}Z`}
            fill="var(--ink)"
            opacity="0.08"
          />
        )}
        {points.map((p, i) =>
          p.age % everyN === 0 || i === n - 1 ? (
            <text key={p.age} x={x(i)} y={H - 8} textAnchor={i === n - 1 ? 'end' : 'middle'} fontSize="11" fill="var(--muted)" className="num">
              {i === n - 1 && p.age % everyN !== 0 ? `age ${p.age}` : p.age}
            </text>
          ) : null,
        )}
        {target && (
          <g>
            <path
              d={target.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}
              fill="none"
              stroke="var(--muted)"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
            <text x={PAD.left + 4} y={y(target.values[0]) - 6} fontSize="11" fill="var(--muted)" className="num">
              FIRE {usdCompact(target.values[n - 1])}
            </text>
          </g>
        )}
        {/* Accounts first, net worth last so the total sits on top. */}
        {[...series].reverse().map((s) => (
          <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {h && at !== null && (
          <g>
            <line y1={PAD.top} y2={H - PAD.bottom} stroke="var(--field)" strokeWidth="1" className={GLIDE} style={{ transform: `translateX(${x(at)}px)` }} />
            {/* Same stacking as the lines, with a bigger dot on the heavier ones */}
            {[...series].reverse().map((s) => (
              <circle
                key={s.key}
                r={s.width > 2 ? 7 : 4.5}
                fill={s.color}
                stroke="var(--card)"
                strokeWidth="2"
                // The drawing shrinks to fit a phone, so the dots are drawn larger there
                className={`${GLIDE} ${s.width > 2 ? 'max-sm:[r:12px]' : 'max-sm:[r:7px]'}`}
                style={{ transform: `translate(${x(at)}px, ${y(value(h, s.key))}px)` }}
              />
            ))}
          </g>
        )}
        {target && target.hit !== null && (
          <circle cx={x(target.hit)} cy={y(target.values[target.hit])} r="4.5" fill="var(--card)" stroke="var(--ink)" strokeWidth="2" />
        )}
      </svg>
      {/* On phones the popover sits above the chart, clear of the finger. Shifting it by the same
          percentage as its position keeps it inside the chart from edge to edge. */}
      {h && at !== null && open && (
        <div
          className={`num pointer-events-none absolute z-10 w-max min-w-44 rounded-lg border border-line bg-card px-3 py-2 text-xs shadow-sm sm:top-2 ${
            at > n / 2 ? 'sm:right-[calc(102%-var(--at))]' : 'sm:left-[calc(var(--at)+2%)]'
          } max-sm:left-(--at) max-sm:max-w-full max-sm:-translate-x-(--at) max-sm:transition-[left,translate] max-sm:duration-100 max-sm:ease-out ${
            below ? 'max-sm:top-full' : 'max-sm:bottom-full'
          }`}
          style={{ '--at': `${(x(at) / W) * 100}%` } as CSSProperties}
        >
          <p className="mb-1 font-medium">Age {h.age}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-2 whitespace-nowrap">
              <Swatch color={s.color} />
              {s.label}
              <span className={`ml-auto pl-4 ${s.key === 'netWorth' ? 'font-semibold' : 'font-medium'}`}>{usd(value(h, s.key))}</span>
            </p>
          ))}
          {band && (
            <p className="flex items-center gap-2 whitespace-nowrap text-muted">
              Range
              <span className="ml-auto pl-4">
                {usdCompact(band.low[at])} to {usdCompact(band.high[at])}
              </span>
            </p>
          )}
          {target && (
            <p className="mt-1 flex items-center gap-2 border-t border-line pt-1 whitespace-nowrap text-muted">
              FIRE target
              <span className="ml-auto pl-4 font-medium">{usd(target.values[at])}</span>
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function when(step: StepForecast, age: number, retireAge: number): string {
  if (!step.applicable) return 'Not applicable'
  if (step.months === null) return `After age ${retireAge}`
  if (step.months === 0) return 'Now'
  const m = step.months + 1
  const years = Math.floor(m / 12)
  const rest = m % 12
  const span = [years ? `${years} yr` : '', rest ? `${rest} mo` : ''].filter(Boolean).join(' ')
  return `Age ${age + years} · in ${span}`
}

export function Projection() {
  const { state, setProjection, setFoo } = useStore()
  const { tax, profile, budget, pay, partnerPay, plan, tagged, savingsRate, householdIncome, fooInputs: foo } = useDerived()
  const { projection: s } = state
  const [real, setReal] = useState(true)
  const [scenario, setScenario] = useState<Scenario>('foo')

  const budgetSpending = Math.round(budgetAnnualSpending(budget))
  const spending = s.fireSpending ?? budgetSpending
  const gap = fireGap(spending, s.fireIncome)

  const result = useMemo(() => projectFoo(profile, foo, s, plan, tax, undefined, householdIncome), [profile, foo, s, plan, tax, householdIncome])
  const markets = useMemo(
    () =>
      [-SPREAD, SPREAD].map((d) => {
        const settings = { ...s, annualReturnPct: Math.max(0, s.annualReturnPct + d) }
        return { settings, points: projectFoo(profile, foo, settings, plan, tax, undefined, householdIncome).points }
      }),
    [profile, foo, s, plan, tax, householdIncome],
  )
  const autoTax = useMemo(
    () => withdrawalTaxRate({ need: gap, otherIncome: s.fireIncome, preTaxShare: preTaxShare(result.points, scenario, s), status: profile.filingStatus, state: profile.state }, tax),
    [gap, s, result.points, scenario, profile.filingStatus, profile.state, tax],
  )
  const withdrawalTax = s.taxWithdrawals ? (s.withdrawalTaxPct === null ? autoTax : s.withdrawalTaxPct / 100) : 0
  const points = useMemo(() => afterTaxPoints(result.points, s, withdrawalTax), [result.points, s, withdrawalTax])
  const last = points[points.length - 1]
  const other: Scenario = scenario === 'foo' ? 'pace' : 'foo'
  const adj = (v: number, p: ProjectionPoint) => v / (real ? p.deflator : 1)
  const value = (p: ProjectionPoint, k: SeriesKey) => adj(p[scenario][k], p)
  const used = (k: keyof Balances) => points.some((p) => p.foo[k] > 0.5 || p.pace[k] > 0.5)
  const series = SERIES.filter((x) => x.key === 'netWorth' || used(x.key))
  const hasDebt = used('debt')
  const rows = points.filter((p, i) => i === 0 || i === points.length - 1 || p.age % 5 === 0)
  const diff = last[scenario].netWorth - last[other].netWorth
  const million = points.find((p) => value(p, 'netWorth') >= 1_000_000)?.age ?? null
  const name = SCENARIOS.find((x) => x.id === scenario)!.label

  const fire = fireTarget(points, scenario, gap, s.withdrawalPct)
  const rate = savingsRate ?? 0
  const returnAfterInflation = realReturn(s.annualReturnPct, s.inflationPct)
  const years = yearsToFire(rate, returnAfterInflation, s.withdrawalPct)
  const yearsSavingMore = yearsToFire(rate + 0.1, returnAfterInflation, s.withdrawalPct)
  const hit = fire.crossing
  const range = [
    { label: 'Weak', settings: markets[0].settings, points: afterTaxPoints(markets[0].points, markets[0].settings, withdrawalTax) },
    { label: 'Expected', settings: s, points },
    { label: 'Strong', settings: markets[1].settings, points: afterTaxPoints(markets[1].points, markets[1].settings, withdrawalTax) },
  ].map((m) => ({ ...m, end: m.points[m.points.length - 1], fire: fireTarget(m.points, scenario, gap, s.withdrawalPct).crossing }))
  const worth = (list: ProjectionPoint[]) => list.map((p) => value(p, 'netWorth'))
  const fireLine = fire.target > 0 ? { values: points.map((_, i) => (real ? fire.target : fire.nominalTargets[i])), hit: hit?.index ?? null } : undefined
  const fireSummary =
    fire.target <= 0
      ? ''
      : hit
        ? ` FIRE number ${usdCompact(fire.target)} in today's dollars, reached at age ${hit.age}.`
        : ` FIRE number ${usdCompact(fire.target)} in today's dollars, not reached by age ${last.age}.`

  const setBalance = (k: InvestedAccount, v: number) => setProjection({ balances: { ...s.balances, [k]: v } })
  const matchShare = foo.hasMatch && foo.matchPct > 0 ? Math.min(1, profile.k401Pct / foo.matchPct) : 0
  const contributions: [string, number][] = [
    ['401(k), from your paycheck', pay.k401Annual / 12],
    ['Employer match', ((profile.salary / 12) * s.employerMatchPct * matchShare) / 100],
    ...(profile.partner
      ? ([
          ["Partner's 401(k)", (partnerPay?.k401Annual ?? 0) / 12],
          ["Partner's match", ((profile.partner.salary / 12) * s.partnerMatchPct * (profile.partner.matchPct > 0 ? Math.min(1, profile.partner.k401Pct / profile.partner.matchPct) : 0)) / 100],
        ] as [string, number][])
      : []),
    ['HSA, from your paycheck', (profile.hsaPerPaycheck * PERIODS_PER_YEAR[profile.payFrequency]) / 12],
    ['Roth IRA', plan.current.roth],
    ['HSA, direct', plan.current.hsa],
    ['Brokerage', plan.current.brokerage],
    ['Cash savings', plan.current.cash],
    ['Extra debt payments', plan.current.debt],
  ]

  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
      <div className="min-w-0 space-y-4 lg:order-2">
        <div role="group" aria-label="Scenario" className="inline-flex rounded-lg border border-line bg-card p-0.5">
          {SCENARIOS.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={scenario === x.id}
              onClick={() => setScenario(x.id)}
              className={`min-h-9 rounded-md px-3.5 text-sm ${scenario === x.id ? 'bg-accent font-medium text-on-accent' : 'text-muted hover:text-ink'}`}
            >
              {x.label}
            </button>
          ))}
        </div>

        <Hero label={`${name} · net worth at age ${last.age}`} live>
          <p className="num mt-2 text-5xl font-semibold tracking-tighter">{usdCompact(adj(last[scenario].netWorth, last))}</p>
          <p className="num mt-2 text-sm text-muted">
            {real ? `In today's dollars, or ${usdCompact(last[scenario].netWorth)} in future dollars` : `In future dollars, or ${usdCompact(last[scenario].netWorth / last.deflator)} in today's dollars`} · {usdCompact(adj(Math.abs(diff), last))}{' '}
            {diff >= 0 ? 'more' : 'less'} than {scenario === 'foo' ? 'your current allocations' : 'following the checklist'} ({usdCompact(adj(last[other].netWorth, last))})
            {million !== null && ` · first $1M at age ${million}`}
          </p>
          {withdrawalTax > 0 && <p className="mt-1 text-sm text-muted">After {Math.round(withdrawalTax * 100)}% income tax on 401(k) and traditional IRA withdrawals.</p>}
        </Hero>

        {profile.salary <= 0 && (
          <p className="rounded-xl border border-line bg-card p-4 text-sm text-muted">Enter your salary on the Paycheck tab to project contributions.</p>
        )}

        {points.length > 1 && (
          <Card title="Growth by account" aside={real ? "Today's dollars" : 'Future dollars'}>
            <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
              {series.map((x) => (
                <li key={x.key} className="flex items-center gap-1.5">
                  <Swatch color={x.color} />
                  {x.label}
                </li>
              ))}
            </ul>
            <Chart
              points={points}
              series={series}
              value={value}
              label={`${name}: projected balances by age. Net worth reaches ${usdCompact(value(last, 'netWorth'))} at age ${last.age}.${fireSummary} Full figures are in the table below.`}
              target={fireLine}
              band={{ low: worth(range[0].points), high: worth(range[2].points) }}
            />
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-muted">
              <span aria-hidden="true" className="inline-block h-2.5 w-3.5 shrink-0 rounded-xs bg-ink/10" />
              Net worth between a weak and a strong market
            </p>
            {fireLine && (
              <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
                <span aria-hidden="true" className="inline-block w-3.5 shrink-0 border-t-[1.5px] border-dashed border-muted" />
                FIRE target{!real && ', rising with inflation'}
              </p>
            )}
            <div className="mt-1 flex flex-wrap gap-x-6">
              <Toggle label="Show in today's dollars" checked={real} onChange={setReal} />
              <Toggle label="Take out income tax on withdrawals" checked={s.taxWithdrawals} onChange={(taxWithdrawals) => setProjection({ taxWithdrawals })} />
            </div>
          </Card>
        )}

        {points.length > 1 && (
          <Card title="If markets do better or worse" aside={real ? "Today's dollars" : 'Future dollars'}>
            <table className="num w-full text-right text-sm">
              <thead className="text-[13px] text-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="py-2 text-left font-medium">
                    Market
                  </th>
                  <th scope="col" className="py-2 pl-2 font-medium">
                    Per year
                  </th>
                  <th scope="col" className="py-2 pl-2 font-medium">
                    At age {last.age}
                  </th>
                  {fire.target > 0 && (
                    <th scope="col" className="py-2 pl-2 font-medium">
                      FIRE
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {range.map((m) => (
                  <tr key={m.label} className={m.label === 'Expected' ? 'font-semibold' : ''}>
                    <th scope="row" className={`py-2 text-left ${m.label === 'Expected' ? 'font-semibold' : 'font-normal'}`}>
                      {m.label}
                    </th>
                    <td className="py-2 pl-2">{+m.settings.annualReturnPct.toFixed(2)}%</td>
                    <td className="py-2 pl-2">{usdCompact(value(m.end, 'netWorth'))}</td>
                    {fire.target > 0 && <td className="py-2 pl-2">{m.fire ? `Age ${m.fire.age}` : `After ${last.age}`}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted">Two points a year below and above your {s.annualReturnPct}%. Real years swing far more than this, so treat it as a range, not a floor and a ceiling.</p>
          </Card>
        )}

        <ProgressCard yearly={result.points.map((p) => Math.round(p.foo.netWorth))} current={result.points[0].foo} />

        <Card title="FIRE target" aside={name}>
          <Grid>
            <Num
              label="Retirement spending"
              prefix="$"
              value={spending}
              hint={s.fireSpending === null && budgetSpending > 0 ? 'Per year, from your budget' : "Per year, today's dollars"}
              onChange={(fireSpending) => setProjection({ fireSpending })}
            />
            <Select
              label="Safe withdrawal rate"
              value={String(s.withdrawalPct)}
              options={WITHDRAWAL_RATES.map((r) => ({ value: String(r), label: `${r.toFixed(2)}% (${+spendingMultiple(r).toFixed(1)}x)` }))}
              hint="4% means saving 25 times your spending"
              onChange={(v) => setProjection({ withdrawalPct: Number(v) })}
            />
            <Num
              label="Other income then"
              prefix="$"
              value={s.fireIncome}
              hint="Per year: side work, rent, pension"
              onChange={(fireIncome) => setProjection({ fireIncome })}
            />
          </Grid>
          {s.fireSpending !== null && budgetSpending > 0 && Math.abs(s.fireSpending - budgetSpending) >= 1 && (
            <div className="mt-2">
              <Button variant="ghost" onClick={() => setProjection({ fireSpending: null })}>
                Use budget ({usd(budgetSpending)} a year)
              </Button>
            </div>
          )}
          {fire.target > 0 ? (
            <dl className="num mt-4 divide-y divide-line border-t border-line text-sm" aria-live="polite">
              <div className="flex justify-between gap-3 py-2">
                <dt>FIRE number</dt>
                <dd className="text-right font-medium">
                  {usd(fire.target)}
                  <span className="block text-xs font-normal text-muted">
                    {+spendingMultiple(s.withdrawalPct).toFixed(1)} times {usd(gap)}, in today's dollars
                  </span>
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2">
                <dt>Range</dt>
                <dd className="text-right font-medium">
                  {usdCompact(gap * 20)} to {usdCompact(gap * 30)}
                  <span className="block text-xs font-normal text-muted">20 times if you can earn or cut back, 30 to be careful</span>
                </dd>
              </div>
              <div className="flex justify-between gap-3 py-2">
                <dt>Reached</dt>
                <dd className="text-right font-medium">
                  {hit === null ? 'Not reached in this range' : hit.index === 0 ? `Now, at age ${hit.age}` : `Age ${hit.age} · in ${hit.index} yr`}
                </dd>
              </div>
              {hit && (
                <div className="flex justify-between gap-3 py-2">
                  <dt>Net worth then</dt>
                  <dd className="text-right font-medium">
                    {usd(real ? hit.balance : hit.nominalBalance)}
                    {!real && hit.index > 0 && <span className="block text-xs font-normal text-muted">{usd(hit.balance)} in today's dollars</span>}
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-4 border-t border-line pt-3 text-sm text-muted">
              {spending > 0 ? 'Your other income already covers your spending, so there is nothing left for savings to pay for.' : 'Enter what you expect to spend each year in retirement to see your FIRE number.'}
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            An estimate from your inputs: spending minus other income, divided by the withdrawal rate, then compared with projected net worth in today's dollars through age {last.age}
            {withdrawalTax > 0 ? ', after income tax on withdrawals' : ''}.
            {hit && hit.age < 59.5 && ' Before 59½, most 401(k) and IRA withdrawals carry a 10% penalty unless you plan around it, for example with Roth conversions or brokerage money first.'}
          </p>
        </Card>

        <Card title="Getting to FIRE sooner">
          <dl className="num divide-y divide-line text-sm">
            <div className="flex justify-between gap-3 py-2">
              <dt>
                Savings rate
                <span className="block text-xs text-muted">Share of take-home pay, with 401(k) and HSA added back</span>
              </dt>
              <dd className="text-right font-medium">{savingsRate !== null ? `${Math.round(rate * 100)}%` : 'Enter your salary'}</dd>
            </div>
            {savingsRate !== null && (
              <div className="flex justify-between gap-3 py-2">
                <dt>
                  Time to FIRE at that rate
                  <span className="block text-xs text-muted">Starting from zero and living on the rest</span>
                </dt>
                <dd className="text-right font-medium">{years === null ? 'Not at this rate' : `${Math.round(years)} years`}</dd>
              </div>
            )}
            {savingsRate !== null && rate <= 0.9 && yearsSavingMore !== null && (
              <div className="flex justify-between gap-3 py-2">
                <dt>If you saved 10 points more</dt>
                <dd className="text-right font-medium">{Math.round(yearsSavingMore)} years</dd>
              </div>
            )}
            <div className="flex justify-between gap-3 py-2">
              <dt>
                Every $100 a month you stop spending
                <span className="block text-xs text-muted">You need less, and you have more to invest</span>
              </dt>
              <dd className="text-right font-medium">{usd(fireNumber(1200, s.withdrawalPct))} less to save</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted">
            Uses your {s.annualReturnPct}% return and {s.inflationPct}% inflation. Ideas from Mr. Money Mustache:{' '}
            <a className="text-accent underline" href="https://www.mrmoneymustache.com/2012/01/13/the-shockingly-simple-math-behind-early-retirement/" target="_blank" rel="noreferrer">
              savings rate<span className="sr-only"> (opens in a new tab)</span>
            </a>{' '}
            and{' '}
            <a className="text-accent underline" href="https://www.mrmoneymustache.com/2012/05/29/how-much-do-i-need-for-retirement/" target="_blank" rel="noreferrer">
              how much you need<span className="sr-only"> (opens in a new tab)</span>
            </a>
            .
          </p>
        </Card>

        <Card title="Balances by age" aside={name}>
          {/* Focusable so the table can be scrolled with the keyboard when many accounts are shown. */}
          <div tabIndex={0} role="region" aria-label="Balances by age" className="overflow-x-auto">
            <table className="num w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Age
                  </th>
                  {series
                    .filter((x) => x.key !== 'netWorth')
                    .map((x) => (
                      <th key={x.key} scope="col" className="py-2 pl-3 text-right font-medium whitespace-nowrap">
                        {x.label}
                      </th>
                    ))}
                  {hasDebt && (
                    <th scope="col" className="py-2 pl-3 text-right font-medium">
                      Debt
                    </th>
                  )}
                  <th scope="col" className="py-2 pl-3 text-right font-medium whitespace-nowrap">
                    Net worth
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((p, i) => (
                  <tr key={p.age}>
                    <th scope="row" className="py-2 text-left font-normal whitespace-nowrap">
                      {p.age}
                      {i === 0 && <span className="text-muted"> · today</span>}
                    </th>
                    {series
                      .filter((x) => x.key !== 'netWorth')
                      .map((x) => (
                        <td key={x.key} className="py-2 pl-3 text-right text-muted">
                          {usd(value(p, x.key))}
                        </td>
                      ))}
                    {hasDebt && <td className="py-2 pl-3 text-right text-muted">{p[scenario].debt > 0.5 ? `−${usd(adj(p[scenario].debt, p))}` : usd(0)}</td>}
                    <td className="py-2 pl-3 text-right font-medium">{usd(value(p, 'netWorth'))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">Net worth is all accounts plus cash and goal savings, minus debt{withdrawalTax > 0 ? ', after income tax on withdrawals' : ''}.</p>
        </Card>
      </div>

      <div className="min-w-0 space-y-4 lg:order-1">
        <Card title="What you have today">
          <Grid>
            <Num label="401(k)" prefix="$" value={s.balances.k401} onChange={(v) => setBalance('k401', v)} />
            <Num label="IRA" prefix="$" value={s.balances.ira} hint="Roth and traditional" onChange={(v) => setBalance('ira', v)} />
            {s.balances.ira > 0 && (
              <Num label="Traditional part" prefix="$" value={Math.min(s.traditionalIra, s.balances.ira)} hint="Of that IRA, not taxed yet" onChange={(traditionalIra) => setProjection({ traditionalIra })} />
            )}
            <Num label="Brokerage" prefix="$" value={s.balances.brokerage} onChange={(v) => setBalance('brokerage', v)} />
            <Num label="Cash" prefix="$" value={foo.cash} hint="Same as on Annual checklist" onChange={(cash) => setFoo({ cash })} />
            <Num label="HSA" prefix="$" value={s.balances.hsa} onChange={(v) => setBalance('hsa', v)} />
          </Grid>
          {profile.partner && <p className="mt-3 text-xs text-muted">Add your partner's accounts to each total.</p>}
        </Card>

        <Card title="What goes in each month" aside={tagged > 0 ? 'From your budget' : 'No savings line items yet'}>
          <dl className="num divide-y divide-line text-sm">
            {contributions
              .filter(([, v]) => v > 0)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 py-2">
                  <dt>{k}</dt>
                  <dd className="font-medium">{usd(v)}</dd>
                </div>
              ))}
          </dl>
          <p className="mt-3 text-[13px] text-muted">
            {tagged > 0
              ? `Your savings line items and brokerage contributions total ${usd(result.monthlySavings)} a month. "Current allocations" keeps them where they go today; "Following the checklist" sends the same ${usd(result.monthlySavings)} down the checklist instead. Change brokerage on the Annual checklist tab and the rest on Budget.`
              : `Using your budget's savings bucket (${usd(result.monthlySavings)} a month). Set brokerage contributions on the Annual checklist tab, or add savings line items on the Budget tab and pick where each one goes to see your real allocations.`}
          </p>
        </Card>

        <Card title="Assumptions">
          <Grid>
            <Num label="Retirement age" value={s.retireAge} max={100} hint={`You are ${profile.age}`} onChange={(retireAge) => setProjection({ retireAge })} />
            <Num label="Investment return" suffix="%" value={s.annualReturnPct} max={30} hint="Per year" onChange={(annualReturnPct) => setProjection({ annualReturnPct })} />
            <Num label="Cash interest" suffix="%" value={s.cashReturnPct} max={30} hint={`Per year. The average savings account pays ${rates.savingsAccount.value}%`} onChange={(cashReturnPct) => setProjection({ cashReturnPct })} />
            <Num label="Salary growth" suffix="%" value={s.salaryGrowthPct} max={30} hint="Per year" onChange={(salaryGrowthPct) => setProjection({ salaryGrowthPct })} />
            <Num label="Inflation" suffix="%" value={s.inflationPct} max={30} hint={`Per year. Last 12 months: ${rates.inflation.value}%`} onChange={(inflationPct) => setProjection({ inflationPct })} />
            <Num
              label="Employer match"
              suffix="%"
              value={s.employerMatchPct}
              max={100}
              hint="Of salary, at full match"
              onChange={(employerMatchPct) => setProjection({ employerMatchPct })}
            />
            {profile.partner && profile.partner.matchPct > 0 && (
              <Num
                label="Partner's match"
                suffix="%"
                value={s.partnerMatchPct}
                max={100}
                hint="Of their salary, at full match"
                onChange={(partnerMatchPct) => setProjection({ partnerMatchPct })}
              />
            )}
            {s.taxWithdrawals && (
              <Num
                label="Tax on withdrawals"
                suffix="%"
                value={s.withdrawalTaxPct ?? +(autoTax * 100).toFixed(1)}
                max={60}
                hint={s.withdrawalTaxPct === null ? 'Worked out from your retirement spending' : `Clear to work it out: ${(autoTax * 100).toFixed(1)}%`}
                onChange={(v) => setProjection({ withdrawalTaxPct: v > 0 ? v : null })}
              />
            )}
          </Grid>
          {s.taxWithdrawals && (
            <p className="mt-3 text-xs text-muted">
              Your 401(k) is counted as traditional, so income tax comes out when you use it. Roth money isn't taxed again. Brokerage gains and HSA money are left untaxed here: at most retirement incomes the federal rate on long-term gains is 0%, and HSA
              withdrawals for medical bills are tax-free. Uses {tax.year} tables for {tax.states[profile.state]?.name ?? 'a state without income tax'} and leaves out Social Security.
              {profile.partner && ' Your partner is assumed to work until the same year as you.'}
            </p>
          )}
        </Card>

        <Card title="When each step is complete" aside="Following the checklist">
          <ol className="divide-y divide-line text-sm">
            {result.steps.map((step) => (
              <li key={step.n} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
                <span>
                  <span className="num mr-3 text-muted">{step.n}</span>
                  {step.title}
                </span>
                <span className={`num ml-auto shrink-0 text-right ${step.months === 0 ? 'font-medium' : 'text-muted'}`}>
                  {step.months === 0 && <span aria-hidden="true">✓ </span>}
                  {when(step, profile.age, s.retireAge)}
                </span>
              </li>
            ))}
          </ol>
          {result.steps[6].months === null && profile.salary > 0 && (
            <p className="mt-3 border-t border-line pt-3 text-[13px] text-muted">
              At {usd(result.monthlySavings)} a month you never reach 25% of gross invested, so the later steps stay open.
            </p>
          )}
        </Card>

        <details className="rounded-xl border border-line bg-card p-5 text-sm sm:p-6">
          <summary className="cursor-pointer font-medium">How this is calculated</summary>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted">
            <li>
              <strong className="font-medium text-ink">Following the checklist</strong> sends {usd(result.monthlySavings)} a month (growing with salary) down the nine steps in order: deductible and emergency fund into cash, the match and employer plan into the 401(k), Roth IRA into the IRA, then brokerage up to 25% of gross, goals, low-interest debt. Anything left over goes to brokerage.
            </li>
            <li>
              <strong className="font-medium text-ink">Current allocations</strong> keeps every contribution where it goes today. Amounts above an account's annual limit spill into brokerage.
            </li>
            <li>Both include payroll 401(k) and HSA contributions and the employer match. Debt minimums are assumed to come from the rest of your budget.</li>
            <li>
              Investments return a constant {s.annualReturnPct}% a year; cash earns {s.cashReturnPct}%. Real markets vary and can lose money.
            </li>
            <li>Contributions grow with salary. Limits, expenses, and the deductible rise with inflation.</li>
            <li>Bonus, RSUs, and ESPP are not added to contributions, and the tax savings from extra pre-tax contributions are ignored.</li>
            <li>A hypothetical illustration, not a prediction or investment advice.</li>
          </ul>
        </details>
      </div>
    </div>
  )
}
