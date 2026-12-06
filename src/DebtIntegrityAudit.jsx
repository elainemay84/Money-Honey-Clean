import { auditDebtIntegrity } from './debtIntegrityAudit.js'
import { reviewLegacyScheduledDebtPayment } from './debtData.js'
import { useState } from 'react'
import PageHeader from './PageHeader'

export default function DebtIntegrityAudit({ debts, transactions, bills, today, onBack, onReviewDebt, onReviewTransaction }) {
  const [error, setError] = useState('')
  const results = auditDebtIntegrity(debts, transactions, bills, today)
  return (
    <main className="debt-audit" style={{ maxWidth: 460, margin: 'auto', paddingBottom: 'calc(120px + env(safe-area-inset-bottom))' }}>
      <PageHeader backLabel="Settings" onBack={onBack}>Debt Integrity Audit</PageHeader>
      <p style={{ fontSize: 13, lineHeight: 1.5 }}>
        Review saved debts, schedules and transactions. Nothing is changed automatically; balance adjustments require your confirmation.
        Differences can be legitimate, including early payments, interest and partial schedules. Verify them before making corrections.
      </p>
      {error && <p role="alert">{error}</p>}
      {!results.length && <p role="status">No discrepancies found in the available data. Recurring schedules and missing repayment totals cannot be fully compared.</p>}
      {results.map(({ debt, issues }) => (
        <section key={debt.id} className="debt-audit-card">
          <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{debt.name}{debt.archived ? ' (archived)' : ''}</h2>
          <p style={{ fontSize: 12 }}>Current balance: {debt.currentBalance.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</p>
          <ul style={{ paddingLeft: 20 }}>
            {issues.map((issue, index) => (
              <li key={`${issue.type}-${index}`} style={{ marginBottom: 12, fontSize: 13, lineHeight: 1.5 }}>
                <strong>{issue.type}</strong>
                <div>{issue.detail}</div>
                {issue.transactionIds.map(id => {
                  const transaction = transactions.find(item => item.id === id)
                  return transaction && <div key={id} className="debt-audit-actions">
                    <button type="button" onClick={() => onReviewTransaction(transaction)}>Review transaction #{id}</button>
                    {issue.type === 'Scheduled payment needs balance review' && <button type="button" onClick={() => {
                      const payment = debt.paymentHistory.find(item => item.transactionId === id && !item.reversedAt)
                      if (!payment || !window.confirm(`Mark transaction #${id} as scheduled? This restores ${payment.principal.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} to ${debt.name}'s outstanding balance. Its transaction and schedule will remain unchanged.`)) return
                      try {
                        reviewLegacyScheduledDebtPayment(id)
                        setError('')
                      } catch (failure) {
                        setError(failure.message)
                      }
                    }}>Mark scheduled</button>}
                  </div>
                })}
              </li>
            ))}
          </ul>
          <button className="theme-primary-action" type="button" onClick={() => onReviewDebt(debt.id)}>Review debt</button>
        </section>
      ))}
      <p style={{ fontSize: 12 }}>Use Debt to review balances and schedule rows, or Accounts/Bills to correct recorded payments. Safety checks may prevent editing conflicting links; do not make changes until you have verified the records.</p>
    </main>
  )
}
