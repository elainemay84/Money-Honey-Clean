import { useMemo, useState } from 'react'
import {
  calculatePayoffProjections,
  getPlannerDebtIssue,
  isFixedInstallmentDebt,
  loadPayoffPlan,
  savePayoffPlan
} from './payoffPlannerData.js'

const money = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const panel = {
  padding: 14,
  border: '1px solid var(--theme-border, #E9D6B7)',
  borderRadius: 'var(--theme-radius, 14px)',
  background: 'var(--theme-card, #FFFDF8)',
  color: 'var(--theme-text, #493320)'
}
const button = {
  minHeight: 36,
  padding: '7px 11px',
  border: '1px solid var(--theme-border, #E9D6B7)',
  borderRadius: 10,
  background: 'var(--theme-card, #FFFDF8)',
  color: 'var(--theme-text, #493320)',
  font: 'inherit',
  fontSize: 12,
  cursor: 'pointer'
}

function monthYear(date) {
  if (!date) return 'Not projected'
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  })
}

function dateLabel(date) {
  if (!date) return 'Not projected'
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  })
}

function loadInitialSettings(storage) {
  try {
    return { plan: loadPayoffPlan(storage), error: '' }
  } catch (error) {
    return { plan: null, error: error.message }
  }
}

function BalanceChart({ balances }) {
  const width = 340
  const height = 88
  const points = balances.map((balance, index) => {
    const x = balances.length <= 1 ? 0 : (index / (balances.length - 1)) * width
    const maxBalance = balances[0] || 1
    const y = height - (balance / maxBalance) * (height - 8) - 4
    return `${x},${y}`
  }).join(' ')
  return (
    <figure style={{ margin: 0 }} aria-label="Estimated debt balance chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Estimated total debt balance decreases over time"
        style={{ display: 'block', width: '100%', height: 88, overflow: 'visible' }}>
        <line x1="0" y1={height - 3} x2={width} y2={height - 3} stroke="var(--theme-border, #E9D6B7)" strokeWidth="1" />
        <polyline points={points} fill="none" stroke="var(--theme-accent, #B87522)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <figcaption style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, opacity: 0.75 }}>
        <span>Now: {money(balances[0] ?? 0)}</span>
        <span>{balances.at(-1) === 0 ? 'Estimated payoff' : 'Projection limit'}: {money(balances.at(-1) ?? 0)}</span>
      </figcaption>
    </figure>
  )
}

function Estimate({ label, result }) {
  return (
    <section style={{ ...panel, flex: '1 1 190px', minWidth: 0, padding: 11 }}>
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>{label}</div>
      <strong style={{ display: 'block', marginTop: 4, fontSize: 15 }}>
        {result.paidOff ? monthYear(result.debtFreeDate) : 'Cannot be paid off'}
      </strong>
      <div style={{ marginTop: 3, fontSize: 11 }}>Interest: {money(result.interest)}</div>
      {!result.paidOff && <div style={{ marginTop: 3, fontSize: 10 }}>Minimums do not reduce the balance enough, or the projection exceeds 600 months.</div>}
    </section>
  )
}

export default function PayoffPlanner({ debts, onClose, indexedSession = null }) {
  const storage = indexedSession?.storage ?? localStorage
  const [initial] = useState(() => loadInitialSettings(storage))
  const initialPlan = initial.plan
  const activeDebts = debts.filter(debt => !debt.archived && Number(debt.currentBalance) > 0)
  const [method, setMethod] = useState(initialPlan?.method ?? 'snowball')
  const [extraPayment, setExtraPayment] = useState(String(initialPlan?.extraMonthlyPayment ?? 0))
  const [choices, setChoices] = useState(() => new Map(
    (initialPlan?.debtChoices ?? []).map(choice => [choice.id, choice.included])
  ))
  const [customOrder, setCustomOrder] = useState(initialPlan?.customOrder ?? [])
  const [saveMessage, setSaveMessage] = useState('')
  const [settingsError, setSettingsError] = useState(initial.error)
  const eligibleDebts = activeDebts.filter(debt => !getPlannerDebtIssue(debt))
  const includedDebts = eligibleDebts.filter(debt => choices.has(debt.id)
    ? choices.get(debt.id)
    : !isFixedInstallmentDebt(debt))
  const orderedIds = [
    ...customOrder.filter(id => includedDebts.some(debt => debt.id === id)),
    ...includedDebts.map(debt => debt.id).filter(id => !customOrder.includes(id))
  ]
  const orderedIncludedDebts = orderedIds.map(id => includedDebts.find(debt => debt.id === id)).filter(Boolean)
  const projections = useMemo(() => {
    const extra = extraPayment.trim() === '' ? NaN : Number(extraPayment)
    if (!Number.isFinite(extra) || extra < 0) return null
    return calculatePayoffProjections({
      debts: includedDebts,
      extraMonthlyPayment: extra,
      method,
      customOrder: orderedIds
    })
  }, [includedDebts, extraPayment, method, orderedIds])
  const allRelevantDebts = [...activeDebts].sort((a, b) => a.name.localeCompare(b.name))
  const allEligibleDebtsSelected = eligibleDebts.length > 0 && includedDebts.length === eligibleDebts.length

  function updateChoice(id, included) {
    setChoices(current => new Map(current).set(id, included))
    setSaveMessage('')
  }

  function toggleAllEligibleDebts() {
    const included = !allEligibleDebtsSelected
    setChoices(current => {
      const next = new Map(current)
      activeDebts.forEach(debt => next.set(debt.id, eligibleDebts.includes(debt) && included))
      return next
    })
    setSaveMessage('')
  }

  function moveCustomDebt(id, direction) {
    const order = [...orderedIds]
    const index = order.indexOf(id)
    const nextIndex = index + direction
    if (index < 0 || nextIndex < 0 || nextIndex >= order.length) return
    ;[order[index], order[nextIndex]] = [order[nextIndex], order[index]]
    setCustomOrder(order)
    setSaveMessage('')
  }

  async function saveSettings() {
    try {
      const plan = {
        method,
        extraMonthlyPayment: extraPayment.trim() === '' ? NaN : Number(extraPayment),
        debtChoices: activeDebts.map(debt => ({
          id: debt.id,
          included: eligibleDebts.includes(debt) && includedDebts.includes(debt)
        })),
        customOrder: orderedIds
      }
      const saved = indexedSession
        ? await indexedSession.transaction(draft => savePayoffPlan(plan, draft))
        : savePayoffPlan(plan, storage)
      setChoices(new Map(saved.debtChoices.map(choice => [choice.id, choice.included])))
      setCustomOrder(saved.customOrder)
      setSettingsError('')
      setSaveMessage('Plan saved on this device.')
    } catch (error) {
      setSaveMessage(error.message)
    }
  }

  const result = projections?.selected
  const savings = projections?.interestSavings
  const monthProjectionText = (plan) => plan.paidOff ? monthYear(plan.debtFreeDate) : 'Cannot be paid off'
  const lastBalance = result?.balances.at(-1) ?? 0

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 40, display: 'flex', alignItems: 'center',
      justifyContent: 'center', padding: '12px 12px env(safe-area-inset-bottom)',
      background: '#33231299'
    }} onMouseDown={event => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section role="dialog" aria-modal="true" aria-label="Payoff Planner" style={{
        boxSizing: 'border-box', width: '100%', maxWidth: 760, maxHeight: '94dvh',
        overflow: 'auto', padding: 16, borderRadius: 'var(--theme-radius, 18px)',
        background: 'var(--theme-card, #FFF8ED)', color: 'var(--theme-text, #493320)',
        textAlign: 'left', fontSize: 13
      }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>Payoff Planner</h2>
            <div style={{ fontSize: 11, opacity: 0.75 }}>Estimates only. Your debt records and payments are not changed.</div>
          </div>
          <button type="button" aria-label="Close Payoff Planner" onClick={onClose} style={{ ...button, width: 36, padding: 0, fontSize: 20 }}>×</button>
        </header>

        <section style={{ ...panel, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginBottom: 10 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 700 }}>
            Payoff method
            <select value={method} onChange={event => { setMethod(event.target.value); setSaveMessage('') }}
              style={{ minHeight: 40, padding: '7px 9px', border: '1px solid var(--theme-border, #E9D6B7)', borderRadius: 9, background: 'var(--theme-card, #FFFDF8)', color: 'inherit', font: 'inherit' }}>
              <option value="snowball">Debt Snowball</option>
              <option value="avalanche">Debt Avalanche</option>
              <option value="custom">Custom Payoff</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 700 }}>
            Total extra toward all debts each month
            <input aria-label="Total extra toward all debts each month" type="number" min="0" step="any"
              value={extraPayment} onChange={event => { setExtraPayment(event.target.value); setSaveMessage('') }}
              style={{ minHeight: 40, boxSizing: 'border-box', width: '100%', padding: '7px 9px', border: '1px solid var(--theme-border, #E9D6B7)', borderRadius: 9, background: 'var(--theme-card, #FFFDF8)', color: 'inherit', font: 'inherit' }} />
          </label>
        </section>

        <section style={{ ...panel, marginBottom: 10 }}>
          <h3 style={{ margin: '0 0 7px', fontSize: 14 }}>Debts in this plan</h3>
          <p style={{ margin: '0 0 9px', fontSize: 10, opacity: 0.75 }}>
            Active debts are loaded from current balances. Fixed installment plans start excluded; no additional interest is applied to them.
          </p>
          {eligibleDebts.length > 0 && <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
            <button type="button" onClick={toggleAllEligibleDebts}
              style={{ ...button, minHeight: 30, padding: '5px 8px', fontSize: 11 }}>
              {allEligibleDebtsSelected ? 'Deselect All' : 'Select All'}
            </button>
          </div>}
          {!allRelevantDebts.length && <div style={{ fontSize: 11 }}>No active debt balances to project.</div>}
          <div style={{ display: 'grid', gap: 6 }}>
            {allRelevantDebts.map(debt => {
              const issue = getPlannerDebtIssue(debt)
              const included = !issue && (choices.has(debt.id) ? choices.get(debt.id) : !isFixedInstallmentDebt(debt))
              const orderIndex = orderedIds.indexOf(debt.id)
              return (
                <div key={debt.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8, alignItems: 'center', padding: '7px 8px', borderRadius: 9, background: 'color-mix(in srgb, var(--theme-accent, #B87522) 6%, var(--theme-card, #FFFDF8))' }}>
                  <label style={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', gap: 7, alignItems: 'start', cursor: issue ? 'not-allowed' : 'pointer' }}>
                    <input type="checkbox" checked={included} disabled={Boolean(issue)}
                      onChange={event => updateChoice(debt.id, event.target.checked)} />
                    <span style={{ minWidth: 0 }}>
                      <strong>{debt.name}</strong>
                      <span style={{ display: 'block', fontSize: 10, opacity: 0.8 }}>
                        {money(debt.currentBalance)} balance · {Number.isFinite(debt.interestRate) ? `${debt.interestRate}% APR` : isFixedInstallmentDebt(debt) ? 'fixed plan; no new interest' : 'APR missing'}
                        {Number.isFinite(debt.minimumPayment) ? ` · ${money(debt.minimumPayment)}/mo minimum` : ''}
                      </span>
                      {issue && <span style={{ display: 'block', fontSize: 10, color: '#A04432' }}>{issue}</span>}
                      {!issue && isFixedInstallmentDebt(debt) && <span style={{ display: 'block', fontSize: 10, opacity: 0.8 }}>Fixed installment plan; financing charges are assumed included in the balance.</span>}
                    </span>
                  </label>
                  {method === 'custom' && included && (
                    <span style={{ display: 'flex', gap: 3 }}>
                      <button type="button" aria-label={`Move ${debt.name} earlier`} disabled={orderIndex <= 0} onClick={() => moveCustomDebt(debt.id, -1)} style={button}>↑</button>
                      <button type="button" aria-label={`Move ${debt.name} later`} disabled={orderIndex >= orderedIds.length - 1} onClick={() => moveCustomDebt(debt.id, 1)} style={button}>↓</button>
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </section>

        {settingsError && <p role="alert" style={{ ...panel, margin: '0 0 10px', color: '#A04432', fontSize: 11 }}>{settingsError} You can still use and save a new plan.</p>}
        {!projections && <p role="alert" style={{ ...panel, margin: '0 0 10px', color: '#A04432', fontSize: 11 }}>Enter a valid non-negative extra monthly amount to see estimates.</p>}

        {projections && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <Estimate label="Snowball estimate" result={projections.snowball} />
              <Estimate label="Avalanche estimate" result={projections.avalanche} />
            </div>
            <section style={{ ...panel, marginBottom: 10 }}>
              <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{method === 'snowball' ? 'Debt Snowball' : method === 'avalanche' ? 'Debt Avalanche' : 'Custom Payoff'} results</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8 }}>
                <div><div style={{ fontSize: 10, opacity: 0.75 }}>ESTIMATED DEBT-FREE</div><strong>{monthProjectionText(result)}</strong></div>
                <div><div style={{ fontSize: 10, opacity: 0.75 }}>ESTIMATED INTEREST REMAINING</div><strong>{money(result.interest)}</strong></div>
                <div><div style={{ fontSize: 10, opacity: 0.75 }}>MONTHLY DEBT BUDGET</div><strong>{money(result.monthlyBudget)}</strong></div>
                <div><div style={{ fontSize: 10, opacity: 0.75 }}>ESTIMATED INTEREST SAVINGS</div>
                  <strong>{savings == null ? 'Unavailable' : savings < 0 ? `${money(Math.abs(savings))} more` : money(savings)}</strong>
                </div>
              </div>
              {!result.paidOff && <p role="alert" style={{ margin: '9px 0 0', color: '#A04432', fontSize: 11 }}>This scenario cannot pay off the included debts within the 600-month projection. Minimum-only baseline: {projections.baseline.paidOff ? `${monthYear(projections.baseline.debtFreeDate)} debt-free` : 'also cannot be paid off'}.</p>}
              {savings == null && <p style={{ margin: '6px 0 0', fontSize: 10, opacity: 0.8 }}>Interest savings are unavailable because the minimum-payment baseline does not pay off all included debts.</p>}
            </section>
            <section style={{ ...panel, marginBottom: 10 }}>
              <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>Estimated balance over time</h3>
              <BalanceChart balances={result.balances} />
              <div style={{ marginTop: 10, fontSize: 10, fontWeight: 700 }}>PAYOFF TIMELINE</div>
              {!result.paidOrder.length
                ? <p style={{ margin: '5px 0 0', fontSize: 11 }}>No payoff dates are available for this scenario.</p>
                : <ol style={{ display: 'grid', gap: 4, margin: '5px 0 0', paddingLeft: 22 }}>
                  {result.paidOrder.map((item, index) => (
                    <li key={item.id} style={{ fontSize: 11 }}>
                      <strong>{item.name}</strong> — estimated {dateLabel(item.date)}
                      <span style={{ opacity: 0.75 }}> (payoff {index + 1} of {result.paidOrder.length})</span>
                    </li>
                  ))}
                </ol>}
              {lastBalance > 0 && <div style={{ marginTop: 6, fontSize: 10 }}>Projected remaining balance at 600 months: {money(lastBalance)}</div>}
            </section>
          </>
        )}

        <p style={{ margin: '0 0 10px', fontSize: 10, lineHeight: 1.4, opacity: 0.8 }}>
          Assumptions: current saved balances are used (not original purchase amounts); APR is applied monthly at APR ÷ 12 before that month’s payments; minimums are monthly; payments are capped at the amount owed and unused minimums roll into the priority debt. Due dates set estimated calendar dates, but within-month interest timing, variable APRs, fees, and changing minimums are not modeled. Fixed installment plans accrue no extra modeled interest to avoid counting embedded financing twice. Estimates recalculate from the latest debt data and never create transactions or change balances.
        </p>
        <footer style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="theme-primary-action" onClick={saveSettings} style={{ ...button, fontWeight: 700 }}>Save my plan</button>
          <button type="button" onClick={onClose} style={button}>Close</button>
          {saveMessage && <span role={saveMessage.includes('saved') ? 'status' : 'alert'} style={{ fontSize: 10, color: saveMessage.includes('saved') ? 'inherit' : '#A04432' }}>{saveMessage}</span>}
        </footer>
      </section>
    </div>
  )
}
