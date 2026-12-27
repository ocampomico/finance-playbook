# Finance Playbook

A personal finance tool that turns a salary into a take-home number, a monthly budget, a ranked answer to "what should my next dollar do?", a payday checklist, and a projection of where each account ends up.

Live at https://www.ocampomico.com/tools/financeplaybook/

![Paycheck tab with the built-in sample data loaded](docs/screenshot.png)

## Your data stays in the browser

Everything runs in the browser. The app has no backend and makes no network requests with your numbers. State is saved to `localStorage` under `finance-playbook` keys, and the Data tab can export it as JSON, import it back, or erase it. Clearing site data in your browser removes it too.

## Tabs

- **Paycheck**: take-home pay from salary after federal tax, FICA, state and local tax, and deductions, for 2026 or 2027. Covers every state. A partner's pay can be added, taxed together on a joint return or separately. Bonus, RSUs, and ESPP are estimated separately.
- **Annual checklist**: nine money steps in order, with progress on each, the next action, and a dollar amount. Export the steps, their status, and amounts as CSV.
- **Budget**: split take-home by percentage (presets or saved custom splits), add line items, see what is left to allocate. Export line items as CSV.
- **Projection**: balances by account and age, following the checklist versus current allocations. A FIRE target (retirement spending minus other income, divided by a 3 to 5% withdrawal rate) is drawn on the chart, with the age it is first reached. Balances are shown after income tax on 401(k) and traditional IRA withdrawals, and a weak and a strong market show the range. Net worth can be saved each month and charted against the plan. Also shows your savings rate, the years to FIRE at that rate, and how much less you need for every $100 a month you stop spending. The FIRE math follows Mr. Money Mustache's posts on [savings rate](https://www.mrmoneymustache.com/2012/01/13/the-shockingly-simple-math-behind-early-retirement/) and [how much you need](https://www.mrmoneymustache.com/2012/05/29/how-much-do-i-need-for-retirement/).
- **Compare**: household income, net worth without the home, retirement accounts, cash, and savings rate next to the state, US, and age group medians. Figures come from the Census Bureau and the Bureau of Economic Analysis.
- **Payday routine**: a checklist for each pay date with amounts filled in, a streak, and history.
- **Data**: JSON export and import, loading sample data, deleting everything, and the tax tables in use with their sources.

## Local development

Use Node 22, which is what CI and the Amplify build run.

```sh
npm ci
npm run dev     # http://localhost:5173
npm run lint    # oxlint
npm test        # engine unit tests (Vitest)
npm run build   # typecheck and production build into dist/
```

Production builds assume the app is served from `/tools/financeplaybook/`. Set `BASE_PATH=/` to build for the site root.

## Deployment

This repo isn't deployed on its own. The portfolio repo (`ocampomico/portfolio`) runs `scripts/build-tools.sh` during its Amplify build, which clones this repo, runs `npm ci && npm run build`, and copies `dist/` into `/tools/financeplaybook/` on ocampomico.com.

On every push to `main`, the CI workflow lints, tests, and builds, then calls the Amplify webhook stored in the `AMPLIFY_WEBHOOK_URL` repository secret. That starts a rebuild of the site so the change goes live. If the secret isn't set, the deploy step is skipped.

The screenshot above was taken at 1280x800 with Playwright after clicking "Load sample data".

## Structure

- `src/engine/`: pure TypeScript calculation engine (tax, annual checklist, budget, payday routine, projection, withdrawal taxes, FIRE target, progress, CSV export). No UI imports; covered by the `*.test.ts` files next to it.
- `src/data/tax/<year>/`: versioned tax tables and contribution limits as JSON, each with a source and an "as of" date. A yearly update is a data change.
- `src/data/tax/states.json`: income tax rates and deductions for every state but California, with links to each revenue department. `2027` holds changes already in law.
- `src/data/benchmarks.json`: Census medians by state and age, updated by hand once a year.
- `src/data/rates.json`: US savings rate, inflation, and savings account interest from FRED. `scripts/update-rates.mjs` refreshes it before each build and keeps the committed copy if the download fails.
- `src/views/`: one file per tab.
- `src/state.tsx`: app state, persistence, and derived values.

## Notes

Results are estimates for planning, not tax, legal, or investment advice. State figures for 2027 stay at 2026 wherever the state hasn't published them. State payroll charges other than California SDI are left out, and so are credits, dependents, and itemized deductions.
