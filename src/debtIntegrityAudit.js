import { getDebtScheduledPayments, getPaidInstallmentNumbers } from './debtSchedule.js'

const cents = amount => Math.round(amount * 100)
const money = amount => (amount / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

export function auditDebtIntegrity(debts, transactions, bills, today) {
  const results = new Map()
  const add = (debt, type, detail, transactionIds = []) => {
    if (!results.has(debt.id)) results.set(debt.id, { debt, issues: [] })
    const sameTransactions = issue => transactionIds.length > 0 && issue.transactionIds.length === transactionIds.length
      && transactionIds.every(id => issue.transactionIds.includes(id))
    if (results.get(debt.id).issues.some(issue => sameTransactions(issue) && (
      issue.type === type
      || (issue.type.startsWith('Possible duplicate installment') && type.startsWith('Possible duplicate installment'))
      || (['Future installment marked paid', 'Future payment recorded'].includes(issue.type)
        && ['Future installment marked paid', 'Future payment recorded'].includes(type))
    ))) return
    results.get(debt.id).issues.push({ type, detail, transactionIds })
  }
  const transactionsById = new Map(transactions.map(transaction => [transaction.id, transaction]))
  const billsById = new Map(bills.map(bill => [bill.id, bill]))

  for (const debt of debts) {
    const schedule = debt.paymentSchedule
    const referencedBill = billsById.get(debt.billId)
    if (referencedBill?.debtId != null && referencedBill.debtId !== debt.id) {
      const owner = debts.find(item => item.id === referencedBill.debtId)
      add(debt, 'Bill linked to a different debt', `This debt references bill #${referencedBill.id}, which belongs to ${owner?.name ?? `debt #${referencedBill.debtId}`}. Review the links before making changes.`)
    }
    const activeHistory = (debt.paymentHistory ?? []).filter(payment => !payment.reversedAt)
    const history = activeHistory.filter(payment => payment.status !== 'scheduled')
    const validCount = Number.isInteger(schedule?.totalInstallments) && schedule.totalInstallments >= 1
      && Number.isInteger(schedule.completedInstallments) && schedule.completedInstallments >= 0
      && schedule.completedInstallments <= schedule.totalInstallments
    const paidNumbers = validCount ? getPaidInstallmentNumbers(debt) : new Set()
    const paidDates = new Set(history.map(payment => payment.scheduledDueDate).filter(Boolean))
    const rows = schedule?.kind === 'payment-plan' ? schedule.installments : null
    const finite = schedule?.totalInstallments != null

    if (finite && !validCount) {
      add(debt, 'Installment counts differ', `Saved completed ${schedule.completedInstallments}; total ${schedule.totalInstallments}. Review installment counts.`)
    } else if (finite) {
      const scheduled = rows ?? getDebtScheduledPayments(debt)
      const unpaid = scheduled.filter(row => !row.paid && !paidNumbers.has(row.installmentNumber) && !paidDates.has(row.scheduledDate))
      const bill = bills.find(item => item.id === debt.billId && (item.debtId == null || item.debtId === debt.id))
        ?? bills.find(item => item.debtId === debt.id)
      const remaining = unpaid.reduce((sum, row) => {
        const override = bill?.occurrenceOverrides?.find(item => item.scheduledDate === row.scheduledDate)
        const amount = override?.amount != null && (override.planAmount == null || override.planAmount === row.amount)
          ? override.amount : row.amount
        return sum + cents(amount)
      }, 0)
      const overrideDifference = remaining - unpaid.reduce((sum, row) => sum + cents(row.amount), 0)
      if (remaining !== cents(debt.currentBalance)) {
        add(debt, 'Balance comparison needs review', `Outstanding balance ${money(cents(debt.currentBalance))}; remaining scheduled payments ${money(remaining)}. Scheduled amounts may include interest and fees, and extra payments or missing history may affect the comparison, so this alone does not confirm an error.`)
      }

      const stated = debt.statementDetails?.totalRepayment
      let total = null
      if (rows) total = rows.reduce((sum, row) => sum + cents(row.amount), 0) + overrideDifference
      else if (schedule.completedInstallments === 0) total = cents(schedule.remainingTotal) + overrideDifference
      else if (Number.isFinite(debt.statementDetails?.amountAlreadyPaid)) {
        total = cents(schedule.remainingTotal) + overrideDifference + cents(debt.statementDetails.amountAlreadyPaid)
      }
      if (Number.isFinite(stated) && total != null && total !== cents(stated)) {
        const difference = total - cents(stated)
        add(debt, 'Schedule total differs', `Scheduled total ${money(total)}; stated total repayment ${money(cents(stated))}. Schedule ${difference > 0 ? 'exceeds' : 'falls short by'} ${money(Math.abs(difference))}. Review whether the schedule covers the full repayment.`)
      }
      if (rows) {
        const paidRows = rows.filter(row => row.paid).length
        if (schedule.totalInstallments !== rows.length || schedule.completedInstallments !== paidRows
          || new Set(rows.map(row => row.installmentNumber)).size !== rows.length) {
          add(debt, 'Installment counts differ', `Saved total ${schedule.totalInstallments}, rows ${rows.length}; saved completed ${schedule.completedInstallments}, statement-paid rows ${paidRows}. Review installment numbers and counts.`)
        }
        for (const row of rows.filter(item => (item.paid || paidNumbers.has(item.installmentNumber)) && item.dueDate > today)) {
          const recorded = history.find(payment => payment.installmentNumber === row.installmentNumber || payment.scheduledDueDate === row.scheduledDate)
          const transaction = transactionsById.get(recorded?.transactionId)
          if (!transaction || transaction.cleared || transaction.date <= today) {
            add(debt, 'Future installment marked paid', `Installment ${row.installmentNumber}, due ${row.dueDate}, ${money(cents(row.amount))}, is marked paid${recorded ? `; recorded payment date ${recorded.date}` : ' on the statement'}. Confirm whether it was paid early.`, recorded?.transactionId != null ? [recorded.transactionId] : [])
          }
        }
      } else if (history.some(payment => Number.isInteger(payment.installmentNumber) && (payment.installmentNumber < 1 || payment.installmentNumber > schedule.totalInstallments))) {
        add(debt, 'Installment counts differ', `Saved completed ${schedule.completedInstallments}; total ${schedule.totalInstallments}. Review recorded installment numbers.`)
      }
      if (!rows) {
        for (const row of scheduled.filter(item => paidNumbers.has(item.installmentNumber) && item.dueDate > today)) {
          const recorded = history.find(payment => payment.installmentNumber === row.installmentNumber || payment.scheduledDueDate === row.scheduledDate)
          const transaction = transactionsById.get(recorded?.transactionId)
          if (!transaction || transaction.cleared || transaction.date <= today) {
            add(debt, 'Future installment marked paid', `Installment ${row.installmentNumber}, due ${row.dueDate}, ${money(cents(row.amount))}, has a recorded payment${recorded ? ` dated ${recorded.date}` : ''}. Confirm whether it was paid early.`, recorded?.transactionId != null ? [recorded.transactionId] : [])
          }
        }
      }
    }

    const byInstallment = new Map()
    for (const payment of activeHistory) {
      const transaction = transactionsById.get(payment.transactionId)
      if ([payment.total, payment.principal, payment.interest, payment.fees].every(Number.isFinite)
        && cents(payment.principal) + cents(payment.interest) + cents(payment.fees) > cents(payment.total)) {
        add(debt, 'Payment allocation exceeds amount', `Payment ${payment.id}: principal ${money(cents(payment.principal))}, interest ${money(cents(payment.interest))}, and fees ${money(cents(payment.fees))} exceed the payment amount ${money(cents(payment.total))}.`, transaction ? [transaction.id] : [])
      }
      if (transaction && transaction.linkedDebtId != null && transaction.linkedDebtId !== debt.id) {
        const other = debts.find(item => item.id === transaction.linkedDebtId)
        add(debt, 'Payment linked to a different debt', `Payment ${payment.id}, transaction ${transaction.id} (${transaction.date}, ${money(cents(Math.abs(transaction.amount)))}), is in this debt's history but links to ${other?.name ?? `debt #${transaction.linkedDebtId}`}.`, [transaction.id])
      }
      const occurrence = /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(payment.billOccurrenceId ?? '')
      const linkedBill = occurrence ? billsById.get(Number(occurrence[1])) : null
      if (linkedBill?.debtId != null && linkedBill.debtId !== debt.id) {
        const other = debts.find(item => item.id === linkedBill.debtId)
        add(debt, 'Payment linked to a different debt', `Payment ${payment.id} in this debt's history refers to ${payment.billOccurrenceId}, a bill for ${other?.name ?? `debt #${linkedBill.debtId}`}.`, transaction ? [transaction.id] : [])
      }
      if (payment.status !== 'scheduled' && transaction && !transaction.cleared && transaction.date > today) {
        add(debt, 'Scheduled payment needs balance review', `Transaction ${transaction.id} is uncleared and dated ${transaction.date}, but its recorded principal ${money(cents(payment.principal))} was already applied. Confirm whether to restore that principal and mark the payment scheduled.`, [transaction.id])
      } else if (payment.status !== 'scheduled' && payment.date > today) {
        add(debt, 'Future payment recorded', `Payment ${payment.id} is recorded as paid on ${payment.date} for ${money(cents(payment.total))}. Verify the payment date and status.`, transaction ? [transaction.id] : [])
      }
      if (payment.extraPayment) continue
      const row = rows?.find(item => item.scheduledDate === payment.scheduledDueDate)
      const number = payment.installmentNumber ?? row?.installmentNumber
      const key = number != null ? `installment ${number}`
        : payment.billOccurrenceId ?? payment.scheduledDueDate
      if (!key) continue
      const group = byInstallment.get(key) ?? []
      group.push(payment)
      byInstallment.set(key, group)
    }
    for (const [key, payments] of byInstallment) {
      if (payments.length > 1) add(debt, 'Possible duplicate installment payments', `${key}: ${payments.length} active payment records (${payments.map(payment => `${payment.id}, ${payment.date}, ${money(cents(payment.total))}`).join('; ')}). Review before correcting.`, payments.map(payment => payment.transactionId).filter(id => id != null))
    }
  }

  const occurrences = new Map()
  for (const transaction of transactions) {
    const occurrence = transaction.linkedBillOccurrenceId
      ?? (transaction.linkedOccurrenceType === 'bill' ? transaction.linkedOccurrenceId : null)
    const match = /^bill:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(occurrence ?? '')
    const bill = match ? billsById.get(Number(match[1])) : null
    const debt = debts.find(item => item.id === (bill?.debtId ?? transaction.linkedDebtId))
    if (!debt) continue
    if (bill?.debtId != null && transaction.linkedDebtId != null && bill.debtId !== transaction.linkedDebtId) {
      const other = debts.find(item => item.id === transaction.linkedDebtId)
      add(debt, 'Payment linked to a different debt', `Transaction ${transaction.id} (${transaction.date}, ${money(cents(Math.abs(transaction.amount)))}) is linked to this debt's bill ${occurrence}, but its debt link is ${other?.name ?? `debt #${transaction.linkedDebtId}`}.`, [transaction.id])
    }
    if (occurrence && bill?.debtId != null) {
      const group = occurrences.get(occurrence) ?? { debt, transactions: [] }
      group.transactions.push(transaction)
      occurrences.set(occurrence, group)
    }
  }
  for (const [occurrence, group] of occurrences) {
    if (group.transactions.length > 1) add(group.debt, 'Possible duplicate installment transactions', `${occurrence}: ${group.transactions.length} transactions (${group.transactions.map(item => `#${item.id}, ${item.date}, ${money(cents(Math.abs(item.amount)))}`).join('; ')}). Review before correcting.`, group.transactions.map(item => item.id))
  }
  return [...results.values()]
}
