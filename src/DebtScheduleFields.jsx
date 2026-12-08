import { createRecurringSchedule, PAYMENT_FREQUENCY_OPTIONS } from './debtSchedule.js'

const money = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const displayDate = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
})
const DAYS = Array.from({ length: 31 }, (_, index) => index + 1)

export default function DebtScheduleFields({ value, onChange, nextDate, nextPayment, error, remainingInstallments, fieldStyle, labelStyle }) {
  const frequency = value?.frequency ?? 'monthly'
  const finite = value?.totalInstallments != null && value.totalInstallments !== ''
  const payInFour = value?.kind === 'pay-in-4'
  const preserved = payInFour || !PAYMENT_FREQUENCY_OPTIONS.some(([key]) => key === frequency)
  const countOnly = finite && value.remainingTotal == null && value.installmentAmount == null
  const canSetRemainingCount = Boolean(value && !payInFour && value.kind !== 'payment-plan' && (!finite || countOnly))
  const remainingCountValue = remainingInstallments == null ? '' : String(remainingInstallments)
  const completedBaseline = finite ? Number(value.completedInstallments) || 0 : 0
  const alreadyCleared = finite && remainingInstallments != null
    ? Math.max(0, Number(value.totalInstallments) - completedBaseline - remainingInstallments)
    : 0
  const remainingCountMax = Math.max(1, 600 - completedBaseline - alreadyCleared)
  const noteStyle = { margin: 0, fontSize: 11, color: '#79502A' }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <label style={labelStyle}>Payment Frequency
        <select aria-label="Payment Frequency" value={preserved ? (payInFour ? 'pay-in-4' : '') : frequency} style={fieldStyle}
          onChange={event => {
            const replacement = createRecurringSchedule(event.target.value, nextDate ?? '')
            onChange({
              ...replacement,
              ...(finite ? {
                totalInstallments: value.totalInstallments,
                completedInstallments: value.completedInstallments,
                remainingTotal: value.remainingTotal,
                installmentAmount: value.installmentAmount
              } : {}),
              ...(value.dateAdjustments?.length ? { dateAdjustments: value.dateAdjustments } : {})
            })
          }}>
          {preserved && (payInFour
            ? <option value="pay-in-4" disabled>Pay in 4 (saved plan)</option>
            : <option value="" disabled hidden>Saved schedule (preserved)</option>)}
          {PAYMENT_FREQUENCY_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {value && !payInFour && value.kind !== 'payment-plan' && <label style={labelStyle}>Remaining Installments
        <input aria-label="Remaining Installments" type="number" min="1" max={remainingCountMax} step="1"
          inputMode="numeric" value={remainingCountValue} disabled={!canSetRemainingCount} style={fieldStyle}
          onChange={event => {
            if (event.target.value === '') {
              if (completedBaseline === 0) {
                onChange({ ...value, totalInstallments: '', completedInstallments: 0, remainingTotal: '', installmentAmount: '' })
              }
              return
            }
            const count = Number(event.target.value)
            if (!Number.isInteger(count) || count < 1 || count > remainingCountMax) return
            onChange({
              ...value,
              totalInstallments: completedBaseline + alreadyCleared + count,
              completedInstallments: completedBaseline,
              remainingTotal: null,
              installmentAmount: null
            })
          }} />
        <span style={noteStyle}>{canSetRemainingCount
          ? 'Enter the actual number still owed. The count is never inferred from your balance; only cleared linked payments reduce it.'
          : 'This schedule already has saved installment amounts; its saved count is preserved.'}</span>
      </label>}
      {preserved && !payInFour && <p style={noteStyle}>Your existing schedule is kept unless you choose a replacement.</p>}
      {!preserved && frequency === 'twice-monthly' && (
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <legend style={{ ...noteStyle, padding: 0, marginBottom: 4 }}>Payment days · short months use their last day</legend>
          {[0, 1].map(index => (
            <select key={index} aria-label={index ? 'Second payment day' : 'First payment day'} style={fieldStyle}
              value={value.daysOfMonth?.[index] ?? ''}
              onChange={event => {
                const daysOfMonth = [...(value.daysOfMonth ?? [])]
                daysOfMonth[index] = Number(event.target.value)
                onChange({ ...value, daysOfMonth })
              }}>
              {DAYS.map(day => <option key={day} value={day}>{day === 31 ? '31 / last day' : day}</option>)}
            </select>
          ))}
        </fieldset>
      )}
      {payInFour && <p style={noteStyle}>
        {nextPayment?.nextDueDate && nextPayment.nextPaymentAmount != null
          ? `Next scheduled payment: ${money(nextPayment.nextPaymentAmount)} · ${displayDate(nextPayment.nextDueDate)}`
          : error || (nextPayment ? 'No upcoming installments.' : 'Enter the current balance and next payment due date.')}
      </p>}
      {!payInFour && !preserved && error && <p style={noteStyle}>{error}</p>}
    </div>
  )
}
