// Writes the latest US savings rate, inflation, and savings account interest to src/data/rates.json.
// Runs before every build. If a download fails or looks wrong, the committed file stays.
import { writeFileSync } from 'node:fs'

const OUT = new URL('../src/data/rates.json', import.meta.url)

/** A monthly FRED series as [date, value] rows, oldest first. */
async function series(id) {
  const start = `${new Date().getFullYear() - 2}-01-01`
  const res = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${start}`, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`)
  const rows = (await res.text()).trim().split(/\r?\n/).slice(1).map((l) => l.split(','))
  return rows.filter(([, v]) => v !== '' && Number.isFinite(Number(v))).map(([d, v]) => [d, Number(v)])
}

const latest = (rows, min, max) => {
  const [asOf, value] = rows.at(-1)
  if (!(value > min && value < max)) throw new Error(`unexpected value ${value} for ${asOf}`)
  return { asOf, value: Number(value.toFixed(2)) }
}

try {
  const [saving, prices, deposits] = await Promise.all([series('PSAVERT'), series('CPIAUCNS'), series('SNDR')])
  const [asOf, price] = prices.at(-1)
  const yearAgo = prices.find(([d]) => d === `${Number(asOf.slice(0, 4)) - 1}${asOf.slice(4)}`)
  if (!yearAgo) throw new Error(`no price index a year before ${asOf}`)
  const rates = {
    personalSaving: latest(saving, -5, 50),
    inflation: latest([[asOf, (price / yearAgo[1] - 1) * 100]], -5, 20),
    savingsAccount: latest(deposits, 0, 15),
  }
  writeFileSync(OUT, `${JSON.stringify(rates, null, 2)}\n`)
  console.log(`rates: ${JSON.stringify(rates)}`)
} catch (e) {
  console.warn(`rates: keeping the saved file, ${e.message}`)
}
