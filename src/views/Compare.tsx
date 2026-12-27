import rates from '../data/rates.json'
import { ahead, benchmarks, compare, compareState, ownIncome, type Metric, type MetricId } from '../engine'
import { useDerived, useStore } from '../state'
import { Button, Card, Grid, Hero, Num, Select, formatDate, usd } from '../ui'

type Tab = 'pay' | 'checklist' | 'projection' | 'budget'

const ROWS: Record<MetricId, { title: string; note: string; missing: string; tab: Tab; tabName: string }> = {
  income: { title: 'Household income', note: 'Per year, before tax', missing: 'Enter your salary', tab: 'pay', tabName: 'Paycheck' },
  netWorth: { title: 'Net worth without your home', note: 'Accounts and cash, minus debt other than a mortgage', missing: 'Enter your balances', tab: 'projection', tabName: 'Projection' },
  retirement: { title: '401(k) and IRA', note: 'Medians count only households that have one', missing: 'Enter your balances', tab: 'projection', tabName: 'Projection' },
  cash: { title: 'Cash in the bank', note: 'Checking, savings, and CDs', missing: 'Enter your savings', tab: 'checklist', tabName: 'Annual checklist' },
  savingRate: { title: 'Savings rate', note: 'Share of take-home pay your budget saves. There is no state or age figure', missing: 'Enter your salary', tab: 'pay', tabName: 'Paycheck' },
}

const show = (m: Metric, n: number) => (m.unit === 'usd' ? usd(n) : `${n.toFixed(1)}%`)

function Bar({ label, value, max, text, you }: { label: string; value: number; max: number; text: string; you?: boolean }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_5rem] items-center gap-3 py-1 text-[13px]">
      <dt className={you ? 'font-medium' : 'text-muted'}>{label}</dt>
      <dd className="contents">
        <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-line">
          <span className={`block h-full rounded-full ${you ? 'bg-accent' : 'bg-field'}`} style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%` }} />
        </span>
        <span className={`num text-right ${you ? 'font-semibold' : 'text-muted'}`}>{text}</span>
      </dd>
    </div>
  )
}

export function Compare({ goTo }: { goTo: (tab: Tab) => void }) {
  const { state, setCompare } = useStore()
  const { savingsRate } = useDerived()
  const { profile, foo, projection, compare: settings } = state
  const metrics = compare({ profile, foo, balances: projection.balances, settings, savingsRate })
  const code = compareState(settings, profile)
  const states = benchmarks.states as Record<string, { name: string; netWorth: number | null }>
  const stateName = states[code]?.name
  const band = benchmarks.ages.find((b) => b.to === null || profile.age <= b.to)!
  const ageLabel = band.from === 0 ? 'Under 35' : band.to === null ? '65 and over' : `Ages ${band.from} to ${band.to}`
  const incomeBand = benchmarks.incomeByAge.find((b) => b.to === null || profile.age <= b.to)!
  const incomeAgeLabel = incomeBand.from === 0 ? 'Under 25' : incomeBand.to === null ? '65 and over' : `Ages ${incomeBand.from} to ${incomeBand.to}`
  const scores = [
    { label: 'people your age', ...ahead(metrics, 'age') },
    ...(stateName ? [{ label: stateName, ...ahead(metrics, 'state') }] : []),
    { label: 'the US', ...ahead(metrics, 'us') },
  ]
  const some = scores.some((s) => s.of > 0)
  const own = ownIncome(profile)

  return (
    <div className="space-y-4">
      <Hero label="At or above the median" live>
        {some ? (
          <dl className="mt-3 flex flex-wrap gap-x-10 gap-y-4">
            {scores
              .filter((s) => s.of > 0)
              .map((s) => (
                <div key={s.label} className="flex flex-col-reverse">
                  <dt className="text-sm text-muted">vs {s.label}</dt>
                  <dd className="num text-3xl font-semibold tracking-tight">
                    {s.ahead} of {s.of}
                  </dd>
                </div>
              ))}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-muted">Enter your salary and balances on the other tabs and they show up here next to the medians.</p>
        )}
      </Hero>

      <Card title="Who to compare with">
        <Grid>
          <Select
            label="State"
            value={code}
            onChange={(v) => setCompare({ state: v })}
            options={[{ value: '', label: 'US only' }, ...Object.entries(states).map(([value, s]) => ({ value, label: s.name }))]}
          />
          <Num
            label="Household income"
            prefix="$"
            value={settings.householdIncome ?? own}
            hint={settings.householdIncome === null ? (profile.partner ? 'Both paychecks' : "From your paycheck. Add a partner's pay") : `Clear to use your ${profile.partner ? 'paychecks' : 'paycheck'}: ${usd(own)}`}
            onChange={(v) => setCompare({ householdIncome: v > 0 ? v : null })}
          />
        </Grid>
        <p className="mt-3 text-xs text-muted">The medians are for whole households. If you share money with a partner, include their balances too for a fair match.</p>
        {stateName && states[code].netWorth === null && (
          <p className="mt-2 text-xs text-muted">Census doesn't publish savings and net worth for {stateName} because too few households there were surveyed.</p>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {metrics.map((m) => {
          const row = ROWS[m.id]
          const max = Math.max(m.you ?? 0, m.state ?? 0, m.us, m.age ?? 0)
          return (
            <Card key={m.id} title={row.title}>
              <dl>
                {m.you !== null && <Bar you label="You" value={m.you} max={max} text={show(m, m.you)} />}
                {m.age !== undefined && <Bar label={m.id === 'income' ? incomeAgeLabel : ageLabel} value={m.age} max={max} text={show(m, m.age)} />}
                {typeof m.state === 'number' && stateName && <Bar label={stateName} value={m.state} max={max} text={show(m, m.state)} />}
                <Bar label="US" value={m.us} max={max} text={show(m, m.us)} />
              </dl>
              <p className="mt-2 text-xs text-muted">{row.note}</p>
              {m.you === null && (
                <div className="mt-3">
                  <Button onClick={() => goTo(row.tab)}>
                    {row.missing} on {row.tabName}
                  </Button>
                </div>
              )}
            </Card>
          )
        })}
      </div>

      <Card title="Where these come from">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
          <li>The median is the middle household: half have more, half have less. Averages are left out because a few very rich households pull them far up.</li>
          <li>
            Net worth, retirement accounts, and cash:{' '}
            <a className="text-accent underline" href={benchmarks.wealth.sourceUrl} target="_blank" rel="noreferrer">
              Census wealth tables, {benchmarks.wealth.year}<span className="sr-only"> (opens in a new tab)</span>
            </a>
            . Their net worth also counts vehicles, so yours reads a little low by comparison.
          </li>
          <li>
            Income:{' '}
            <a className="text-accent underline" href={benchmarks.income.sourceUrl} target="_blank" rel="noreferrer">
              Census American Community Survey, {benchmarks.income.year}<span className="sr-only"> (opens in a new tab)</span>
            </a>
            .
          </li>
          <li>
            Savings rate:{' '}
            <a className="text-accent underline" href="https://fred.stlouisfed.org/series/PSAVERT" target="_blank" rel="noreferrer">
              US personal saving rate<span className="sr-only"> (opens in a new tab)</span>
            </a>
            , {formatDate(rates.personalSaving.asOf, { month: 'long', year: 'numeric' })}. It is a national average, and it is worked out a little differently from yours.
          </li>
          <li>Age groups are national. Census doesn't publish them by state.</li>
        </ul>
      </Card>
    </div>
  )
}
