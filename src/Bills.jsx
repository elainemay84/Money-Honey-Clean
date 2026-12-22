import { useEffect, useRef, useState } from 'react'
import FinancialInput from './FinancialInput'
import { parseFinancialAmount } from './financialAmounts.js'
import { isFinancialDraft, withFinancialTransaction } from './financialTransaction.js'
import ResponsiveText from './ResponsiveText'
import StatementAutofill from './StatementAutofill'
import {
  BILL_STORAGE_KEY,
  createIncomeId,
  createBillId,
  createDemoBills,
  deleteBillOccurrence,
  endBillSchedule,
  formatLocalDate,
  groupBillOccurrencesByUrgency,
  getBillOccurrencesInRange,
  getIncomeOccurrences,
  getIncomeOccurrencesInRange,
  getScheduleViewData,
  getBillOccurrences,
  loadBillData,
  saveBillData,
  updateIncomeStatus,
  updateBillOccurrenceSkip,
  updateScheduleOccurrence
} from './billData.js'
import {
  createOccurrenceTransaction,
  getDefaultPaymentAccountId,
  linkExistingOccurrenceTransaction,
  loadSavedAccountData,
  removeOccurrenceTransaction,
  updateOccurrenceTransaction,
  updateOccurrenceTransactions
} from './accountStorage.js'
import {
  DEBT_PAYMENT_CALCULATION_METHODS,
  getDebtPaymentCalculationMethod,
  loadDebts,
  recordDebtPaymentFromTransaction,
  reconcileDebtPaymentForTransaction,
  removeDebtPaymentForTransaction,
  saveDebts
} from './debtData.js'
import { getCategories, loadCategoryConfig } from './categoryData.js'
import { isScheduleDate } from './debtSchedule.js'

const frequencies = ['one-time', 'weekly', 'biweekly', 'twice-monthly', 'monthly', 'quarterly', 'semiannual', 'yearly']
const FREQUENCY_LABELS = { 'one-time': 'One-time', semiannual: 'Every 6 Months' }
const money = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })

function readCategoryConfig(storage = localStorage) {
  try {
    return loadCategoryConfig(storage)
  } catch {
    return { customCategories: [], builtInNames: {}, disabledBuiltIns: [] }
  }
}

function withCategory(record, category) {
  const next = { ...record, category }
  if (!category) delete next.category
  return next
}

function monthStart(date) {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), 1))
}

function addMonths(date, amount) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1))
}

function monthLabel(date) {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function firstDateOfMonth(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`
}

function lastDateOfMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
    .toISOString()
    .slice(0, 10)
}

function getEarliestScheduleDate(schedules) {
  const dates = schedules
    .filter(schedule => schedule.scheduleDisposition === 'ended' || (!schedule.archived && schedule.active !== false))
    .flatMap(schedule => [
      schedule.dueDate,
      ...(schedule.occurrenceOverrides ?? []).flatMap(override => [
        override.scheduledDate,
        override.dueDate
      ]),
      ...(schedule.paymentHistory ?? []).map(entry => entry.dueDate)
    ])
    .filter(date => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return false
      const parsed = new Date(`${date}T00:00:00Z`)
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    })

  return dates.sort()[0] ?? null
}

function formatDueDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

function isOccurrenceCompleted(flow, occurrence) {
  return flow === 'out'
    ? occurrence.paid === true || occurrence.scheduled === true || occurrence.skipped === true
    : occurrence.status === 'received'
}

const card = {
  background: '#FFFFFF',
  padding: 16,
  borderRadius: 16,
  marginBottom: 12,
  boxShadow: '0 3px 14px #76552212'
}

const field = {
  boxSizing: 'border-box',
  width: '100%',
  minWidth: 0,
  padding: 10,
  borderRadius: 10,
  border: '1px solid #E9D6B7',
  background: '#FFFFFF'
}

const smallAction = {
  border: '1px solid #E9D6B7',
  borderRadius: 9,
  padding: '6px 7px',
  background: '#FFF8ED',
  color: '#79502A',
  fontSize: 10,
  cursor: 'pointer'
}

export default function Bills({ statementExtractor, indexedSession = null } = {}) {
  const readStorage = indexedSession?.storage ?? localStorage
  const [today, setToday] = useState(() => formatLocalDate(new Date()))
  const [initialData] = useState(() => indexedSession && readStorage.getItem(BILL_STORAGE_KEY) === null
    ? { bills: [], incomes: [] }
    : loadBillData(createDemoBills(), readStorage))
  const [bills, setBills] = useState(initialData.bills)
  const [incomes, setIncomes] = useState(initialData.incomes)
  const [accountData, setAccountData] = useState(() => loadSavedAccountData(readStorage))
  const [debts, setDebts] = useState(() => loadDebts(readStorage))
  const accountOptions = accountData?.accounts.filter(account => !account.archived) ?? []
  const accountTransactions = accountData?.transactions ?? []
  const [flow, setFlow] = useState('out')
  const currentMonth = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
  const [selectedMonth, setSelectedMonth] = useState(() => monthStart(new Date()))
  const [view, setView] = useState('list')
  const [showCompleted, setShowCompleted] = useState(false)
  const [selectedDay, setSelectedDay] = useState(today)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingBillId, setEditingBillId] = useState(null)
  const [editingScope, setEditingScope] = useState('schedule')
  const [editingOccurrenceDate, setEditingOccurrenceDate] = useState(null)
  const [editingLinkedTransactionId, setEditingLinkedTransactionId] = useState(null)
  const [editingOccurrence, setEditingOccurrence] = useState(null)
  const [selectedOccurrence, setSelectedOccurrence] = useState(null)
  const [actualDate, setActualDate] = useState(today)
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [linkedDebtId, setLinkedDebtId] = useState('')
  const [occurrenceError, setOccurrenceError] = useState('')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [categoryConfig, setCategoryConfig] = useState(() => readCategoryConfig(readStorage))
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState(today)
  const [frequency, setFrequency] = useState('one-time')
  const [autopay, setAutopay] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [notes, setNotes] = useState('')
  const [daysOfMonth, setDaysOfMonth] = useState(['1', '15'])
  const [formError, setFormError] = useState('')
  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false)
  const [linkingOccurrence, setLinkingOccurrence] = useState(null)
  const [selectedTransactionId, setSelectedTransactionId] = useState('')
  const [linkError, setLinkError] = useState('')
  const [transactionOptions, setTransactionOptions] = useState([])

  const billOccurrences = getBillOccurrences(bills, selectedMonth, accountTransactions)
  const incomeOccurrences = getIncomeOccurrences(incomes, selectedMonth, accountTransactions)
  const listSchedules = flow === 'out' ? bills : incomes
  const earliestScheduleDate = getEarliestScheduleDate(listSchedules)
  const earliestScheduleMonth = earliestScheduleDate
    ? new Date(`${earliestScheduleDate.slice(0, 7)}-01T00:00:00Z`)
    : currentMonth
  const listStartMonth = earliestScheduleMonth < currentMonth ? earliestScheduleMonth : currentMonth
  const listStartDate = firstDateOfMonth(listStartMonth)
  const listEndMonth = addMonths(currentMonth, 11)
  const listEndDate = lastDateOfMonth(listEndMonth)
  const listBillOccurrences = getBillOccurrencesInRange(
    bills,
    listStartDate,
    listEndDate,
    accountTransactions
  )
  const listIncomeOccurrences = getIncomeOccurrencesInRange(
    incomes,
    listStartDate,
    listEndDate,
    accountTransactions
  )
  const listOccurrences = flow === 'out' ? listBillOccurrences : listIncomeOccurrences
  const listMonthCount = (
    (listEndMonth.getUTCFullYear() - listStartMonth.getUTCFullYear()) * 12
    + listEndMonth.getUTCMonth() - listStartMonth.getUTCMonth() + 1
  )
  const listMonths = Array.from({ length: listMonthCount }, (_, index) => addMonths(listStartMonth, index))
    .map(month => {
      const monthKey = firstDateOfMonth(month).slice(0, 7)
      const occurrences = listOccurrences.filter(item => item.dueDate.startsWith(monthKey))
      const total = occurrences.reduce(
        (sum, item) => sum + Math.round(item.amount * 100),
        0
      ) / 100
      const visibleOccurrences = showCompleted
        ? occurrences
        : occurrences.filter(item => !isOccurrenceCompleted(flow, item))
      return { month, monthKey, occurrences, visibleOccurrences, total }
    })
    .filter(group => group.occurrences.length > 0)
    .filter(group =>
      showCompleted
      || group.month >= currentMonth
      || group.visibleOccurrences.length > 0
    )
  const initialScrollMonthKey = listMonths.find(group => group.month >= currentMonth)?.monthKey
    ?? listMonths.at(-1)?.monthKey
  const listGroups = flow === 'out'
    ? groupBillOccurrencesByUrgency(listBillOccurrences, { today, showCompleted })
    : listMonths.map(group => ({ ...group, key: group.monthKey, label: monthLabel(group.month) }))
  const scheduleView = getScheduleViewData(flow, billOccurrences, incomeOccurrences, selectedDay, view)
  const { occurrences: calendarOccurrences, selectedDayOccurrences, calendarDates } = scheduleView
  const inactiveSchedules = (flow === 'in' ? incomes : bills)
    .filter(schedule => !schedule.scheduleDisposition && (schedule.archived || schedule.active === false))
  const calendarTotal = calendarOccurrences.reduce(
    (total, occurrence) => total + Math.round(occurrence.amount * 100),
    0
  ) / 100
  const editingSchedule = (flow === 'out' ? bills : incomes)
    .find(schedule => schedule.id === editingBillId)
  const categoryOptions = getCategories(
    categoryConfig.customCategories,
    flow === 'out' ? 'expense' : 'income',
    categoryConfig.builtInNames,
    categoryConfig.disabledBuiltIns
  )
  const selectedOccurrenceDebt = selectedOccurrence?.debtId == null
    ? null
    : debts.find(debt => debt.id === selectedOccurrence.debtId) ?? null
  const monthDays = new Date(Date.UTC(
    selectedMonth.getUTCFullYear(),
    selectedMonth.getUTCMonth() + 1,
    0
  )).getUTCDate()
  const firstWeekday = selectedMonth.getUTCDay()
  const currentMonthRef = useRef(null)
  const saving = useRef(false)
  const editedTransactionSnapshot = useRef(null)
  const occurrenceScheduleSnapshot = useRef(null)
  const [editedScheduleSnapshot, setEditedScheduleSnapshot] = useState(null)

  async function runFinancialOperation(operation) {
    if (saving.current) throw new Error('A financial update is already in progress.')
    saving.current = true
    try {
      return indexedSession
        ? await indexedSession.transaction(operation)
        : withFinancialTransaction(localStorage, operation)
    } finally {
      saving.current = false
    }
  }

  function readSchedules(storage) {
    return storage.getItem(BILL_STORAGE_KEY) === null
      ? { bills: [], incomes: [] }
      : loadBillData([], storage)
  }

  useEffect(() => {
    currentMonthRef.current?.scrollIntoView?.({ block: 'start' })
  }, [])

  useEffect(() => {
    let timer
    const refreshToday = () => {
      const now = new Date()
      setToday(formatLocalDate(now))
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      window.clearTimeout(timer)
      timer = window.setTimeout(refreshToday, midnight.getTime() - now.getTime() + 100)
    }
    refreshToday()
    window.addEventListener('focus', refreshToday)
    document.addEventListener('visibilitychange', refreshToday)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refreshToday)
      document.removeEventListener('visibilitychange', refreshToday)
    }
  }, [])

  useEffect(() => {
    const refreshAccountData = () => setAccountData(loadSavedAccountData(readStorage))
    window.addEventListener('money-honey-accounts-updated', refreshAccountData)
    window.addEventListener('storage', refreshAccountData)
    return () => {
      window.removeEventListener('money-honey-accounts-updated', refreshAccountData)
      window.removeEventListener('storage', refreshAccountData)
    }
  }, [readStorage])

  useEffect(() => {
    const refreshBillData = () => {
      const saved = readSchedules(readStorage)
      setBills(saved.bills)
      setIncomes(saved.incomes)
      setDebts(loadDebts(readStorage))
    }
    window.addEventListener('money-honey-bills-updated', refreshBillData)
    window.addEventListener('storage', refreshBillData)
    return () => {
      window.removeEventListener('money-honey-bills-updated', refreshBillData)
      window.removeEventListener('storage', refreshBillData)
    }
  }, [readStorage])

  useEffect(() => {
    const refreshDebts = () => setDebts(loadDebts(readStorage))
    window.addEventListener('money-honey-debts-updated', refreshDebts)
    window.addEventListener('storage', refreshDebts)
    return () => {
      window.removeEventListener('money-honey-debts-updated', refreshDebts)
      window.removeEventListener('storage', refreshDebts)
    }
  }, [readStorage])

  useEffect(() => {
    if (!indexedSession) return undefined
    const refreshCategories = () => setCategoryConfig(readCategoryConfig(readStorage))
    window.addEventListener('money-honey-categories-updated', refreshCategories)
    return () => window.removeEventListener('money-honey-categories-updated', refreshCategories)
  }, [indexedSession, readStorage])

  function updateBills(nextBills, storage = localStorage) {
    saveBillData({ bills: nextBills }, storage)
    if (!isFinancialDraft(storage)) {
      setBills(nextBills)
      window.dispatchEvent(new Event('money-honey-bills-updated'))
    }
  }

  function updateIncomes(nextIncomes, storage = localStorage) {
    saveBillData({ incomes: nextIncomes }, storage)
    if (!isFinancialDraft(storage)) {
      setIncomes(nextIncomes)
      window.dispatchEvent(new Event('money-honey-bills-updated'))
    }
  }

  function persistDebtBillLink(billId, debtId, storage = localStorage) {
    const savedDebts = loadDebts(storage)
    if (debtId != null && !savedDebts.some(debt => debt.id === debtId && !debt.archived)) {
      throw new Error('The selected debt is unavailable or archived.')
    }
    const savedBill = loadBillData([], storage).bills.find(bill => bill.id === billId)
    if (indexedSession && savedBill && (savedBill.debtId ?? null) !== debtId) {
      const transactions = loadSavedAccountData(storage)?.transactions ?? []
      const hasLinkedPayments = transactions.some(transaction =>
        transaction.linkedOccurrenceId?.startsWith(`bill:${billId}:`)
        || transaction.linkedBillOccurrenceId?.startsWith(`bill:${billId}:`))
        || savedDebts.some(debt => debt.paymentHistory.some(payment =>
          payment.billOccurrenceId?.startsWith(`bill:${billId}:`)))
        || savedBill.paymentHistory?.some(entry => entry.transactionId != null)
      if (hasLinkedPayments) throw new Error('This bill has linked payments. Its debt link cannot be changed here.')
    }
    if (savedDebts.some(debt => debt.billId === billId && debt.id !== savedBill?.debtId)) {
      throw new Error('This bill is referenced by a different debt. Review the links before saving.')
    }
    const linkedElsewhere = savedDebts.find(debt =>
      debt.id === debtId && debt.billId != null && debt.billId !== billId
    )
    if (linkedElsewhere) {
      throw new Error('This debt is already linked to another bill schedule.')
    }
    const nextDebts = savedDebts.map(debt => {
      if (debt.id === debtId) return { ...debt, billId }
      if (debt.billId === billId) return { ...debt, billId: null }
      return debt
    })
    if (!indexedSession || JSON.stringify(savedDebts) !== JSON.stringify(nextDebts)) saveDebts(nextDebts, storage)
    if (!isFinancialDraft(storage)) setDebts(nextDebts)
  }

  function preserveRecordedBillOccurrences(bill, storage, changes) {
    const dates = new Set((bill.paymentHistory ?? [])
      .filter(entry => entry.transactionId != null && entry.dueDate)
      .map(entry => entry.dueDate))
    for (const transaction of loadSavedAccountData(storage)?.transactions ?? []) {
      const link = transaction.linkedBillOccurrenceId ?? transaction.linkedOccurrenceId
      const prefix = `bill:${bill.id}:`
      if (typeof link === 'string' && link.startsWith(prefix)) dates.add(link.slice(prefix.length))
    }
    let updated = bill
    for (const date of dates) {
      if (!isScheduleDate(date)) throw new Error('A linked bill occurrence has an invalid date. Review it before editing this schedule.')
      const previous = bill.occurrenceOverrides?.find(item => item.scheduledDate === date) ?? {}
      const preserved = {}
      for (const key of ['name', 'amount', 'accountId', 'category']) {
        if (bill[key] !== changes[key]) {
          preserved[key] = Object.hasOwn(previous, key) ? previous[key] : bill[key] ?? (key === 'category' ? '' : null)
        }
      }
      if (Object.keys(preserved).length) updated = updateScheduleOccurrence(updated, date, preserved)
    }
    return updated
  }

  function openNewBill() {
    editedTransactionSnapshot.current = null
    setEditingBillId(null)
    setEditingScope('schedule')
    setEditingOccurrenceDate(null)
    setEditingLinkedTransactionId(null)
    setEditingOccurrence(null)
    setName('')
    setCategory('')
    setCategoryConfig(readCategoryConfig(readStorage))
    setAmount('')
    setDueDate(today)
    setFrequency(flow === 'in' ? 'monthly' : 'one-time')
    setAutopay(false)
    setAccountId('')
    setNotes('')
    setDaysOfMonth(['1', '15'])
    setLinkedDebtId('')
    setFormError('')
    setIsFormOpen(true)
  }

  function openEditBill(bill) {
    editedTransactionSnapshot.current = null
    const savedBill = flow === 'out'
      ? bills.find(item => item.id === bill.id) ?? bill
      : incomes.find(item => item.id === bill.id) ?? bill
    setEditedScheduleSnapshot(JSON.stringify(savedBill))
    setEditingBillId(savedBill.id)
    setEditingScope('schedule')
    setEditingOccurrenceDate(null)
    setEditingLinkedTransactionId(null)
    setEditingOccurrence(null)
    setName(savedBill.name)
    setCategory(savedBill.category ?? '')
    setCategoryConfig(readCategoryConfig(readStorage))
    setAmount(String(savedBill.amount))
    setDueDate(savedBill.dueDate)
    setFrequency(savedBill.frequency)
    setAutopay(savedBill.autopay)
    setAccountId(savedBill.accountId == null ? '' : String(savedBill.accountId))
    setNotes(savedBill.notes ?? '')
    setDaysOfMonth((savedBill.daysOfMonth ?? [1, 15]).map(String))
    setLinkedDebtId(savedBill.debtId == null ? '' : String(savedBill.debtId))
    setFormError('')
    setIsFormOpen(true)
  }

  function openEditOccurrence(occurrence) {
    editedTransactionSnapshot.current = occurrence.transactionId == null ? null
      : JSON.stringify(accountTransactions.find(transaction => transaction.id === occurrence.transactionId) ?? null)
    const savedSchedule = flow === 'out'
      ? bills.find(item => item.id === occurrence.id) ?? occurrence
      : incomes.find(item => item.id === occurrence.id) ?? occurrence
    setEditedScheduleSnapshot(JSON.stringify(savedSchedule))
    setEditingBillId(savedSchedule.id)
    setEditingScope('occurrence')
    setEditingOccurrence(occurrence)
    setEditingOccurrenceDate(occurrence.scheduledDate ?? occurrence.dueDate)
    setEditingLinkedTransactionId(occurrence.transactionId ?? null)
    setName(occurrence.name)
    setCategory(occurrence.category ?? '')
    setCategoryConfig(readCategoryConfig(readStorage))
    setAmount(String(occurrence.amount))
    setDueDate(occurrence.dueDate)
    setFrequency(savedSchedule.frequency)
    setAutopay(Boolean(occurrence.autopay))
    setAccountId(occurrence.accountId == null ? '' : String(occurrence.accountId))
    setNotes(occurrence.notes ?? '')
    setDaysOfMonth((savedSchedule.daysOfMonth ?? [1, 15]).map(String))
    setFormError('')
    setIsFormOpen(true)
  }

  function selectEditingScope(scope) {
    if (scope === 'schedule' && editingSchedule) {
      setEditingScope('schedule')
      setEditingOccurrenceDate(null)
      setEditingLinkedTransactionId(null)
      setName(editingSchedule.name)
      setCategory(editingSchedule.category ?? '')
      setAmount(String(editingSchedule.amount))
      setDueDate(editingSchedule.dueDate)
      setFrequency(editingSchedule.frequency)
      setAutopay(Boolean(editingSchedule.autopay))
      setAccountId(editingSchedule.accountId == null ? '' : String(editingSchedule.accountId))
      setNotes(editingSchedule.notes ?? '')
      setDaysOfMonth((editingSchedule.daysOfMonth ?? [1, 15]).map(String))
      setLinkedDebtId(editingSchedule.debtId == null ? '' : String(editingSchedule.debtId))
    } else if (scope === 'occurrence' && editingOccurrence) {
      setEditingScope('occurrence')
      setEditingOccurrenceDate(editingOccurrence.scheduledDate ?? editingOccurrence.dueDate)
      setEditingLinkedTransactionId(editingOccurrence.transactionId ?? null)
      setName(editingOccurrence.name)
      setCategory(editingOccurrence.category ?? '')
      setAmount(String(editingOccurrence.amount))
      setDueDate(editingOccurrence.dueDate)
      setFrequency(editingSchedule?.frequency ?? 'one-time')
      setAutopay(Boolean(editingOccurrence.autopay))
      setAccountId(editingOccurrence.accountId == null ? '' : String(editingOccurrence.accountId))
      setNotes(editingOccurrence.notes ?? '')
      setDaysOfMonth((editingSchedule?.daysOfMonth ?? [1, 15]).map(String))
    }
  }

  function openPaymentConfirmation(occurrence) {
    const schedules = flow === 'out' ? bills : incomes
    occurrenceScheduleSnapshot.current = JSON.stringify(schedules.find(item => item.id === occurrence.id) ?? null)
    setSelectedOccurrence(occurrence)
    setActualDate(today)
    const defaultAccountId = flow === 'out'
      ? getDefaultPaymentAccountId(accountOptions, occurrence.accountId)
      : occurrence.accountId
    setPaymentAccountId(defaultAccountId == null ? '' : String(defaultAccountId))
    setOccurrenceError('')
  }

  function assertOccurrenceScheduleCurrent(occurrence, storage) {
    const data = readSchedules(storage)
    const current = (flow === 'out' ? data.bills : data.incomes).find(item => item.id === occurrence.id)
    if (!current || JSON.stringify(current) !== occurrenceScheduleSnapshot.current) {
      throw new Error('This schedule changed. Reopen it before recording the transaction.')
    }
  }

  function openOccurrenceForEdit(occurrence) {
    if (occurrence.status === 'paused' || occurrence.status === 'archived') {
      openEditBill(occurrence)
    } else {
      openEditOccurrence(occurrence)
    }
  }

  async function confirmOccurrencePayment() {
    if (!selectedOccurrence) return
    const occurrence = flow === 'out'
      ? { ...selectedOccurrence, accountId: paymentAccountId === '' ? null : Number(paymentAccountId) }
      : selectedOccurrence

    try {
      if (flow === 'out' && !accountOptions.some(account => account.id === occurrence.accountId)) {
        throw new Error('Choose an active account for this payment.')
      }
      const result = await runFinancialOperation(draft => {
        assertOccurrenceScheduleCurrent(occurrence, draft)
        const created = createOccurrenceTransaction(flow, occurrence, actualDate, draft)
        if (created.status !== 'matches') recordOccurrencePayment(occurrence, created.transaction.id, draft)
        return created
      })
      if (result.status === 'matches') {
        setTransactionOptions(result.transactions)
        setLinkingOccurrence(occurrence)
        setSelectedTransactionId('')
        setLinkError('')
        setSelectedOccurrence(null)
        setIsLinkDialogOpen(true)
        return
      }
      setAccountData(loadSavedAccountData(readStorage))
      setSelectedOccurrence(null)
    } catch (error) {
      setOccurrenceError(error.message)
    }
  }

  function recordOccurrencePayment(occurrence, transactionId, storage) {
    const scheduledDate = occurrence.scheduledDate ?? occurrence.dueDate
    const data = loadBillData([], storage)
    if (indexedSession) {
      const transaction = loadSavedAccountData(storage)?.transactions.find(item => item.id === transactionId)
      const linkedDebts = loadDebts(storage).filter(debt => debt.id === transaction?.linkedDebtId
        || debt.paymentHistory.some(payment => payment.transactionId === transactionId && !payment.reversedAt))
      const billDebtId = flow === 'out' ? data.bills.find(item => item.id === occurrence.id)?.debtId : null
      if (!transaction || transaction.transferId || transaction.isTransfer || transaction.type === 'transfer'
        || linkedDebts.some(debt => debt.id !== billDebtId)
        || (transaction.linkedDebtId != null && transaction.linkedDebtId !== billDebtId)
        || (transaction.linkedDebtPaymentId != null && !linkedDebts.some(debt =>
          debt.id === billDebtId && debt.paymentHistory.some(payment =>
            payment.id === transaction.linkedDebtPaymentId && payment.transactionId === transactionId && !payment.reversedAt)))) {
        throw new Error('This transaction belongs to another financial record. Review its links before continuing.')
      }
    }
    if (flow === 'out') {
      const bill = data.bills.find(item => item.id === occurrence.id)
      if (!bill || JSON.stringify(bill) !== occurrenceScheduleSnapshot.current) {
        throw new Error('This bill changed. Reopen it before recording a payment.')
      }
      if (bill?.debtId != null) {
        recordDebtPaymentFromTransaction(bill.debtId, transactionId, {
          date: actualDate,
          principal: null,
          interest: 0,
          fees: 0,
          automaticPrincipal: true,
          scheduledDueDate: scheduledDate,
          billOccurrenceId: occurrence.occurrenceId
        }, storage)
      }
      saveBillData({ bills: data.bills.map(bill => bill.id === occurrence.id
        ? (() => {
          const history = bill.paymentHistory ?? []
          if (history.some(entry => entry.transactionId === transactionId)) return bill
          return {
            ...bill,
            accountId: bill.accountId ?? occurrence.accountId,
            paymentHistory: [...history, {
            dueDate: scheduledDate,
            actualDate,
            transactionId,
            paid: true,
            changedAt: new Date().toISOString()
            }]
          }
        })()
        : bill
      ) }, storage)
    } else {
      const income = data.incomes.find(item => item.id === occurrence.id)
      if (!income || JSON.stringify(income) !== occurrenceScheduleSnapshot.current) {
        throw new Error('This income schedule changed. Reopen it before recording a receipt.')
      }
      if (income?.paymentHistory?.some(entry => entry.transactionId === transactionId)) return
      const updated = updateIncomeStatus(income, scheduledDate, 'received', new Date().toISOString(), transactionId)
      saveBillData({ incomes: data.incomes.map(item => item.id === occurrence.id ? updated : item) }, storage)
    }
  }

  async function undoOccurrencePayment(occurrence) {
    const recordedLabel = flow === 'out' ? 'payment' : 'receipt'
    if (!window.confirm(`Undo this ${recordedLabel} for ${occurrence.name}? Its linked account transaction will be removed.`)) {
      return
    }

    try {
      await runFinancialOperation(draft => {
        const data = loadBillData([], draft)
        const current = (flow === 'out' ? data.bills : data.incomes).find(item => item.id === occurrence.id)
        const original = (flow === 'out' ? bills : incomes).find(item => item.id === occurrence.id)
        if (!current || JSON.stringify(current) !== JSON.stringify(original)) {
          throw new Error('This schedule changed. Reopen it before undoing the payment.')
        }
        const transaction = removeOccurrenceTransaction(flow, occurrence, draft)
        if (flow === 'out' && transaction.linkedDebtId != null && transaction.linkedDebtId !== current.debtId) {
          throw new Error('The transaction links to another debt. Review the links before undoing the payment.')
        }
        if (flow === 'out') removeDebtPaymentForTransaction(transaction.id, draft)
        if (flow === 'out') {
          saveBillData({ bills: data.bills.map(bill => bill.id === occurrence.id
          ? {
            ...bill,
            paymentHistory: (bill.paymentHistory ?? [])
              .filter(entry => entry.transactionId !== transaction.id)
          }
          : bill
          ) }, draft)
        } else {
          saveBillData({ incomes: data.incomes.map(income => income.id === occurrence.id
          ? {
            ...income,
            paymentHistory: (income.paymentHistory ?? [])
              .filter(entry => entry.transactionId !== transaction.id)
          }
          : income
          ) }, draft)
        }
      })
      setAccountData(loadSavedAccountData(readStorage))
    } catch (error) {
      window.alert(error.message)
    }
  }

  function handleOccurrenceAction(occurrence) {
    const isRecorded = flow === 'in'
      ? occurrence.status === 'received'
      : occurrence.paid || occurrence.scheduled
    if (isRecorded) undoOccurrencePayment(occurrence)
    else openPaymentConfirmation(occurrence)
  }

  async function handleSkipOccurrence(occurrence) {
    const bill = bills.find(item => item.id === occurrence.id)
    if (
      !bill
      || bill.debtId == null
      || occurrence.paid
      || occurrence.scheduled
      || occurrence.status === 'paused'
      || occurrence.status === 'archived'
    ) return
    const dueDate = occurrence.scheduledDate ?? occurrence.dueDate
    const skipped = occurrence.skipped !== true
    if (skipped && !window.confirm(
      `Skip ${occurrence.name} scheduled for ${formatDueDate(occurrence.dueDate)} (${money(occurrence.amount)})? This is only an internal planning status. It does not change your lender's terms, interest, fees, or payment obligation.`
    )) return

    const snapshotWasCurrent = JSON.stringify(bill) === editedScheduleSnapshot
    try {
      const nextBill = await runFinancialOperation(draft => {
        const data = readSchedules(draft)
        const current = data.bills.find(item => item.id === bill.id)
        if (!current || JSON.stringify(current) !== JSON.stringify(bill)) {
          throw new Error('This bill changed. Reopen it before updating the occurrence.')
        }
        const updated = updateBillOccurrenceSkip(current, dueDate, skipped)
        updateBills(data.bills.map(item => item.id === bill.id ? updated : item), draft)
        return updated
      })
      if (snapshotWasCurrent) setEditedScheduleSnapshot(JSON.stringify(nextBill))
      setEditingOccurrence(current => current?.occurrenceId === occurrence.occurrenceId
        ? { ...current, skipped }
        : current)
    } catch (error) {
      setFormError(error.message)
    }
  }

  async function updateScheduleManagement(changes) {
    if (editingBillId === null) return
    const snapshotWasCurrent = JSON.stringify(editingSchedule) === editedScheduleSnapshot
    try {
      const updated = await runFinancialOperation(draft => {
        const data = readSchedules(draft)
        const schedules = flow === 'out' ? data.bills : data.incomes
        const current = schedules.find(item => item.id === editingBillId)
        if (!current || JSON.stringify(current) !== editedScheduleSnapshot) {
          throw new Error('This schedule changed. Reopen it before updating it.')
        }
        const next = { ...current, ...changes }
        const records = schedules.map(item => item.id === editingBillId ? next : item)
        if (flow === 'out') updateBills(records, draft)
        else updateIncomes(records, draft)
        return next
      })
      if (snapshotWasCurrent) setEditedScheduleSnapshot(JSON.stringify(updated))
    } catch (error) {
      setFormError(error.message)
    }
  }

  async function removeBillSchedule(action) {
    if (!editingSchedule || (flow === 'in' && action !== 'deleted')) return
    const occurrenceDate = editingOccurrence?.scheduledDate ?? editingOccurrence?.dueDate
    if (action === 'occurrence' && !occurrenceDate) return
    const prompt = action === 'occurrence'
      ? `Delete this occurrence of "${editingSchedule.name}"? Other occurrences will remain.`
      : action === 'deleted'
        ? `Delete the entire ${flow === 'out' ? 'bill' : 'income schedule'} "${editingSchedule.name}" and stop its future occurrences?`
        : `End the recurring bill "${editingSchedule.name}" and stop its future occurrences?`
    if (!window.confirm(`${prompt}\n\nExisting account transactions, payment history, and any linked debt will remain unchanged.`)) return
    try {
      await runFinancialOperation(draft => {
        const data = readSchedules(draft)
        const schedules = flow === 'out' ? data.bills : data.incomes
        const current = schedules.find(item => item.id === editingSchedule.id)
        if (!current || JSON.stringify(current) !== editedScheduleSnapshot) {
          throw new Error('This schedule changed. Reopen it before removing it.')
        }
        const records = schedules.map(item => item.id !== current.id ? item
          : action === 'occurrence' ? deleteBillOccurrence(item, occurrenceDate) : endBillSchedule(item, action, today))
        if (flow === 'out') updateBills(records, draft)
        else updateIncomes(records, draft)
      })
      setIsFormOpen(false)
    } catch (error) {
      setFormError(error.message)
    }
  }

  async function saveBill(event) {
    event.preventDefault()
    setFormError('')
    const cancelled = Symbol('cancelled')
    try {
      await runFinancialOperation(draft => {
        if (!saveBillDraft(draft)) throw cancelled
      })
      setIsFormOpen(false)
    } catch (error) {
      if (error !== cancelled) setFormError(error.message)
    }
  }

  function saveBillDraft(storage) {
    const savedData = loadBillData([], storage)
    const savedBills = savedData.bills
    const savedIncomes = savedData.incomes
    if (editingBillId !== null) {
      const current = (flow === 'out' ? savedBills : savedIncomes).find(item => item.id === editingBillId)
      if (!current || JSON.stringify(current) !== editedScheduleSnapshot) {
        throw new Error('This schedule changed while you were editing it. Reopen it before saving.')
      }
    }
    let numericAmount
    try {
      numericAmount = parseFinancialAmount(amount, 'Amount')
      if (!name.trim() || !dueDate || numericAmount <= 0) throw new Error('Enter a name, date, and amount greater than zero.')
    } catch (error) { setFormError(error.message); return }
    if (flow === 'out' && editingScope === 'schedule' && linkedDebtId !== '' && frequency === 'one-time') {
      setFormError('Only recurring bills can be linked to a debt.')
      return
    }
    const selectedDays = frequency === 'twice-monthly'
      ? [...new Set(daysOfMonth.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 31))].sort((a, b) => a - b)
      : []
    if (editingScope === 'schedule' && frequency === 'twice-monthly' && selectedDays.length !== 2) {
      setFormError('Choose two different days of the month.')
      return
    }
    if (editingScope === 'schedule' && frequency === 'twice-monthly' && !selectedDays.includes(Number(dueDate.slice(-2)))) {
      setFormError('The first scheduled date must match one of the selected monthly days.')
      return
    }

    if (editingScope === 'occurrence' && editingBillId !== null && editingOccurrenceDate) {
      if (editingLinkedTransactionId !== null) {
        if (indexedSession) {
          const currentTransaction = loadSavedAccountData(storage)?.transactions
            .find(transaction => transaction.id === editingLinkedTransactionId)
          if (!currentTransaction || JSON.stringify(currentTransaction) !== editedTransactionSnapshot.current) {
            throw new Error('The linked transaction changed. Reopen this occurrence before saving.')
          }
        }
        const linkedChanges = {}
        if (name.trim() !== editingOccurrence.name) linkedChanges.name = name.trim()
        if (numericAmount !== editingOccurrence.amount) {
          linkedChanges.amount = flow === 'out' ? -numericAmount : numericAmount
        }
        if (accountId !== String(editingOccurrence.accountId ?? '')) {
          linkedChanges.accountId = accountId === '' ? null : Number(accountId)
        }
        if (dueDate !== editingOccurrence.dueDate) linkedChanges.date = dueDate
        if (category && category !== (editingOccurrence.category ?? '')) {
          linkedChanges.category = category
          linkedChanges.categoryType = flow === 'out' ? 'expense' : 'income'
        }

        if (Object.keys(linkedChanges).length && accountId === '') {
          setFormError('Choose an associated account to keep the linked transaction valid.')
          return
        }
        if (Object.keys(linkedChanges).length) {
          if (!window.confirm(
            'This occurrence is linked to an account transaction. Update the changed transaction fields to match?'
          )) {
            setFormError('The linked transaction was not changed; cancel or confirm the matching transaction update.')
            return
          }
          updateOccurrenceTransaction(editingLinkedTransactionId, linkedChanges, storage)
          if ('amount' in linkedChanges || 'date' in linkedChanges) reconcileDebtPaymentForTransaction(editingLinkedTransactionId, storage)
        }
      }
      const occurrenceChanges = {
        name: name.trim(),
        amount: numericAmount,
        dueDate,
        accountId: accountId === '' ? null : Number(accountId),
        notes: notes.trim()
      }
      if (category !== (editingOccurrence.category ?? '')) occurrenceChanges.category = category
      if (editingSchedule?.frequency === 'debt-installments' && numericAmount !== editingOccurrence.amount) {
        occurrenceChanges.debtAmountOverride = true
      }
      if (flow === 'out') occurrenceChanges.autopay = autopay
      const updatedSchedules = (flow === 'out' ? savedBills : savedIncomes).map(schedule =>
        schedule.id === editingBillId
          ? updateScheduleOccurrence(schedule, editingOccurrenceDate, occurrenceChanges)
          : schedule
      )
      if (flow === 'out') updateBills(updatedSchedules, storage)
      else updateIncomes(updatedSchedules, storage)
      const occurrenceDate = new Date(`${dueDate}T00:00:00Z`)
      if (Number.isFinite(occurrenceDate.getTime())) {
        setSelectedMonth(monthStart(occurrenceDate))
        setSelectedDay(dueDate)
      }
      return true
    }

    if (!indexedSession && flow === 'out' && editingScope === 'schedule' && editingBillId !== null) {
      const currentSchedule = savedBills.find(item => item.id === editingBillId)
      const linkedTransactions = (loadSavedAccountData(storage)?.transactions ?? []).filter(transaction =>
        transaction.linkedOccurrenceId?.startsWith(`bill:${editingBillId}:`)
      )
      const linkedChanges = {}
      if (currentSchedule?.name !== name.trim()) linkedChanges.name = name.trim()
      if (currentSchedule?.amount !== numericAmount) linkedChanges.amount = -numericAmount
      if (currentSchedule?.accountId !== (accountId === '' ? null : Number(accountId))) {
        linkedChanges.accountId = accountId === '' ? null : Number(accountId)
      }
      const linkedFieldsChanged = linkedTransactions.length > 0 && Object.keys(linkedChanges).length > 0
      if (linkedFieldsChanged) {
        if (accountId === '') {
          setFormError('Choose an associated account to keep linked transactions valid.')
          return
        }
        if (!window.confirm(
          `This schedule has ${linkedTransactions.length} linked transaction(s). Confirm the schedule change and update the changed transaction fields to match. Actual transaction dates and clearing statuses will be preserved.`
        )) {
          setFormError('The schedule was not changed because its linked transactions were not updated.')
          return
        }
        updateOccurrenceTransactions(linkedTransactions.map(transaction => transaction.id), linkedChanges, storage)
        if ('amount' in linkedChanges) {
          for (const transaction of linkedTransactions) reconcileDebtPaymentForTransaction(transaction.id, storage)
        }
      }
    }

    if (flow === 'out' && editingBillId !== null) {
      persistDebtBillLink(editingBillId, linkedDebtId === '' ? null : Number(linkedDebtId), storage)
      updateBills(savedBills.map(bill => bill.id === editingBillId
        ? withCategory({
          ...(indexedSession ? preserveRecordedBillOccurrences(bill, storage, {
            name: name.trim(), amount: numericAmount,
            accountId: accountId === '' ? null : Number(accountId), category
          }) : bill),
          name: name.trim(),
          amount: numericAmount,
          dueDate,
          frequency,
          autopay,
          debtId: linkedDebtId === '' ? null : Number(linkedDebtId),
          accountId: accountId === '' ? null : Number(accountId),
          notes: notes.trim(),
          daysOfMonth: frequency === 'twice-monthly' ? selectedDays : []
        }, category)
        : bill
      ), storage)
    } else if (flow === 'out') {
      const newBillId = createBillId(savedBills)
      if (indexedSession && !Number.isSafeInteger(newBillId)) throw new Error('No safe bill identifier is available.')
      if (linkedDebtId !== '') persistDebtBillLink(newBillId, Number(linkedDebtId), storage)
      updateBills([...savedBills, withCategory({
        id: newBillId,
        name: name.trim(),
        amount: numericAmount,
        dueDate,
        frequency,
        autopay,
        accountId: accountId === '' ? null : Number(accountId),
        debtId: linkedDebtId === '' ? null : Number(linkedDebtId),
        notes: notes.trim(),
        daysOfMonth: frequency === 'twice-monthly'
          ? [...new Set(daysOfMonth.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 31))].sort((a, b) => a - b)
          : [],
        paymentHistory: []
      }, category)], storage)
    } else {
      const incomeChanges = {
        name: name.trim(),
        amount: numericAmount,
        dueDate,
        frequency,
        accountId: accountId === '' ? null : Number(accountId),
        notes: notes.trim(),
        daysOfMonth: selectedDays
      }
      if (editingBillId !== null) {
        updateIncomes(savedIncomes.map(income => income.id === editingBillId
          ? withCategory({ ...income, ...incomeChanges }, category)
          : income
        ), storage)
      } else {
        const newIncomeId = createIncomeId(savedIncomes)
        if (indexedSession && !Number.isSafeInteger(newIncomeId)) throw new Error('No safe income identifier is available.')
        updateIncomes([...savedIncomes, withCategory({
          id: newIncomeId,
          ...incomeChanges,
          active: true,
          archived: false,
          paymentHistory: []
        }, category)], storage)
      }
    }

    return true
  }

  async function linkExistingTransaction(event) {
    event.preventDefault()
    try {
      await runFinancialOperation(draft => {
        assertOccurrenceScheduleCurrent(linkingOccurrence, draft)
        const linked = linkExistingOccurrenceTransaction(
          flow,
          linkingOccurrence,
          Number(selectedTransactionId),
          draft
        )
        recordOccurrencePayment(linkingOccurrence, linked.id, draft)
      })
      setAccountData(loadSavedAccountData(readStorage))
      setIsLinkDialogOpen(false)
    } catch (error) {
      setLinkError(error.message)
    }
  }

  const calendarCells = [
    ...Array.from({ length: firstWeekday }, (_, index) => ({ key: `blank-${index}` })),
    ...Array.from({ length: monthDays }, (_, index) => {
      const day = index + 1
      const date = `${selectedMonth.getUTCFullYear()}-${String(selectedMonth.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      return {
        key: date,
        day,
        date,
        hasItems: calendarDates.has(date)
      }
    })
  ]

  return (
    <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: 210 }}>
      <header className="bills-page-header">
        <ResponsiveText style={{
          margin: 0,
          color: '#B87522',
          fontFamily: 'Georgia, serif',
          fontStyle: 'italic'
        }}>
          Bills
        </ResponsiveText>
        <div className="bills-header-controls">
          <div className="bills-segmented-control" role="group" aria-label="Money flow">
            {['out', 'in'].map(direction => (
              <button
                key={direction}
                type="button"
                className="bills-segmented-option"
                aria-pressed={flow === direction}
                onClick={() => {
                  setFlow(direction)
                }}
                style={{
                  border: 'none',
                  borderRadius: 8,
                  background: flow === direction ? '#FFFFFF' : 'transparent',
                  color: '#79502A'
                }}
              >
                <ResponsiveText as="span">Money {direction === 'out' ? 'Out' : 'In'}</ResponsiveText>
              </button>
            ))}
          </div>
          <div className="bills-segmented-control bills-view-control" role="group" aria-label="Bills view">
            {['list', 'calendar'].map(mode => (
              <button
                key={mode}
                type="button"
                className="bills-segmented-option"
                aria-pressed={view === mode}
                onClick={() => setView(mode)}
                style={{
                  border: 'none',
                  borderRadius: 8,
                  background: view === mode ? '#FFFFFF' : 'transparent',
                  color: '#79502A'
                }}
              >
                <ResponsiveText as="span">{mode === 'list' ? 'List' : 'Calendar'}</ResponsiveText>
              </button>
            ))}
          </div>
        </div>
      </header>

      {view === 'calendar' && (
        <section
          aria-label={flow === 'out' ? 'Monthly total due' : 'Monthly total incoming'}
          style={{
            ...card,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '11px 14px',
            background: '#F5D6A5'
          }}
        >
          <strong style={{ color: '#79502A', fontSize: 12, fontWeight: 600 }}>
            {flow === 'out' ? 'Money Out · Total Due' : 'Money In · Total Incoming'}
          </strong>
          <strong style={{
            color: '#493320',
            fontSize: 16,
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums'
          }}>
            {money(calendarTotal)}
          </strong>
        </section>
      )}

      <section className={view === 'list' ? 'bills-list' : undefined} style={{ ...card, padding: view === 'list' ? '10px 12px' : 14 }}>
        {view === 'list' && (
          <label style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 7,
            marginBottom: 5,
            color: '#79502A',
            fontSize: 11,
            cursor: 'pointer'
          }}>
            <input
              type="checkbox"
              aria-label="Show Completed"
              checked={showCompleted}
              onChange={event => setShowCompleted(event.target.checked)}
            />
            Show Completed
          </label>
        )}
        {view === 'calendar' ? (
          <>
            <div className="theme-month-separator" style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 8
            }}>
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => {
                  const previous = addMonths(selectedMonth, -1)
                  setSelectedMonth(previous)
                  setSelectedDay(firstDateOfMonth(previous))
                }}
                style={{ border: 'none', background: 'transparent', color: '#B87522', fontSize: 22, cursor: 'pointer' }}
              >
                ‹
              </button>
              <h2 style={{ margin: 0, color: '#493320', fontSize: 17 }}>{monthLabel(selectedMonth)}</h2>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => {
                  const next = addMonths(selectedMonth, 1)
                  setSelectedMonth(next)
                  setSelectedDay(firstDateOfMonth(next))
                }}
                style={{ border: 'none', background: 'transparent', color: '#B87522', fontSize: 22, cursor: 'pointer' }}
              >
                ›
              </button>
            </div>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              gap: 3,
              textAlign: 'center'
            }}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => (
                <strong key={`${day}-${index}`} style={{ padding: 5, color: '#79502A', fontSize: 11 }}>
                  {day}
                </strong>
              ))}
              {calendarCells.map(cell => cell.day ? (
                <button
                  key={cell.key}
                  type="button"
                  aria-label={`${cell.date}${cell.hasItems ? (flow === 'out' ? ', bills due' : ', income expected') : ''}`}
                  aria-pressed={selectedDay === cell.date}
                  onClick={() => setSelectedDay(cell.date)}
                  style={{
                    position: 'relative',
                    minWidth: 0,
                    height: 38,
                    border: 'none',
                    borderRadius: 10,
                    background: selectedDay === cell.date ? '#F5D6A5' : 'transparent',
                    color: '#493320',
                    fontSize: 12,
                    cursor: 'pointer'
                  }}
                >
                  {cell.day}
                  {cell.hasItems && (
                    <span style={{
                      position: 'absolute',
                      bottom: 4,
                      left: '50%',
                      width: 5,
                      height: 5,
                      borderRadius: '50%',
                      background: flow === 'out' ? '#B87522' : '#21834B',
                      transform: 'translateX(-50%)'
                    }} />
                  )}
                </button>
              ) : <span key={cell.key} />)}
            </div>
            <section aria-live="polite" style={{ marginTop: 8 }}>
              <h2 style={{ margin: '0 0 4px', fontSize: 13, color: '#79502A' }}>
                Entries · {formatDueDate(selectedDay)}
              </h2>
              {selectedDayOccurrences.length ? (
                selectedDayOccurrences.map(item => renderOccurrenceRow(
                  item,
                  flow,
                  openOccurrenceForEdit,
                  handleOccurrenceAction
                ))
              ) : (
                <p style={{ margin: '7px 0 0', color: '#79502A', fontSize: 12 }}>
                  Nothing scheduled for this date.
                </p>
              )}
            </section>
          </>
        ) : (
          <>
            {listGroups.length ? listGroups.map(group => (
              <section
                key={group.key}
                className="bill-list-month"
                ref={flow === 'in' && group.monthKey === initialScrollMonthKey ? currentMonthRef : undefined}
                aria-label={`${group.label} ${flow === 'out' ? 'bills' : 'income'}`}
                style={{ boxSizing: 'border-box', minWidth: 0, padding: '0 8px' }}
              >
                <div className="bill-list-month-heading" style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  minWidth: 0,
                  margin: '0 0 1px',
                  padding: '3px 0',
                  borderRadius: 6,
                  background: '#F5D6A5',
                  color: '#79502A'
                }}>
                  <h2 style={{ margin: 0, minWidth: 0, fontSize: 13, overflowWrap: 'anywhere' }}>{group.label}</h2>
                  <strong style={{ minWidth: 0, fontSize: 11, fontVariantNumeric: 'tabular-nums', textAlign: 'right', overflowWrap: 'anywhere' }}>
                    Total scheduled · {money(group.total)}
                  </strong>
                </div>
                {group.visibleOccurrences.map(item => renderOccurrenceRow(
                  item,
                  flow,
                  openOccurrenceForEdit,
                  handleOccurrenceAction
                ))}
                {flow === 'out' && group.visibleOccurrences.length === 0 && (
                  <p style={{ margin: '4px 0 8px', color: '#9B7955', fontSize: 11 }}>No bills.</p>
                )}
              </section>
            )) : (
              <p style={{ color: '#79502A', fontSize: 13 }}>
                Nothing scheduled in this date range.
              </p>
            )}
            {inactiveSchedules.length > 0 && (
              <section className="bill-list-month" aria-label="Inactive schedules" style={{ boxSizing: 'border-box', minWidth: 0, padding: '0 8px', marginTop: 12 }}>
                <h2 style={{ margin: '0 0 4px', color: '#79502A', fontSize: 13 }}>
                  Inactive schedules
                </h2>
                {inactiveSchedules.map(schedule => renderOccurrenceRow(
                  {
                    ...schedule,
                    occurrenceId: `schedule:${schedule.id}`,
                    status: schedule.archived ? 'archived' : 'paused',
                    dueDate: schedule.dueDate,
                    scheduledDate: schedule.dueDate
                  },
                  flow,
                  openOccurrenceForEdit,
                  handleOccurrenceAction
                ))}
              </section>
            )}
          </>
        )}
      </section>

      <button
        type="button"
        aria-label={flow === 'out' ? 'Add bill' : 'Add income'}
        className="theme-primary-action theme-add-button theme-floating-add theme-add-fixed"
        title={flow === 'out' ? 'Add Bill' : 'Add Income'}
        onClick={openNewBill}
      >
        +
      </button>

      {selectedOccurrence && (
        <div
          onMouseDown={event => {
            if (event.target === event.currentTarget) setSelectedOccurrence(null)
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 30,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: '16px 16px env(safe-area-inset-bottom)',
            background: '#33231266'
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-date-title"
            style={{
              boxSizing: 'border-box',
              width: '100%',
              maxWidth: 460,
              padding: 20,
              borderRadius: '20px 20px 16px 16px',
              background: '#FFF8ED',
              boxShadow: '0 8px 30px #33231233'
            }}
          >
            <h2 id="payment-date-title" style={{ margin: '0 0 5px', color: '#79502A', fontSize: 19 }}>
              {flow === 'out' ? 'Record payment' : 'Record income'}
            </h2>
            <p style={{ margin: '0 0 14px', color: '#79502A', fontSize: 13 }}>
              {selectedOccurrence.name} · {money(selectedOccurrence.amount)}
            </p>
            {flow === 'out' && (
              <label style={{ display: 'grid', gap: 6, marginBottom: 12, color: '#79502A', fontSize: 12 }}>
                Account for this payment
                <select
                  aria-label="Payment account"
                  value={paymentAccountId}
                  onChange={event => setPaymentAccountId(event.target.value)}
                  style={field}
                  required
                >
                  <option value="">Choose account</option>
                  {accountOptions.map(account => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label style={{ display: 'grid', gap: 6, marginBottom: 12, color: '#79502A', fontSize: 12 }}>
              {flow === 'out' ? 'Actual payment date' : 'Actual received date'}
              <input
                aria-label={flow === 'out' ? 'Actual payment date' : 'Actual received date'}
                type="date"
                value={actualDate}
                onChange={event => setActualDate(event.target.value)}
                style={field}
              />
            </label>
            {selectedOccurrenceDebt && (
              <p style={{ margin: '0 0 12px', color: '#79502A', fontSize: 12 }}>
                {getDebtPaymentCalculationMethod(selectedOccurrenceDebt) === DEBT_PAYMENT_CALCULATION_METHODS.PRINCIPAL_ONLY
                  ? `This payment will reduce ${selectedOccurrenceDebt.name}'s balance by the payment amount, up to the remaining balance.`
                  : `This payment will be recorded without guessing principal. Review ${selectedOccurrenceDebt.name}'s balance after accounting for interest.`}
              </p>
            )}
            {occurrenceError && (
              <p role="alert" style={{ margin: '0 0 10px', color: '#9B463E', fontSize: 12 }}>
                {occurrenceError}
              </p>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="theme-secondary-action"
                onClick={() => setSelectedOccurrence(null)}
                style={{ ...field, color: '#79502A', fontWeight: 'bold', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="theme-primary-action"
                onClick={confirmOccurrencePayment}
                style={{
                  ...field,
                  border: 'none',
                  background: '#B87522',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Confirm
              </button>
            </div>
          </section>
        </div>
      )}

      {isFormOpen && (
        <div
          onMouseDown={event => {
            if (event.target === event.currentTarget) setIsFormOpen(false)
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 30,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: '16px 16px env(safe-area-inset-bottom)',
            background: '#33231266'
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="bill-form-title"
            style={{
              boxSizing: 'border-box',
              width: '100%',
              maxWidth: 460,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: 20,
              borderRadius: '20px 20px 16px 16px',
              background: '#FFF8ED',
              boxShadow: '0 8px 30px #33231233'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 id="bill-form-title" style={{ margin: 0, color: '#79502A' }}>
                {editingScope === 'occurrence'
                  ? `Edit ${flow === 'out' ? 'bill' : 'income'} occurrence`
                  : editingBillId !== null
                  ? `Edit ${flow === 'out' ? 'bill' : 'income'} schedule`
                  : flow === 'out'
                  ? 'Add Bill'
                  : 'Add Income'}
              </h2>
              <button
                type="button"
                aria-label="Close bill form"
                onClick={() => setIsFormOpen(false)}
                style={{ border: 'none', background: 'transparent', color: '#79502A', fontSize: 24, cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <form onSubmit={saveBill} style={{ display: 'grid', gap: 10 }}>
              {flow === 'out' && editingSchedule?.debtId == null && <StatementAutofill mode="bill"
                currentValues={{ name, amount, dueDate, category }} fieldStyle={field} buttonStyle={smallAction}
                extract={statementExtractor} onApply={values => {
                  if (values.name != null) setName(values.name)
                  if (values.amount != null) setAmount(values.amount)
                  if (values.dueDate != null) setDueDate(values.dueDate)
                  if (values.category != null) {
                    const matched = categoryOptions.find(option => option.toLowerCase() === values.category.toLowerCase())
                    if (matched) setCategory(matched)
                  }
                }} />}
              {editingBillId !== null && editingOccurrence && editingSchedule?.frequency !== 'one-time' && (
                <fieldset style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 6,
                  margin: 0,
                  padding: 10,
                  border: '1px solid #E9D6B7',
                  borderRadius: 10
                }}>
                  <legend style={{ padding: '0 4px', color: '#79502A', fontSize: 12 }}>
                    Apply changes to
                  </legend>
                  {[
                    ['occurrence', 'This occurrence'],
                    ['schedule', 'Recurring schedule']
                  ].filter(([scope]) => scope === 'occurrence' || !['debt-installments', 'interval'].includes(editingSchedule?.frequency)).map(([scope, label]) => (
                    <label key={scope} style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      color: '#79502A',
                      fontSize: 12
                    }}>
                      <input
                        type="radio"
                        name="edit-scope"
                        value={scope}
                        checked={editingScope === scope}
                        onChange={() => selectEditingScope(scope)}
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}
              {['debt-installments', 'interval'].includes(editingSchedule?.frequency) && <p style={{ fontSize: 11, margin: 0 }}>Edit the overall payment schedule in Debt. This form can adjust this occurrence; undo a skip before rescheduling it.</p>}
              <input aria-label={flow === 'out' ? 'Bill name' : 'Income name'} placeholder={flow === 'out' ? 'Bill name' : 'Income name'} value={name} onChange={event => setName(event.target.value)} style={field} required />
              <select aria-label="Category" value={category} onChange={event => setCategory(event.target.value)} style={field}>
                <option value="">Select Category</option>
                {categoryOptions.map(option => <option key={option} value={option}>{option}</option>)}
                {category && !categoryOptions.includes(category) && <option value={category}>{category} (deleted)</option>}
              </select>
              <FinancialInput aria-label="Amount" min="0.01" placeholder="Amount" value={amount} onChange={event => setAmount(event.target.value)} style={field} required />
              <input aria-label={flow === 'out' ? 'Due date' : 'First expected date'} type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} style={field} required />
              {editingScope === 'schedule' && (
                <label style={{ display: 'grid', gap: 5, color: '#79502A', fontSize: 12 }}>
                  {editingBillId === null ? 'Schedule' : 'Recurring schedule'}
                  <select aria-label="Frequency" value={frequency} onChange={event => setFrequency(event.target.value)} style={field}>
                    {frequencies.map(value => (
                      <option key={value} value={value}>{FREQUENCY_LABELS[value] ?? value[0].toUpperCase() + value.slice(1)}</option>
                    ))}
                  </select>
                </label>
              )}
              {frequency === 'twice-monthly' && editingScope === 'schedule' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {daysOfMonth.map((day, index) => (
                    <label key={index} style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                      {index === 0 ? 'First day of month' : 'Second day of month'}
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label={index === 0 ? 'First day of month' : 'Second day of month'}
                        min="1"
                        max="31"
                        value={day}
                        onChange={event => setDaysOfMonth(daysOfMonth.map((item, itemIndex) =>
                          itemIndex === index ? event.target.value : item
                        ))}
                        style={field}
                        required
                      />
                    </label>
                  ))}
                </div>
              )}
              {editingBillId !== null && !editingSchedule?.scheduleDisposition && (
                <details style={{ color: '#79502A', fontSize: 12 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 'bold' }}>Schedule & management</summary>
                  <p style={{ margin: '8px 0', fontSize: 11 }}>
                    Current schedule: {editingSchedule?.frequency ?? 'one-time'}.
                    {editingScope === 'occurrence'
                      ? ' This form edits only the selected date.'
                      : ' Schedule changes apply to future occurrences.'}
                  </p>
                  <div style={{ display: 'grid', gap: 7 }}>
                    {editingSchedule?.archived ? (
                      <button type="button" onClick={() => updateScheduleManagement({ archived: false, active: true })} style={{
                        ...field, color: '#79502A', cursor: 'pointer'
                      }}>
                        Restore schedule
                      </button>
                    ) : editingSchedule?.active === false ? (
                      <button type="button" onClick={() => updateScheduleManagement({ active: true })} style={{
                        ...field, color: '#79502A', cursor: 'pointer'
                      }}>
                        Resume schedule
                      </button>
                    ) : (
                      <button type="button" onClick={() => updateScheduleManagement({ active: false })} style={{
                        ...field, color: '#79502A', cursor: 'pointer'
                      }}>
                        Pause schedule
                      </button>
                    )}
                    {!editingSchedule?.archived && (
                      <button type="button" onClick={() => updateScheduleManagement({ archived: true, active: false })} style={{
                        ...field, color: '#9B463E', cursor: 'pointer'
                      }}>
                        Archive schedule
                      </button>
                    )}
                  </div>
                </details>
              )}
              {flow === 'out' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#79502A', fontSize: 13 }}>
                <input type="checkbox" checked={autopay} onChange={event => setAutopay(event.target.checked)} />
                Autopay
                </label>
              )}
              {flow === 'out'
                && editingScope === 'schedule'
                && (frequency !== 'one-time' || linkedDebtId !== '')
                && (
                <label style={{ display: 'grid', gap: 5, color: '#79502A', fontSize: 12 }}>
                  Linked debt
                  <select
                    aria-label="Linked debt"
                    value={linkedDebtId}
                    onChange={event => setLinkedDebtId(event.target.value)}
                    style={field}
                  >
                    <option value="">No debt linked</option>
                    {debts.map(debt => (
                      <option key={debt.id} value={debt.id}>{debt.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {flow === 'in' && (
                <textarea
                  aria-label="Notes"
                  placeholder="Optional notes"
                  value={notes}
                  onChange={event => setNotes(event.target.value)}
                  rows={2}
                  style={{ ...field, resize: 'vertical' }}
                />
              )}
              {formError && <p role="alert" style={{ margin: 0, color: '#9B463E', fontSize: 12 }}>{formError}</p>}
              {flow === 'out'
                && editingScope === 'occurrence'
                && editingOccurrence
                && editingSchedule?.debtId != null
                && !editingOccurrence.paid
                && editingOccurrence.status !== 'paused'
                && editingOccurrence.status !== 'archived' && (
                <button
                  type="button"
                  className="theme-secondary-action"
                  onClick={() => handleSkipOccurrence(editingOccurrence)}
                  style={{
                    ...field,
                    border: '1px solid var(--theme-card-border, #D9C29F)',
                    background: 'var(--theme-card, #FFF8ED)',
                    color: 'var(--theme-text, #79502A)',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  {editingOccurrence.skipped ? 'Undo Skip' : 'Skip This Payment'}
                </button>
              )}
              <select aria-label="Associated account" value={accountId} onChange={event => setAccountId(event.target.value)} style={field}>
                <option value="">No account linked</option>
                {accountOptions.map(account => (
                  <option key={account.id} value={account.id}>{account.name}</option>
                ))}
              </select>
              <p style={{ margin: 0, color: '#79502A', fontSize: 11 }}>
                {flow === 'out'
                  ? 'Marking Paid records one uncleared expense in the associated account.'
                  : 'Marking Received records one uncleared deposit in the associated account.'}
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button type="button" className="theme-secondary-action" onClick={() => setIsFormOpen(false)} style={{
                  ...field,
                  color: '#79502A',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}>
                  Cancel
                </button>
                <button type="submit" className="theme-primary-action" style={{
                  ...field,
                  border: 'none',
                  background: '#B87522',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}>
                  {flow === 'out'
                    ? editingBillId === null ? 'Add Bill' : 'Save Bill'
                    : editingBillId === null ? 'Add Income' : 'Save Income'}
                </button>
              </div>
              {flow === 'out' && editingBillId !== null && (
                <div style={{ display: 'grid', gap: 4, paddingTop: 6, borderTop: '1px solid #E9D6B7' }}>
                  {editingOccurrence && (
                    <button type="button" onClick={() => removeBillSchedule('occurrence')} style={{ border: 0, background: 'transparent', color: '#9B463E', padding: 8, cursor: 'pointer' }}>
                      Delete This Occurrence
                    </button>
                  )}
                  <button type="button" onClick={() => removeBillSchedule('deleted')} style={{ border: 0, background: 'transparent', color: '#9B463E', padding: 8, cursor: 'pointer' }}>
                    Delete Entire Bill
                  </button>
                  {editingSchedule?.frequency !== 'one-time' && (
                    <button type="button" onClick={() => removeBillSchedule('ended')} style={{ border: 0, background: 'transparent', color: '#79502A', padding: 8, cursor: 'pointer' }}>
                      End Recurring Bill
                    </button>
                  )}
                </div>
              )}
              {indexedSession && flow === 'in' && editingBillId !== null && (
                <button type="button" onClick={() => removeBillSchedule('deleted')} style={{ border: 0, background: 'transparent', color: '#9B463E', padding: 8, cursor: 'pointer' }}>
                  Delete Income Schedule
                </button>
              )}
            </form>
          </section>
        </div>
      )}

      {isLinkDialogOpen && linkingOccurrence && (
        <div
          onMouseDown={event => {
            if (event.target === event.currentTarget) setIsLinkDialogOpen(false)
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 31,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: '16px 16px env(safe-area-inset-bottom)',
            background: '#33231266'
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="link-income-title"
            style={{
              boxSizing: 'border-box',
              width: '100%',
              maxWidth: 460,
              padding: 20,
              borderRadius: '20px 20px 16px 16px',
              background: '#FFF8ED'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="link-income-title" style={{ margin: 0, color: '#79502A', fontSize: 18 }}>
                Link Existing Transaction
              </h2>
              <button type="button" aria-label="Close link dialog" onClick={() => setIsLinkDialogOpen(false)} style={{
                border: 'none', background: 'transparent', color: '#79502A', fontSize: 24, cursor: 'pointer'
              }}>×</button>
            </div>
            <p style={{ color: '#79502A', fontSize: 12 }}>
              A matching transaction already exists. Link it to this occurrence instead of creating another.
            </p>
            <form onSubmit={linkExistingTransaction} style={{ display: 'grid', gap: 10 }}>
              <select
                aria-label="Existing account transaction"
                value={selectedTransactionId}
                onChange={event => setSelectedTransactionId(event.target.value)}
                style={field}
                required
              >
                <option value="">Select a transaction</option>
                {transactionOptions.map(transaction => (
                  <option key={transaction.id} value={transaction.id}>
                    {transaction.name} · {money(transaction.amount)} · {transaction.date} · {accountOptions.find(account => account.id === transaction.accountId)?.name ?? 'Unknown account'}
                  </option>
                ))}
              </select>
              {transactionOptions.length === 0 && (
                <span style={{ color: '#79502A', fontSize: 12 }}>No matching account transactions are available.</span>
              )}
              {linkError && <p role="alert" style={{ margin: 0, color: '#9B463E', fontSize: 12 }}>{linkError}</p>}
              {linkError.includes('associated account') && (
                <button
                  type="button"
                  onClick={() => {
                    setIsLinkDialogOpen(false)
                    openEditBill(linkingOccurrence)
                  }}
                  style={smallAction}
                >
                  Edit schedule
                </button>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button type="button" className="theme-secondary-action" onClick={() => setIsLinkDialogOpen(false)} style={smallAction}>Cancel</button>
                <button type="submit" className="theme-primary-action" disabled={!selectedTransactionId} style={{
                  ...smallAction,
                  border: 'none',
                  background: '#B87522',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  opacity: selectedTransactionId ? 1 : 0.6
                }}>
                  Link transaction
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}

function renderOccurrenceRow(
  occurrence,
  flow,
  onOpen,
  onAction
) {
  const isIncome = flow === 'in'
  const isInactive = occurrence.status === 'paused' || occurrence.status === 'archived'
  const isRecorded = isIncome
    ? occurrence.status === 'received'
    : occurrence.paid === true || occurrence.scheduled === true
  const isSkipped = flow === 'out' && occurrence.skipped === true
  const actionLabel = isIncome ? 'Receive' : 'Pay'
  const recordedLabel = isIncome ? 'Received' : occurrence.scheduled ? 'Scheduled' : 'Paid'
  const openRow = () => onOpen(occurrence)

  return (
    <div
      key={occurrence.occurrenceId}
      role="group"
      tabIndex={0}
      aria-label={`${isIncome ? 'Income' : 'Bill'} row: ${occurrence.name}`}
      onClick={openRow}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          openRow()
        }
      }}
      style={{
        display: 'grid',
        boxSizing: 'border-box',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        gap: 8,
        alignItems: 'center',
        width: '100%',
        minWidth: 0,
        padding: '3px 0',
        borderBottom: '1px solid #EEE5D9',
        background: 'transparent',
        color: '#493320',
        textAlign: 'left',
        cursor: 'pointer'
      }}
    >
      <span style={{ display: 'block', minWidth: 0 }}>
        <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, lineHeight: 1.2 }}>
          {occurrence.name}
        </strong>
        <span style={{ display: 'block', marginTop: 1, color: '#79502A', fontSize: 11, lineHeight: 1.2 }}>
          {formatDueDate(occurrence.dueDate)}
        </span>
      </span>
      <div style={{ minWidth: 76, display: 'grid', justifyItems: 'end', gap: 1 }}>
        <strong style={{
          color: isIncome ? '#21834B' : '#493320',
          fontSize: 13,
          lineHeight: 1.1,
          fontVariantNumeric: 'tabular-nums'
        }}>
          {money(occurrence.amount)}
        </strong>
        <button
          type="button"
          className={`theme-status-action ${isRecorded ? 'theme-status-action-recorded' : ''}`}
          aria-label={`${isRecorded ? recordedLabel : actionLabel} ${occurrence.name}`}
          aria-pressed={isRecorded}
          onClick={event => {
            event.stopPropagation()
            onAction(occurrence)
          }}
          disabled={isInactive && !isRecorded}
          style={{
            border: 'none',
            borderRadius: 9,
            minHeight: 24,
            padding: '2px 8px',
            background: isRecorded ? '#D8EFDF' : '#F1EEE9',
            color: isRecorded ? '#21834B' : '#625B53',
            fontSize: 11,
            lineHeight: 1.2,
            fontWeight: 'bold',
            cursor: isInactive && !isRecorded ? 'default' : 'pointer',
            opacity: isInactive && !isRecorded ? 0.6 : 1
          }}
        >
          {isRecorded ? recordedLabel : actionLabel}
        </button>
        {isSkipped && (
          <span style={{ color: '#9B7955', fontSize: 10, fontWeight: 'bold' }}>Skipped</span>
        )}
      </div>
    </div>
  )
}