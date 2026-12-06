import { auditDebtIntegrity } from './debtIntegrityAudit.js'
import PageHeader from './PageHeader'

export default function DebtIntegrityAudit({ debts, transactions, bills, today, onBack, onReviewDebt, onReviewTransaction }) {
  const results = auditDebtIntegrity(debts, transactions, bills, today)
  return (
    <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
      <PageHeader backLabel="Settings" onBack={onBack}>Debt Integrity Audit</PageHeader>
      <p style={{ fontSize: 13, lineHeight: 1.5 }}>
        Read-only review of saved debts, schedules and transactions. Nothing is changed by this audit.
        Differences can be legitimate, including early payments, interest and partial schedules. Verify them before making corrections.
      </p>
      {!results.length && <p role="status">No discrepancies found in the available data. Recurring schedules and missing repayment totals cannot be fully compared.</p>}
      {results.map(({ debt, issues }) => (
        <section key={debt.id} style={{ background: '#FFFFFF', border: '1px solid #E9D6B7', borderRadius: 14, padding: 14, marginBottom: 12 }}>
          <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{debt.name}{debt.archived ? ' (archived)' : ''}</h2>
          <p style={{ fontSize: 12 }}>Current balance: {debt.currentBalance.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</p>
          <ul style={{ paddingLeft: 20 }}>
            {issues.map((issue, index) => (
              <li key={`${issue.type}-${index}`} style={{ marginBottom: 12, fontSize: 13, lineHeight: 1.5 }}>
                <strong>{issue.type}</strong>
                <div>{issue.detail}</div>
                {issue.transactionIds.map(id => {
                  const transaction = transactions.find(item => item.id === id)
                  return transaction && <button key={id} type="button" onClick={() => onReviewTransaction(transaction)} style={{ margin: '5px 5px 0 0' }}>Review transaction #{id}</button>
                })}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => onReviewDebt(debt.id)}>Review debt</button>
        </section>
      ))}
      <p style={{ fontSize: 12 }}>Use Debt to review balances and schedule rows, or Accounts/Bills to correct recorded payments. Safety checks may prevent editing conflicting links; do not make changes until you have verified the records.</p>
    </main>
  )
}
