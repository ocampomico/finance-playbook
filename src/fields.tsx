import { brokerageItems } from './engine'
import { useDerived, useStore } from './state'
import { Num, usd } from './ui'

/** Monthly brokerage contributions. Edits the budget's line item when there is one, so the two never disagree. */
export function BrokerageField() {
  const { state, setFoo, setBudget } = useStore()
  const { savings } = useDerived()
  const items = brokerageItems(state.budget)

  if (items.length > 1) {
    return (
      <div className="min-w-0">
        <p className="mb-1.5 text-[13px] font-medium text-muted">Brokerage contributions</p>
        <p className="num flex h-10 items-center text-[15px] font-medium">{usd(savings.brokerage)}</p>
        <p className="mt-1 text-xs text-muted">Per month, from {items.length} Budget line items</p>
      </div>
    )
  }
  const [item] = items
  return (
    <Num
      label="Brokerage contributions"
      prefix="$"
      value={savings.brokerage}
      hint={item ? `Per month. Same as "${item.name}" in Budget` : 'Per month, outside your 401(k) and IRA'}
      onChange={(amount) =>
        item
          ? setBudget({ lineItems: state.budget.lineItems.map((l) => (l.id === item.id ? { ...l, amount } : l)) })
          : setFoo({ otherInvestingMonthly: amount })
      }
    />
  )
}
