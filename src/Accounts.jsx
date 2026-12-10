
import { useEffect, useRef, useState } from 'react'
import {
  calculateAccountBalances,
  getNextTransactionSequence,
  moveTransactionToDate,
  normalizeTransactionAmount
} from './accountBalances.js'
import { startingAccounts, startingTransactions } from './accountDefaults.js'
import { getMainAccountId, loadAccountData, loadSavedAccountData, saveAccountData, setMainAccount, setOccurrenceTransactionCleared } from './accountStorage.js'
import PageHeader from './PageHeader'
import ResponsiveText from './ResponsiveText'
import { BILL_STORAGE_KEY, loadBillData } from './billData.js'
import {
  deleteTransactionWithDebtAccounting,
  getAvailableDebtInstallments,
  loadDebts,
  reconcileDebtPaymentForTransaction,
  setDebtPaymentLinkForTransaction
} from './debtData.js'
import {
  getCategories,
  getDefaultCategoryForFlow,
  getHistoricalCategories,
  getReportingTransactions,
  getTransactionCategoryType,
  loadCategoryConfig,
  suggestTransactionCategory
} from './categoryData.js'
import { rememberPayeeCategory, suggestRememberedCategory } from './categoryMemoryData.js'
import PayeeAutocomplete from './PayeeAutocomplete'
import FinancialInput from './FinancialInput'
import { parseFinancialAmount } from './financialAmounts.js'
import { classifyTransactions } from './transactionRules.js'
import { withFinancialTransaction } from './financialTransaction.js'
import { createTransfer, deleteTransfer, getTransferPair, updateTransfer } from './transferData.js'

const todayDate = new Date().toLocaleDateString('en-CA')

const money = amount =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })

// editRequest ({ transactionId, accountId }) opens the editor for that exact transaction, so other screens
// (such as Reports) reuse this editor instead of duplicating it.
export default function Accounts({ editRequest = null, onEditConsumed, onEditFinished, entryRequest = null, onQuickAddFinished, indexedSession = null }) {
  const readStorage = indexedSession?.storage ?? localStorage
  const [initialAccountData] = useState(() =>
    indexedSession
      ? loadSavedAccountData(readStorage) ?? { accounts: [], transactions: [] }
      : loadAccountData(startingAccounts, startingTransactions, readStorage)
  )
  const [startEdit] = useState(() => {
    if (!editRequest) return null
    const transaction = initialAccountData.transactions.find(item =>
      String(item.id) === String(editRequest.transactionId) &&
      (editRequest.accountId == null || String(item.accountId) === String(editRequest.accountId)))
    return transaction ? { transaction } : null
  })
  const openedFromRequest = useRef(Boolean(startEdit))
  const [isQuickAdd] = useState(entryRequest?.mode === 'quick-add')
  const [entryAccountId] = useState(() => initialAccountData.accounts.find(item =>
    !item.archived && item.id === entryRequest?.accountId)?.id ?? null)
  const [accounts, setAccounts] = useState(initialAccountData.accounts)
  const optimisticAccounts = useRef(initialAccountData.accounts)
  const accountWrites = useRef(Promise.resolve())
  const pendingAccountWrites = useRef(0)
  const accountWriteGeneration = useRef(0)
  const accountCreating = useRef(false)
  const transactionSaving = useRef(false)
  const [transactions, setTransactions] = useState(initialAccountData.transactions)
  const [debts, setDebts] = useState(() => loadDebts(readStorage))
  const nextAccountId = useRef(
    initialAccountData.accounts.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1
  )
  const [selectedAccount, setSelectedAccount] = useState(startEdit ? startEdit.transaction.accountId : entryAccountId)
  const [screen, setScreen] = useState(startEdit || isQuickAdd || entryAccountId !== null ? 'register' : 'overview')
  const [showAddAccount, setShowAddAccount] = useState(false)
  const [newAccountName, setNewAccountName] = useState('')
  const [newAccountType, setNewAccountType] = useState('Checking')
  const [newAccountOpeningBalance, setNewAccountOpeningBalance] = useState('')
  const [newAccountColor, setNewAccountColor] = useState('#B87522')
  const [newAccountDefaultCleared, setNewAccountDefaultCleared] = useState(false)
  const [newAccountIsMain, setNewAccountIsMain] = useState(false)
  const [transactionSort, setTransactionSort] = useState(() =>
    readStorage.getItem('money-honey-transaction-sort') === 'asc' ? 'asc' : 'desc'
  )
  const [newName, setNewName] = useState(startEdit?.transaction.name ?? '')
  const [newAmount, setNewAmount] = useState(startEdit ? String(Math.abs(startEdit.transaction.amount)) : '')
  const [newDate, setNewDate] = useState(startEdit?.transaction.date ?? new Date().toLocaleDateString('en-CA'))
  const [kind, setKind] = useState(startEdit && startEdit.transaction.amount > 0 ? 'income' : 'expense')
  const [linkedDebtId, setLinkedDebtId] = useState(() => {
    const transaction = startEdit?.transaction
    const linkedDebt = debts.find(debt => debt.id === transaction?.linkedDebtId)
      ?? debts.find(debt => debt.paymentHistory.some(payment => payment.transactionId === transaction?.id && !payment.reversedAt))
    return linkedDebt ? String(linkedDebt.id) : ''
  })
  const [installmentChoice, setInstallmentChoice] = useState('')
  const [categoryConfig, setCategoryConfig] = useState(() => loadCategoryConfig(readStorage))
  const [category, setCategory] = useState(startEdit ? startEdit.transaction.category ?? '' : getDefaultCategoryForFlow('out', categoryConfig))
  const [categoryType, setCategoryType] = useState(startEdit ? getTransactionCategoryType(startEdit.transaction, categoryConfig) : 'expense')
  const [categoryWasChosen, setCategoryWasChosen] = useState(Boolean(startEdit))
  const customCategories = categoryConfig.customCategories
  const builtInNames = categoryConfig.builtInNames
  const disabledBuiltIns = categoryConfig.disabledBuiltIns
  const [isAddTransactionOpen, setIsAddTransactionOpen] = useState(Boolean(startEdit) || isQuickAdd)
  const [editingTransactionId, setEditingTransactionId] = useState(startEdit ? startEdit.transaction.id : null)
  const editedTransactionSnapshot = useRef(startEdit ? JSON.stringify(startEdit.transaction) : null)
  const editedTransferSnapshot = useRef(startEdit?.transaction.transferId
    ? JSON.stringify(initialAccountData.transactions.filter(item => item.transferId === startEdit.transaction.transferId)) : null)
  const [isDuplicating, setIsDuplicating] = useState(false)
  const [transactionAccountId, setTransactionAccountId] = useState(entryAccountId)
  const [transferDestinationId, setTransferDestinationId] = useState(null)
  const [quickAddCleared, setQuickAddCleared] = useState(false)
  const [duplicateNotes, setDuplicateNotes] = useState('')
  const [deleteConfirmation, setDeleteConfirmation] = useState(null)
  const [openingDrafts, setOpeningDrafts] = useState({})
  const [inputError, setInputError] = useState('')
  const [categoryMemoryError, setCategoryMemoryError] = useState('')

  useEffect(() => {
    const refreshAccountData = () => {
      const current = loadSavedAccountData(readStorage) ?? (indexedSession ? { accounts: [], transactions: [] } : null)
      if (!current) return
      if (!pendingAccountWrites.current) {
        optimisticAccounts.current = current.accounts
        setAccounts(current.accounts)
        nextAccountId.current = current.accounts.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1
      }
      setTransactions(current.transactions)
    }
    window.addEventListener('money-honey-accounts-updated', refreshAccountData)
    window.addEventListener('storage', refreshAccountData)
    return () => {
      window.removeEventListener('money-honey-accounts-updated', refreshAccountData)
      window.removeEventListener('storage', refreshAccountData)
    }
  }, [indexedSession, readStorage])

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
    const refreshCategories = () => setCategoryConfig(loadCategoryConfig(readStorage))
    const refreshSort = () => setTransactionSort(readStorage.getItem('money-honey-transaction-sort') === 'asc' ? 'asc' : 'desc')
    window.addEventListener('money-honey-categories-updated', refreshCategories)
    window.addEventListener('money-honey-transaction-sort-updated', refreshSort)
    return () => {
      window.removeEventListener('money-honey-categories-updated', refreshCategories)
      window.removeEventListener('money-honey-transaction-sort-updated', refreshSort)
    }
  }, [indexedSession, readStorage])

  useEffect(() => {
    if (openedFromRequest.current && !isAddTransactionOpen) {
      openedFromRequest.current = false
      onEditFinished?.()
    }
  }, [isAddTransactionOpen, onEditFinished])

  useEffect(() => {
    if (isQuickAdd && !isAddTransactionOpen) onQuickAddFinished?.()
  }, [isQuickAdd, isAddTransactionOpen, onQuickAddFinished])

  const categoryOptions = getCategories(customCategories, kind, builtInNames, disabledBuiltIns)
  const categoryTransactions = getReportingTransactions(transactions, categoryConfig)
  const incomeTransactionIds = new Set(classifyTransactions({
    transactions: categoryTransactions,
    categories: getHistoricalCategories(categoryConfig),
    accounts
  }).filter(record => record.kind === 'income').map(record => record.transaction.id))
  // A credit can be tied to the expense category it refunds; Debt Payments is a different kind of record.
  const refundOptions = kind === 'income'
    ? getCategories(customCategories, 'expense', builtInNames, disabledBuiltIns).filter(item => item !== 'Debt Payments')
    : []
  const account = accounts.find(item => item.id === selectedAccount)

  const accountTransactions = account
    ? transactions.filter(item => item.accountId === selectedAccount)
    : []
  const registerBalances = account
    ? calculateAccountBalances(
      account.openingBalance,
      accountTransactions,
      transactionSort,
      account.openingDate
    )
    : null
  const rows = registerBalances?.rows ?? []
  const balance = registerBalances?.balance ?? 0
  const available = registerBalances?.available ?? 0
  const unclearedBalance = registerBalances?.unclearedBalance ?? 0
  const activeAccounts = accounts.filter(item => !item.archived)
  const activeDebts = debts.filter(item => !item.archived && item.currentBalance !== 0)
  const mainAccountId = getMainAccountId(accounts)
  const editingTransaction = transactions.find(item => item.id === editingTransactionId)
  const editingTransfer = Boolean(indexedSession && editingTransaction?.transferId)
  const debtOptions = [
    ...activeDebts,
    ...debts.filter(debt => debt.id === Number(linkedDebtId) && debt.archived)
  ]
  const selectedDebt = debts.find(debt => String(debt.id) === linkedDebtId)
  const existingPayment = selectedDebt?.paymentHistory.find(payment => !payment.reversedAt && payment.transactionId === editingTransactionId)
  const installmentOptions = selectedDebt ? getAvailableDebtInstallments(selectedDebt, editingTransactionId) : []
  const exactMatches = installmentOptions.filter(row =>
    row.dueDate === newDate && Math.round(row.amount * 100) === Math.round(Number(newAmount) * 100))
  const chooseInstallment = Boolean(selectedDebt && (newDate > new Date().toLocaleDateString('en-CA') || existingPayment?.status === 'scheduled')
    && selectedDebt.paymentSchedule?.totalInstallments != null && !editingTransaction?.linkedBillOccurrenceId)
  const existingChoice = existingPayment
    ? existingPayment.installmentNumber != null ? String(existingPayment.installmentNumber) : existingPayment.extraPayment ? 'extra' : ''
    : ''

  function updateAccounts(updater) {
    if (indexedSession) {
      const expected = optimisticAccounts.current
      const next = updater(expected)
      const generation = accountWriteGeneration.current
      optimisticAccounts.current = next
      setAccounts(next)
      pendingAccountWrites.current += 1
      const write = accountWrites.current.then(async () => {
        if (generation !== accountWriteGeneration.current) return false
        try {
          await indexedSession.transaction(draft => {
            const current = loadSavedAccountData(draft) ?? { accounts: [], transactions: [] }
            if (JSON.stringify(current.accounts) !== JSON.stringify(expected)) {
              throw new Error('Accounts changed. Reopen them before editing.')
            }
            saveAccountData(next, current.transactions, draft)
          })
          setInputError('')
          return true
        } catch (error) {
          accountWriteGeneration.current += 1
          const current = loadSavedAccountData(readStorage) ?? { accounts: [], transactions: [] }
          optimisticAccounts.current = current.accounts
          setAccounts(current.accounts)
          setInputError(error.message)
          return false
        }
      }).finally(() => {
        pendingAccountWrites.current -= 1
        if (!pendingAccountWrites.current) {
          nextAccountId.current = optimisticAccounts.current.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1
        }
      })
      accountWrites.current = write
      return write
    }
    try {
      const current = loadSavedAccountData()
      if (!current || JSON.stringify(current.accounts) !== JSON.stringify(accounts)) {
        throw new Error('Accounts changed. Reopen them before editing.')
      }
      saveAccountData(updater(current.accounts), current.transactions)
      setInputError('')
      return Promise.resolve(true)
    } catch (error) {
      setInputError(error.message)
      return Promise.resolve(false)
    }
  }

  function openRegister(id) {
    setSelectedAccount(id)
    setShowAddAccount(false)
    setScreen('register')
  }

  function updateAccount(id, changes) {
    updateAccounts(current => current.map(item =>
      item.id === id ? { ...item, ...changes } : item
    ))
  }

  function reorderAccount(id, direction) {
    updateAccounts(current => {
      const active = current.filter(item => !item.archived)
      const archived = current.filter(item => item.archived)
      const index = active.findIndex(item => item.id === id)
      const target = index + direction
      if (target < 0 || target >= active.length) return current
      const reordered = [...active]
      ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
      return [...reordered, ...archived]
    })
  }

  async function addAccount(event) {
    event.preventDefault()
    if (accountCreating.current) return
    accountCreating.current = true
    try {
    let openingBalance
    try {
      openingBalance = parseFinancialAmount(newAccountOpeningBalance || '0', 'Opening balance', { signed: true })
      if (!newAccountName.trim()) throw new Error('Enter an account name.')
    } catch (error) { setInputError(error.message); return }
    setInputError('')

    const id = nextAccountId.current++
    const saved = await updateAccounts(current => {
      const next = [...current, {
        id,
        name: newAccountName.trim(),
        type: newAccountType,
        openingBalance,
        openingDate: todayDate,
        color: newAccountColor,
        defaultCleared: newAccountDefaultCleared,
        archived: false
      }]
      return newAccountIsMain ? setMainAccount(next, id) : next
    })
    if (!saved) return
    setNewAccountIsMain(false)
    setNewAccountName('')
    setNewAccountOpeningBalance('')
    setShowAddAccount(false)
    } finally {
      accountCreating.current = false
    }
  }

  async function deleteAccount(id) {
    if (indexedSession) {
      try {
        await accountWrites.current
        await indexedSession.transaction(draft => {
          const current = loadSavedAccountData(draft)
          if (!current || JSON.stringify(current.accounts) !== JSON.stringify(optimisticAccounts.current)
            || JSON.stringify(current.transactions) !== JSON.stringify(transactions)) {
            throw new Error('Accounts or transactions changed. Reopen them before deleting.')
          }
          const accountTransactions = current.transactions.filter(item => item.accountId === id)
          const bills = draft.getItem(BILL_STORAGE_KEY) === null ? { bills: [], incomes: [] } : loadBillData([], draft)
          const debts = loadDebts(draft)
          if (accountTransactions.some(item => item.transferId || item.isTransfer || item.type === 'transfer' || item.linkedDebtId != null
            || item.linkedDebtPaymentId != null || item.linkedOccurrenceId || item.linkedBillOccurrenceId
            || item.linkedIncomeOccurrenceId
            || debts.some(debt => debt.paymentHistory.some(payment => payment.transactionId === item.id))
            || [...bills.bills, ...bills.incomes].some(schedule =>
              schedule.paymentHistory?.some(payment => payment.transactionId === item.id)))
            || debts.some(debt => debt.accountId === id)
            || [...bills.bills, ...bills.incomes].some(schedule => schedule.accountId === id)) {
            throw new Error('This account has linked financial records. Resolve those links before deleting it.')
          }
          saveAccountData(current.accounts.filter(item => item.id !== id),
            current.transactions.filter(item => item.accountId !== id), draft)
        })
        setInputError('')
      } catch (error) {
        setInputError(error.message)
      }
      return
    }
    const nextAccounts = accounts.filter(item => item.id !== id)
    const nextTransactions = transactions.filter(item => item.accountId !== id)
    setAccounts(nextAccounts)
    setTransactions(nextTransactions)
    saveAccountData(nextAccounts, nextTransactions)
  }

  async function updateTransactionSort(sort) {
    try {
      if (indexedSession) await indexedSession.transaction(draft => draft.setItem('money-honey-transaction-sort', sort))
      else localStorage.setItem('money-honey-transaction-sort', sort)
      setTransactionSort(sort)
      setInputError('')
    } catch (error) {
      setInputError(error.message)
    }
  }

  async function toggleCleared(id) {
    const transaction = transactions.find(item => item.id === id)
    if (!transaction) return
    try {
      if (indexedSession) {
        await indexedSession.transaction(draft => {
          const current = loadSavedAccountData(draft)?.transactions.find(item => item.id === id)
          if (!current || JSON.stringify(current) !== JSON.stringify(transaction)) {
            throw new Error('This transaction changed. Reopen it before editing.')
          }
          return setOccurrenceTransactionCleared(id, !transaction.cleared, draft)
        })
      } else {
        setOccurrenceTransactionCleared(id, !transaction.cleared)
      }
      setInputError('')
    } catch (error) {
      setInputError(error.message)
    }
  }

  async function updateDate(id, date) {
    if (!date) return
    const transaction = transactions.find(item => item.id === id)
    if (!transaction || transaction.date === date) return
    try {
      const update = draft => {
        const current = loadSavedAccountData(draft)
        const saved = current?.transactions.find(item => item.id === id)
        if (!saved || JSON.stringify(saved) !== JSON.stringify(transaction)) {
          throw new Error('This transaction changed. Reopen it before editing.')
        }
        if (indexedSession && saved.transferId) {
          updateTransfer(id, JSON.stringify(transactions.filter(item => item.transferId === saved.transferId)),
            { amount: Math.abs(saved.amount), date }, draft)
          return
        }
        const updated = moveTransactionToDate(current.transactions, id, date, getNextTransactionSequence(current.transactions))
        saveAccountData(current.accounts, updated, draft)
        if (saved.linkedDebtPaymentId) {
          reconcileDebtPaymentForTransaction(id, draft, {
            originalTransactions: current.transactions
          })
        }
      }
      if (indexedSession) await indexedSession.transaction(update)
      else withFinancialTransaction(localStorage, update)
      setInputError('')
    } catch (error) {
      setInputError(error.message)
    }
  }

  function getRememberedCategory(name, flow) {
    try {
      return suggestRememberedCategory(name, flow, categoryConfig, readStorage)
    } catch (error) {
      setInputError(error.message)
      return null
    }
  }

  function openEditTransaction(transaction, duplicate = false) {
    let transferPair = null
    if (indexedSession && duplicate && transaction.transferId) {
      try {
        transferPair = getTransferPair(transactions, transaction)
      } catch (error) {
        setInputError(error.message)
        return
      }
    }
    editedTransactionSnapshot.current = duplicate ? null : JSON.stringify(
      transactions.find(item => item.id === transaction.id) ?? transaction
    )
    editedTransferSnapshot.current = !duplicate && transaction.transferId
      ? JSON.stringify(transactions.filter(item => item.transferId === transaction.transferId)) : null
    setEditingTransactionId(duplicate ? null : transaction.id)
    setIsDuplicating(duplicate)
    setTransactionAccountId(transferPair?.find(item => item.amount < 0)?.accountId ?? transaction.accountId)
    setDuplicateNotes(transaction.notes ?? '')
    if (duplicate) openedFromRequest.current = false
    setInputError('')
    setCategoryMemoryError('')
    setDeleteConfirmation(null)
    setNewName(transaction.name)
    setNewAmount(String(Math.abs(transaction.amount)))
    setNewDate(duplicate ? new Date().toLocaleDateString('en-CA') : transaction.date)
    setKind(indexedSession && duplicate && transaction.transferId ? 'transfer' : transaction.amount < 0 ? 'expense' : 'income')
    setTransferDestinationId(transferPair
      ? transferPair.find(item => item.amount > 0)?.accountId ?? null
      : null)
    const linkedDebt = debts.find(debt => debt.id === transaction.linkedDebtId)
      ?? debts.find(debt => debt.paymentHistory.some(payment => payment.transactionId === transaction.id && !payment.reversedAt))
    setLinkedDebtId(duplicate || !linkedDebt ? '' : String(linkedDebt.id))
    setInstallmentChoice('')
    setCategory(transaction.category ?? '')
    setCategoryType(getTransactionCategoryType(transaction, categoryConfig))
    setCategoryWasChosen(true)
    setIsAddTransactionOpen(true)
  }

  useEffect(() => {
    if (!editRequest) return
    const currentTransactions = loadSavedAccountData(readStorage)?.transactions || initialAccountData.transactions
    const target = currentTransactions.find(item =>
      String(item.id) === String(editRequest.transactionId) &&
      (editRequest.accountId == null || String(item.accountId) === String(editRequest.accountId)))
    if (target) {
      openedFromRequest.current = true
      setSelectedAccount(target.accountId)
      setScreen('register')
      openEditTransaction(target)
    } else {
      onEditFinished?.()
    }
    onEditConsumed?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest])


  function getTransactionAssociations(transaction, storage = readStorage) {
    const billData = storage.getItem(BILL_STORAGE_KEY) === null
      ? { bills: [], incomes: [] }
      : loadBillData([], storage)
    const debts = loadDebts(storage)
    return {
      bill: transaction.linkedOccurrenceType === 'bill'
        || transaction.linkedOccurrenceId?.startsWith('bill:')
        || transaction.linkedBillOccurrenceId != null
        || billData.bills.some(bill =>
          bill.paymentHistory?.some(entry => entry.transactionId === transaction.id)
        ),
      income: transaction.linkedOccurrenceType === 'income'
        || transaction.linkedOccurrenceId?.startsWith('income:')
        || transaction.linkedIncomeOccurrenceId != null
        || billData.incomes.some(income =>
          income.paymentHistory?.some(entry => entry.transactionId === transaction.id)
        ),
      debt: transaction.linkedDebtId != null
        || transaction.linkedDebtPaymentId != null
        || debts.some(debt =>
          debt.paymentHistory.some(payment => payment.transactionId === transaction.id)
        ),
      scheduledDebtPayment: Boolean(
        (transaction.linkedBillOccurrenceId ?? transaction.linkedOccurrenceId)?.startsWith('bill:')
        && debts.some(debt => debt.paymentHistory.some(payment =>
          payment.transactionId === transaction.id && payment.billOccurrenceId
        ))
      )
    }
  }

  function openDeleteConfirmation() {
    const transaction = transactions.find(item => item.id === editingTransactionId)
    if (!transaction) return
    setDeleteConfirmation({
      transaction,
      associations: getTransactionAssociations(transaction),
      clearedDebtPayment: Boolean(transaction.cleared && getTransactionAssociations(transaction).debt),
      transferSnapshot: transaction.transferId
        ? JSON.stringify(transactions.filter(item => item.transferId === transaction.transferId)) : null
    })
  }

  async function deleteTransaction() {
    if (!deleteConfirmation) return
    const { transaction, associations, transferSnapshot } = deleteConfirmation
    if (!transactions.some(item => item.id === transaction.id)) {
      setDeleteConfirmation(null)
      setIsAddTransactionOpen(false)
      return
    }

    try {
      const remove = draft => {
        const saved = loadSavedAccountData(draft)?.transactions.find(item => item.id === transaction.id)
        if (!saved || JSON.stringify(saved) !== JSON.stringify(transaction)) {
          throw new Error('This transaction changed. Reopen it before deleting.')
        }
        if (JSON.stringify(getTransactionAssociations(saved, draft)) !== JSON.stringify(associations)) {
          throw new Error("This transaction's financial links changed. Reopen it before deleting.")
        }
        const current = loadSavedAccountData(draft)
        if (indexedSession && saved.transferId) {
          deleteTransfer(saved.id, transferSnapshot, draft)
          return
        }
        if (indexedSession && !associations.bill && !associations.income && !associations.debt) {
          saveAccountData(current.accounts, current.transactions.filter(item => item.id !== transaction.id), draft)
        } else {
          deleteTransactionWithDebtAccounting(transaction.id, {
            returnBill: associations.scheduledDebtPayment && !transaction.cleared
          }, draft)
        }
      }
      if (indexedSession) await indexedSession.transaction(remove)
      else withFinancialTransaction(localStorage, remove)
    } catch (error) {
      setInputError(error.message)
      setDeleteConfirmation(null)
      return
    }
    setTransactions(current => current.filter(item =>
      indexedSession && transaction.transferId ? item.transferId !== transaction.transferId : item.id !== transaction.id))
    setDeleteConfirmation(null)
    setIsAddTransactionOpen(false)
    setEditingTransactionId(null)
  }

  async function addTransaction(event) {
    event.preventDefault()
    if (transactionSaving.current) return
    transactionSaving.current = true
    try {

    let amount
    try {
      amount = parseFinancialAmount(newAmount, 'Transaction amount', { signed: true })
      if (!newName.trim() || !newDate || amount === 0) throw new Error('Enter a name, date, and nonzero transaction amount.')
      if ((isDuplicating || isQuickAdd) && !accounts.some(item =>
        item.id === transactionAccountId && (!isQuickAdd || !item.archived))) {
        throw new Error('Choose an account for the transaction.')
      }
    } catch (error) { setInputError(error.message); return }
    let paymentChoice = null
    if (chooseInstallment) {
      const choice = installmentChoice || existingChoice || (exactMatches.length === 1 ? String(exactMatches[0].installmentNumber) : '')
      if (!choice) {
        setInputError('Choose an installment or designate this as an extra payment.')
        return
      }
      paymentChoice = choice === 'extra' ? { extraPayment: true } : { installmentNumber: Number(choice) }
    }
    setInputError('')
    setCategoryMemoryError('')

    let savedTransaction
    if (indexedSession && (editingTransfer || (editingTransactionId === null && kind === 'transfer'))) {
      try {
        if (editingTransfer) {
          await indexedSession.transaction(draft => updateTransfer(editingTransactionId, editedTransferSnapshot.current, {
            amount: Math.abs(amount), date: newDate, name: newName.trim()
          }, draft))
        } else {
          const fromAccountId = isDuplicating || isQuickAdd ? transactionAccountId : selectedAccount
          await indexedSession.transaction(draft => createTransfer({
            fromAccountId, toAccountId: transferDestinationId, amount: Math.abs(amount), date: newDate,
            name: newName.trim(), notes: isDuplicating ? duplicateNotes : '',
            cleared: isQuickAdd ? quickAddCleared : isDuplicating ? false : undefined
          }, draft))
          if (isDuplicating || isQuickAdd) setSelectedAccount(fromAccountId)
        }
        setNewName('')
        setNewAmount('')
        setEditingTransactionId(null)
        setIsDuplicating(false)
        setIsAddTransactionOpen(false)
      } catch (error) {
        setInputError(error.message)
      }
      return
    }
    if (editingTransactionId !== null) {
      const currentTransaction = transactions.find(item => item.id === editingTransactionId)
      if (!currentTransaction) return
      const currentDebt = debts.find(debt => debt.id === currentTransaction.linkedDebtId)
        ?? debts.find(debt => debt.paymentHistory.some(payment => payment.transactionId === currentTransaction.id && !payment.reversedAt))
      const currentDebtId = currentDebt ? String(currentDebt.id) : ''
      const nextDebtId = kind === 'expense' ? linkedDebtId : ''
      const changedDebtDetails = currentDebtId !== nextDebtId
        || currentTransaction.amount !== normalizeTransactionAmount(amount, kind)
        || currentTransaction.date !== newDate
        || (paymentChoice != null && installmentChoice !== '' && installmentChoice !== existingChoice)
      let confirmedPayoffDifference = false
      const payoffAmountChanged = currentTransaction.linkedDebtPayoffId != null
        && currentTransaction.amount !== normalizeTransactionAmount(amount, kind)
      if (payoffAmountChanged) {
        if (!window.confirm('Change the lender payoff amount and update its fee or credit breakdown?')) return
        confirmedPayoffDifference = true
      } else if (currentTransaction.cleared && currentTransaction.linkedDebtPaymentId && changedDebtDetails
        && !window.confirm('This cleared debt payment will be corrected in its payment history. Continue?')) {
        return
      }
      savedTransaction = {
        ...currentTransaction,
        name: newName.trim(),
        category,
        categoryType,
        amount: normalizeTransactionAmount(amount, kind)
      }
      try {
        const edit = draft => {
          const current = loadSavedAccountData(draft)
          const saved = current?.transactions.find(item => item.id === editingTransactionId)
          if (!saved || JSON.stringify(saved) !== editedTransactionSnapshot.current) {
            throw new Error('This transaction changed while you were editing it. Reopen it before saving.')
          }
          if (indexedSession) {
            const associations = getTransactionAssociations(saved, draft)
            const nextAmount = normalizeTransactionAmount(amount, kind)
            if ((associations.bill && nextAmount >= 0) || (associations.income && nextAmount <= 0)
              || (associations.bill && associations.debt && currentDebtId !== nextDebtId)) {
              throw new Error('This transaction is linked to a bill or income schedule. Its type and debt link cannot be changed here.')
            }
          }
          const sequence = saved.date === newDate ? saved.sequence : getNextTransactionSequence(current.transactions)
          const updated = current.transactions.map(item => item.id === editingTransactionId
            ? { ...item, sequence, name: newName.trim(), amount: normalizeTransactionAmount(amount, kind), date: newDate, category, categoryType }
            : item)
          saveAccountData(current.accounts, updated, draft)
          if (changedDebtDetails) {
            setDebtPaymentLinkForTransaction(
              editingTransactionId,
              nextDebtId === '' ? null : Number(nextDebtId),
              {
                ...(paymentChoice ?? (currentDebtId === nextDebtId
                  ? {}
                  : { extraPayment: !currentTransaction.linkedBillOccurrenceId && !currentTransaction.linkedOccurrenceId })),
                confirmedPayoffDifference,
                originalTransactions: current.transactions
              },
              draft
            )
          }
        }
        if (indexedSession) await indexedSession.transaction(edit)
        else withFinancialTransaction(localStorage, edit)
      } catch (error) {
        setInputError(error.message)
        return
      }
    } else {
      try {
        const create = draft => {
          const current = loadSavedAccountData(draft)
          const targetAccountId = isDuplicating || isQuickAdd ? transactionAccountId : selectedAccount
          const targetAccount = current?.accounts.find(item => item.id === targetAccountId && !item.archived)
          if (!targetAccount) throw new Error('The selected account is unavailable or archived.')
          const transaction = {
            id: current.transactions.reduce((max, item) => Math.max(max, item.id), 0) + 1,
            sequence: getNextTransactionSequence(current.transactions),
            accountId: targetAccountId,
            name: newName.trim(),
            amount: normalizeTransactionAmount(amount, kind),
            date: newDate,
            cleared: isQuickAdd ? quickAddCleared : isDuplicating ? false : targetAccount.defaultCleared,
            category: categoryWasChosen ? category : (category || getDefaultCategoryForFlow(kind === 'income' ? 'in' : 'out', categoryConfig)),
            categoryType,
            ...(isDuplicating && duplicateNotes ? { notes: duplicateNotes } : {})
          }
          saveAccountData(current.accounts, [...current.transactions, transaction], draft)
          if (kind === 'expense' && linkedDebtId !== '') {
            setDebtPaymentLinkForTransaction(transaction.id, Number(linkedDebtId), paymentChoice ?? { extraPayment: true }, draft)
          }
          return transaction
        }
        savedTransaction = indexedSession
          ? await indexedSession.transaction(create)
          : withFinancialTransaction(localStorage, create)
      } catch (error) {
        setInputError(error.message)
        return
      }
      if (isDuplicating || isQuickAdd) setSelectedAccount(transactionAccountId)
    }

    const activeCategoryTypes = kind === 'income'
      ? ['income', 'expense']
      : ['expense']
    if (savedTransaction.name.trim() && savedTransaction.category?.trim()
      && activeCategoryTypes.includes(savedTransaction.categoryType)
      && (savedTransaction.categoryType !== 'expense' || savedTransaction.category !== 'Debt Payments'
        || kind === 'expense')) {
      try {
        const remember = draft => rememberPayeeCategory(
          savedTransaction.name, kind, savedTransaction.category, savedTransaction.categoryType, draft
        )
        if (indexedSession) await indexedSession.transaction(remember)
        else remember(localStorage)
      } catch (error) {
        setCategoryMemoryError(`Transaction saved, but its payee category could not be remembered: ${error.message}`)
      }
    }

    setNewName('')
    setNewAmount('')
    setEditingTransactionId(null)
    setIsDuplicating(false)
    setIsAddTransactionOpen(false)
    } finally {
      transactionSaving.current = false
    }
  }

  const card = {
    background: '#FFFFFF',
    padding: 16,
    borderRadius: 16,
    marginBottom: 12,
    boxShadow: '0 3px 14px #76552212'
  }

  const field = {
    padding: 10,
    borderRadius: 10,
    border: '1px solid #E9D6B7',
    minWidth: 0
  }

  if (screen === 'overview') {
    return (
      <main className="accounts-overview" style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
        {inputError && <p role="alert">{inputError}</p>}
        <div className="page-heading-row page-title-row" style={{
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18
        }}>
          <ResponsiveText style={{
            margin: 0,
            fontFamily: 'Georgia, serif',
            fontStyle: 'italic',
            color: '#B87522'
          }}>
            Accounts
          </ResponsiveText>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              aria-label="Manage accounts"
              title="Manage Accounts"
              onClick={() => setScreen('manage')}
              style={{
                width: 40,
                height: 40,
                border: '1px solid #E9D6B7',
                borderRadius: 12,
                background: '#FFFFFF',
                color: '#79502A',
                fontSize: 18,
                cursor: 'pointer'
              }}
            >
              ✎
            </button>
            <button
              type="button"
              aria-label="Add account"
              className="theme-primary-action theme-add-button"
              title="Add Account"
              onClick={() => setShowAddAccount(current => !current)}
            >
              +
            </button>
          </div>
        </div>

        {showAddAccount && (
          <section style={card}>
            <h2 style={{ marginTop: 0 }}>Add Account</h2>
            <form onSubmit={addAccount} style={{ display: 'grid', gap: 10 }}>
              <input
                aria-label="Account name"
                placeholder="Account name"
                value={newAccountName}
                onChange={event => setNewAccountName(event.target.value)}
                style={field}
                required
              />
              <select
                aria-label="Account type"
                value={newAccountType}
                onChange={event => setNewAccountType(event.target.value)}
                style={field}
              >
                {['Checking', 'Savings', 'Cash', 'Credit Card', 'Investment', 'Other'].map(type => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 6 }}>
                <FinancialInput
                  signed
                  inputMode="decimal"
                  step="0.01"
                  aria-label="Opening balance"
                  placeholder="Opening balance"
                  value={newAccountOpeningBalance}
                  onChange={event => setNewAccountOpeningBalance(event.target.value)}
                  style={field}
                />
                <button type="button" aria-label="Toggle opening balance sign" onClick={() =>
                  setNewAccountOpeningBalance(value => value.startsWith('-') ? value.slice(1) : `-${value || '0'}`)
                } style={{ ...field, width: 'auto', flexShrink: 0 }}>+/-</button>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                Account color
                <input
                  type="color"
                  aria-label="Account color"
                  value={newAccountColor}
                  onChange={event => setNewAccountColor(event.target.value)}
                  style={{ width: 48, height: 34, border: 'none', background: 'transparent' }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={newAccountDefaultCleared}
                  onChange={event => setNewAccountDefaultCleared(event.target.checked)}
                />
                New transactions are cleared by default
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={newAccountIsMain}
                  onChange={event => setNewAccountIsMain(event.target.checked)}
                />
                Set as Main Account
              </label>
              <button type="submit" className="theme-primary-action" style={{
                background: '#B87522',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: 12,
                padding: 12,
                fontWeight: 'bold'
              }}>
                Create Account
              </button>
            </form>
          </section>
        )}


        {activeAccounts.length === 0 && (
          <section style={card}>No active accounts. Add or restore an account to get started.</section>
        )}

        {activeAccounts.map(item => {
          const totals = calculateAccountBalances(
            item.openingBalance,
            transactions.filter(transaction => transaction.accountId === item.id),
            'asc',
            item.openingDate
          )
          return (
            <button
              key={item.id}
              type="button"
              className="account-overview-card"
              data-account-id={item.id}
              aria-label={`${item.name}, ${item.type}, Balance ${money(totals.balance)}, Available ${money(totals.available)}`}
              onClick={() => openRegister(item.id)}
              style={{ borderLeft: `5px solid ${item.color}` }}
            >
              <span className="account-overview-identity">
                <strong className="account-overview-name" title={item.name}>{item.name}</strong>
                <span className="account-overview-type">
                  {item.type}
                  {item.id === mainAccountId && <span className="account-overview-main"> · Main</span>}
                </span>
              </span>
              <span className="account-overview-totals">
                <strong className="account-overview-balance">{money(totals.balance)}</strong>
                <span className="account-overview-available">Available {money(totals.available)}</span>
              </span>
            </button>
          )
        })}
      </main>
    )
  }

  if (screen === 'manage') {
    return (
      <main data-financial-draft style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
        {inputError && <p role="alert">{inputError}</p>}
        <div className="page-heading-row page-title-row" style={{
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18
        }}>
          <ResponsiveText style={{
            margin: 0,
            fontFamily: 'Georgia, serif',
            fontStyle: 'italic',
            color: '#B87522'
          }}>
            Manage Accounts
          </ResponsiveText>
          <button type="button" onClick={() => setScreen('overview')} style={{
            ...field,
            background: '#FFFFFF',
            color: '#79502A',
            cursor: 'pointer'
          }}>
            Done
          </button>
        </div>

        {accounts.map(item => {
          const activeIndex = activeAccounts.findIndex(accountItem => accountItem.id === item.id)
          return (
          <section key={item.id} style={{ ...card, padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <strong>{item.archived ? 'Archived Account' : item.name}</strong>
              {!item.archived && (
                <span>
                  <button
                    type="button"
                    aria-label={`Move ${item.name} up`}
                    onClick={() => reorderAccount(item.id, -1)}
                    disabled={activeIndex === 0}
                    style={{ ...field, padding: '4px 8px', marginRight: 4, cursor: 'pointer' }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.name} down`}
                    onClick={() => reorderAccount(item.id, 1)}
                    disabled={activeIndex === activeAccounts.length - 1}
                    style={{ ...field, padding: '4px 8px', cursor: 'pointer' }}
                  >
                    ↓
                  </button>
                </span>
              )}
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
              gap: 10,
              marginTop: 12
            }}>
              <label style={{ fontSize: 12, color: '#79502A' }}>
                Name
                <input
                  aria-label={`Name for ${item.name}`}
                  value={item.name}
                  onChange={event => updateAccount(item.id, { name: event.target.value })}
                  style={{ ...field, display: 'block', width: '100%', marginTop: 4 }}
                />
              </label>
              <label style={{ fontSize: 12, color: '#79502A' }}>
                Type
                <select
                  aria-label={`Type for ${item.name}`}
                  value={item.type}
                  onChange={event => updateAccount(item.id, { type: event.target.value })}
                  style={{ ...field, display: 'block', width: '100%', marginTop: 4 }}
                >
                  {['Checking', 'Savings', 'Cash', 'Credit Card', 'Investment', 'Other'].map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: 12, color: '#79502A' }}>
                Opening balance
                <span style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <FinancialInput
                    signed
                    inputMode="decimal"
                    step="0.01"
                    aria-label={`Opening balance for ${item.name}`}
                    value={openingDrafts[item.id] ?? item.openingBalance}
                    onChange={event => {
                      const text = event.target.value
                      setOpeningDrafts({ ...openingDrafts, [item.id]: text })
                      if (event.currentTarget.validity.valid && text.trim()) {
                        updateAccount(item.id, { openingBalance: parseFinancialAmount(text, 'Opening balance', { signed: true }) })
                        setInputError('')
                      }
                    }}
                    onBlur={event => {
                      try {
                        const value = parseFinancialAmount(event.target.value, 'Opening balance', { signed: true })
                        updateAccount(item.id, { openingBalance: value })
                        setOpeningDrafts(current => { const next = { ...current }; delete next[item.id]; return next })
                        setInputError('')
                      } catch (error) { setInputError(error.message) }
                    }}
                    style={{ ...field, display: 'block', width: '100%' }}
                  />
                  <button type="button" aria-label={`Toggle opening balance sign for ${item.name}`} onClick={() =>
                    updateAccount(item.id, { openingBalance: -item.openingBalance })
                  } style={{ ...field, width: 'auto', flexShrink: 0 }}>+/-</button>
                </span>
              </label>
              <label style={{ fontSize: 12, color: '#79502A' }}>
                Reference date
                <input
                  type="date"
                  aria-label={`Reference date for ${item.name}`}
                  value={item.openingDate}
                  onChange={event => updateAccount(item.id, { openingDate: event.target.value })}
                  style={{ ...field, display: 'block', width: '100%', marginTop: 4 }}
                />
              </label>
              <label style={{ fontSize: 12, color: '#79502A' }}>
                Account color
                <input
                  type="color"
                  aria-label={`Color for ${item.name}`}
                  value={item.color}
                  onChange={event => updateAccount(item.id, { color: event.target.value })}
                  style={{ display: 'block', width: 48, height: 34, marginTop: 4, border: 'none', background: 'transparent' }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={item.defaultCleared}
                  onChange={event => updateAccount(item.id, { defaultCleared: event.target.checked })}
                />
                Cleared by default
              </label>
              {!item.archived && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    aria-label={`Set ${item.name} as Main Account`}
                    checked={item.id === mainAccountId}
                    onChange={event => updateAccounts(current => setMainAccount(current, event.target.checked ? item.id : null))}
                  />
                  Set as Main Account
                </label>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              {item.archived ? (
                <button type="button" onClick={() => updateAccount(item.id, { archived: false })} style={field}>
                  Restore
                </button>
              ) : (
                <button type="button" onClick={() => updateAccounts(current => current.map(account => {
                  if (account.id !== item.id) return account
                  const archived = { ...account, archived: true }
                  delete archived.isMain
                  return archived
                }))} style={field}>
                  Archive
                </button>
              )}
              <button
                type="button"
                className="theme-danger-action"
                onClick={() => {
                  if (window.confirm(`Permanently delete ${item.name} and its transactions?`)) {
                    deleteAccount(item.id)
                  }
                }}
                style={{ ...field, color: '#9B463E' }}
              >
                Delete
              </button>
            </div>
          </section>
          )
        })}
      </main>
    )
  }

  return (
    <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: 210 }}>
      {indexedSession && inputError && <p role="alert">{inputError}</p>}
      {categoryMemoryError && <p role="alert">{categoryMemoryError}</p>}
      <PageHeader backLabel="Accounts" onBack={() => setScreen('overview')}>
        {account?.name ?? 'Accounts'}
      </PageHeader>

      <section className="account-summary-card" aria-label="Account balances" style={{ ...card, background: '#F5D6A5', padding: 14 }}>
        <div className="account-balance-summary">
          <div className="account-summary-item">
            <p style={{ margin: 0, fontSize: 10, fontWeight: 'bold', letterSpacing: 0.5 }}>
              BALANCE
            </p>
            <ResponsiveText as="strong" className="account-summary-value">
              {money(balance)}
            </ResponsiveText>
          </div>
          <div className="account-summary-item">
            <p style={{ margin: 0, fontSize: 10, fontWeight: 'bold', letterSpacing: 0.5 }}>
              AVAILABLE
            </p>
            <ResponsiveText as="strong" className="account-summary-value">
              {money(available)}
            </ResponsiveText>
          </div>
          <div className="account-summary-item">
            <p style={{ margin: 0, fontSize: 10, fontWeight: 'bold', letterSpacing: 0.5 }}>
              UNCLEARED
            </p>
            <ResponsiveText as="strong" className="account-summary-value" style={{
              color: unclearedBalance > 0 ? '#21834B' : unclearedBalance < 0 ? '#9B463E' : '#573B20'
            }}>
              {money(Math.abs(unclearedBalance))}
            </ResponsiveText>
            <span style={{
              display: 'block',
              marginTop: 3,
              color: '#79502A',
              fontSize: 10
            }}>
              {unclearedBalance > 0 ? 'Coming in' : unclearedBalance < 0 ? 'Going out' : 'No net amount'}
            </span>
          </div>
        </div>
      </section>

      <section className="account-transactions" style={{ ...card }}>
        <div className="page-heading-row" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 4
        }}>
          <ResponsiveText as="h2" className="account-transactions-title" style={{ margin: 0 }}>Transactions</ResponsiveText>
          <select
            aria-label="Transaction sorting order"
            value={transactionSort}
            onChange={event => updateTransactionSort(event.target.value)}
            style={{
              ...field,
              width: 'auto',
              maxWidth: '60%',
              padding: '6px 8px',
              fontSize: 12,
              background: '#FFFFFF'
            }}
          >
            <option value="desc">Newest First ↓</option>
            <option value="asc">Oldest First ↑</option>
          </select>
        </div>
        {rows.map(item => (
          <div
            key={item.id}
            className={`account-transaction-row${item.cleared ? ' account-transaction-row-cleared' : ' account-transaction-row-uncleared'}`}
            data-transaction-id={item.id}
            data-transaction-sequence={item.sequence}
            role="group"
            tabIndex={0}
            aria-label={`Transaction row: ${item.name}`}
            onClick={() => openEditTransaction(item)}
            onKeyDown={event => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                openEditTransaction(item)
              }
            }}
            style={{
              display: 'grid',
              gridTemplateColumns: '24px minmax(0, 1.15fr) minmax(0, 1fr)',
              alignItems: 'center',
              columnGap: 6,
              padding: '2px 0',
              borderBottom: '1px solid #EEE5D9',
              cursor: 'pointer'
            }}
          >
            <button
              type="button"
              aria-label={item.cleared ? 'Mark pending' : 'Mark cleared'}
              aria-pressed={item.cleared}
              onClick={event => {
                event.stopPropagation()
                toggleCleared(item.id)
              }}
              style={{
                width: 24,
                height: 24,
                display: 'grid',
                placeItems: 'center',
                border: 'none',
                borderRadius: '50%',
                padding: 0,
                cursor: 'pointer',
                background: 'transparent',
                color: item.cleared ? '#21834B' : '#9B948B',
                fontSize: 15,
                fontWeight: 'bold',
                lineHeight: 1
              }}
            >
              {item.cleared ? '✓' : '○'}
            </button>

            <div style={{
              minWidth: 0,
              justifySelf: 'stretch',
              textAlign: 'left'
            }}>
              <strong className="account-transaction-name" title={item.name} style={{
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                textAlign: 'left',
                fontSize: 14,
                lineHeight: 1.1
              }}>
                {item.name}
              </strong>
              <span className="account-transaction-date">
                <ResponsiveText as="time" dateTime={item.date} aria-hidden="true">
                  {new Date(`${item.date}T00:00:00Z`).toLocaleDateString('en-US', {
                    month: 'numeric', day: 'numeric', year: 'numeric', timeZone: 'UTC'
                  })}
                </ResponsiveText>
                <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <path d="M16 3v4M8 3v4M3 11h18" />
                </svg>
                <input
                  type="date"
                  aria-label={`Date for ${item.name}`}
                  value={item.date}
                  onClick={event => event.stopPropagation()}
                  onKeyDown={event => event.stopPropagation()}
                  onChange={event => updateDate(item.id, event.target.value)}
                />
              </span>
            </div>

            <div style={{
              minWidth: 0,
              justifySelf: 'stretch',
              textAlign: 'right',
              fontVariantNumeric: 'tabular-nums'
            }}>
              <ResponsiveText as="strong" className={`account-transaction-amount${incomeTransactionIds.has(item.id) ? ' account-transaction-income' : ''}`} style={{
                display: 'block',
                color: 'var(--theme-text, #493320)',
                textAlign: 'right',
                whiteSpace: 'nowrap',
                lineHeight: 1.1
              }}>
                {money(item.amount)}
              </ResponsiveText>
              <ResponsiveText as="span" className="account-transaction-running" style={{
                display: 'block',
                marginTop: 1,
                color: '#79502A',
                textAlign: 'right',
                whiteSpace: 'nowrap',
                lineHeight: 1.1
              }}>
                {money(item.runningBalance)}
              </ResponsiveText>
            </div>
          </div>
        ))}
      </section>

      <button
        type="button"
        aria-label="Add transaction"
        className="theme-primary-action theme-add-button theme-floating-add theme-add-fixed account-add-fixed"
        title="Add Transaction"
        onClick={() => {
          setEditingTransactionId(null)
          setIsDuplicating(false)
          setInputError('')
          setCategoryMemoryError('')
          setDeleteConfirmation(null)
          setNewName('')
          setNewAmount('')
          setNewDate(todayDate)
          setKind('expense')
          setTransferDestinationId(null)
          setLinkedDebtId('')
          setInstallmentChoice('')
          setCategoryType('expense')
          setCategory(getDefaultCategoryForFlow('out', categoryConfig))
          setCategoryWasChosen(false)
          setIsAddTransactionOpen(true)
        }}
      >
        +
      </button>

      {isAddTransactionOpen && (
        <div
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setDeleteConfirmation(null)
              setIsAddTransactionOpen(false)
            }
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
            aria-labelledby="add-transaction-title"
            style={{
              boxSizing: 'border-box',
              width: '100%',
              maxWidth: 460,
              maxHeight: '85dvh',
              overflowY: 'auto',
              padding: 20,
              borderRadius: '20px 20px 16px 16px',
              background: '#FFF8ED',
              boxShadow: '0 8px 30px #33231233'
            }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14
            }}>
              <h2 id="add-transaction-title" style={{ margin: 0, color: '#79502A' }}>
                {isDuplicating ? 'Duplicate Transaction' : editingTransactionId === null ? 'Add Transaction' : 'Edit Transaction'}
              </h2>
              <button
                type="button"
                aria-label={editingTransactionId === null ? 'Close add transaction' : 'Close edit transaction'}
                onClick={() => {
                  setDeleteConfirmation(null)
                  setIsAddTransactionOpen(false)
                }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#79502A',
                  fontSize: 24,
                  cursor: 'pointer'
                }}
              >
                ×
              </button>
            </div>
            <form onSubmit={addTransaction} style={{ display: 'grid', gap: 10 }}>
              {inputError && <p role="alert">{inputError}</p>}
              {(isDuplicating || isQuickAdd) && (
                <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                  Account
                  <select
                    aria-label="Transaction account"
                    value={transactionAccountId ?? ''}
                    onChange={event => setTransactionAccountId(accounts.find(item => String(item.id) === event.target.value)?.id ?? null)}
                    style={field}
                  >
                    {isQuickAdd && <option value="">Choose an account</option>}
                    {accounts.filter(item => !item.archived || (!isQuickAdd && item.id === selectedAccount)).map(item => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <select
                aria-label="Transaction type"
                value={kind}
                disabled={editingTransfer}
                onChange={event => {
                  const nextKind = event.target.value
                  setKind(nextKind)
                  if (nextKind !== 'expense') setLinkedDebtId('')
                  const remembered = nextKind === 'transfer' ? null : getRememberedCategory(newName, nextKind)
                  const historical = suggestTransactionCategory(categoryTransactions, newName, nextKind, customCategories, builtInNames, disabledBuiltIns)
                  setCategoryType(remembered?.categoryType ?? nextKind)
                  setCategory(remembered?.category ?? (historical
                    || getDefaultCategoryForFlow(nextKind === 'income' ? 'in' : 'out', categoryConfig)))
                  setCategoryWasChosen(false)
                }}
                style={field}
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
                {indexedSession && editingTransactionId === null && <option value="transfer">Transfer</option>}
              </select>
              {indexedSession && kind === 'transfer' && editingTransactionId === null && (
                <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                  Transfer to
                  <select aria-label="Transfer to account" value={transferDestinationId ?? ''}
                    onChange={event => setTransferDestinationId(accounts.find(item => String(item.id) === event.target.value)?.id ?? null)} style={field}>
                    <option value="">Choose an account</option>
                    {accounts.filter(item => !item.archived && item.id !== (isDuplicating || isQuickAdd ? transactionAccountId : selectedAccount))
                      .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
              )}
              {editingTransfer && <p>Changing the amount or date updates both sides of this transfer.</p>}
              <PayeeAutocomplete
                storage={readStorage}
                indexedSession={indexedSession}
                value={newName}
                onSelect={name => {
                  setNewName(name)
                  if (categoryWasChosen || kind === 'transfer' || editingTransfer) return
                  const remembered = getRememberedCategory(name, kind)
                  const historical = suggestTransactionCategory(categoryTransactions, name, kind, customCategories, builtInNames, disabledBuiltIns)
                  if (remembered) {
                    setCategory(remembered.category)
                    setCategoryType(remembered.categoryType)
                  } else if (historical) {
                    setCategory(historical)
                    setCategoryType(kind)
                  }
                }}
                onChange={event => setNewName(event.target.value)}
                style={field}
              />
              <FinancialInput
                signed
                inputMode="decimal"
                step="0.01"
                placeholder="Amount"
                aria-label="Amount"
                value={newAmount}
                onChange={event => setNewAmount(event.target.value)}
                style={field}
              />
              <input
                type="date"
                aria-label="Transaction date"
                value={newDate}
                onChange={event => setNewDate(event.target.value)}
                style={field}
              />
              {kind === 'expense' && !editingTransfer && (
                <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                  Link to Debt
                  <select
                    aria-label="Link to Debt"
                    value={linkedDebtId}
                    disabled={Boolean(editingTransaction?.linkedBillOccurrenceId)}
                    onChange={event => { setLinkedDebtId(event.target.value); setInstallmentChoice('') }}
                    style={field}
                  >
                    <option value="">No debt</option>
                    {debtOptions.map(debt => (
                      <option key={debt.id} value={debt.id}>{debt.name}{debt.archived ? ' (Archived)' : ''}</option>
                    ))}
                  </select>
                </label>
              )}
              {chooseInstallment && (
                <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                  Apply to
                  <select aria-label="Debt installment" value={installmentChoice || existingChoice || (exactMatches.length === 1 ? String(exactMatches[0].installmentNumber) : '')}
                    onChange={event => setInstallmentChoice(event.target.value)} style={field}>
                    <option value="">Choose an installment or extra payment</option>
                    {installmentOptions.map(row => <option key={row.installmentNumber} value={row.installmentNumber}>
                      Installment {row.installmentNumber} · {row.dueDate} · {money(row.amount)}
                    </option>)}
                    <option value="extra">Extra payment</option>
                  </select>
                </label>
              )}
              {kind !== 'transfer' && !editingTransfer && <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 12 }}>
                Category
                <select
                  aria-label="Transaction category"
                  value={kind === 'income' && category ? JSON.stringify([categoryType, category]) : category}
                  onChange={event => {
                    if (kind === 'income' && event.target.value) {
                      const [type, name] = JSON.parse(event.target.value)
                      setCategoryType(type)
                      setCategory(name)
                    } else {
                      setCategory(event.target.value)
                      setCategoryType(kind)
                    }
                    setCategoryWasChosen(true)
                  }}
                  style={field}
                >
                  <option value="">Uncategorized</option>
                  {(editingTransactionId !== null || isDuplicating) && category !== ''
                    && !(kind === 'income' && categoryType === 'expense' ? refundOptions : categoryOptions).includes(category) && (
                    <option value={kind === 'income' ? JSON.stringify([categoryType, category]) : category}>{category} (not an active category)</option>
                  )}
                  {kind === 'income' ? (
                    <>
                      <optgroup label="Income">
                        {categoryOptions.map(item => <option key={item} value={JSON.stringify(['income', item])}>{item}</option>)}
                      </optgroup>
                      <optgroup label="Refund of an expense">
                        {refundOptions.map(item => <option key={`refund-${item}`} value={JSON.stringify(['expense', item])}>{item}</option>)}
                      </optgroup>
                    </>
                  ) : categoryOptions.map(item => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>}
              {isDuplicating && (
                <input
                  aria-label="Transaction notes"
                  placeholder="Optional notes"
                  value={duplicateNotes}
                  onChange={event => setDuplicateNotes(event.target.value)}
                  style={field}
                />
              )}
              {isQuickAdd && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    aria-label="Transaction cleared"
                    checked={quickAddCleared}
                    onChange={event => setQuickAddCleared(event.target.checked)}
                  />
                  {quickAddCleared ? 'Cleared' : 'Uncleared'}
                </label>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteConfirmation(null)
                    setIsAddTransactionOpen(false)
                  }}
                  style={{
                    background: '#FFFFFF',
                    color: '#79502A',
                    border: '1px solid #E9D6B7',
                    borderRadius: 12,
                    padding: 12,
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="theme-primary-action" style={{
                  background: '#B87522',
                  color: 'white',
                  border: 'none',
                  borderRadius: 12,
                  padding: 12,
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}>
                  {editingTransactionId === null ? 'Add Transaction' : 'Save Transaction'}
                </button>
              </div>
              {editingTransactionId !== null && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      const transaction = transactions.find(item => item.id === editingTransactionId)
                      if (!transaction) {
                        setInputError('The original transaction is no longer available.')
                        return
                      }
                      openEditTransaction(transaction, true)
                    }}
                    style={{ ...field, background: '#FFFFFF', color: '#79502A', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    aria-label="Delete Transaction"
                    onClick={openDeleteConfirmation}
                    style={{
                      justifySelf: 'start',
                      border: 'none',
                      padding: '4px 2px',
                      background: 'transparent',
                      color: '#9B463E',
                      fontSize: 11,
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    Delete Transaction
                  </button>
                </div>
              )}
            </form>
          </section>
        </div>
      )}
      {deleteConfirmation && (
        <div
          onMouseDown={event => {
            if (event.target === event.currentTarget) setDeleteConfirmation(null)
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 31,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            background: '#33231266'
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-transaction-title"
            style={{
              boxSizing: 'border-box',
              width: '100%',
              maxWidth: 380,
              padding: 20,
              borderRadius: 18,
              background: '#FFF8ED',
              boxShadow: '0 8px 30px #33231233'
            }}
          >
            <h2 id="delete-transaction-title" style={{ margin: '0 0 10px', color: '#79502A', fontSize: 18 }}>
              Delete Transaction?
            </h2>
            <p style={{ margin: '0 0 8px', color: '#493320', fontSize: 13 }}>
              Delete <strong>{deleteConfirmation.transaction.name}</strong> ({money(deleteConfirmation.transaction.amount)})?
            </p>
            {indexedSession && deleteConfirmation.transaction.transferId && (
              <p>Both sides of this transfer will be deleted.</p>
            )}
            {deleteConfirmation.associations.scheduledDebtPayment && !deleteConfirmation.transaction.cleared ? (
              <p style={{ margin: '0 0 14px', color: '#9B463E', fontSize: 12 }}>
                This payment is still uncleared. Deleting it will return the scheduled Bill to its original unpaid due date and remove the provisional payment entry. No reversed payment will be recorded.
              </p>
            ) : deleteConfirmation.clearedDebtPayment ? (
              <p style={{ margin: '0 0 14px', color: '#9B463E', fontSize: 12 }}>
                This payment has cleared. Deleting it will restore the debt balance and retain a reversal correction in payment history. The completed Bill occurrence will remain recorded.
              </p>
            ) : (deleteConfirmation.associations.bill
              || deleteConfirmation.associations.income
              || deleteConfirmation.associations.debt) && (
              <p style={{ margin: '0 0 14px', color: '#9B463E', fontSize: 12 }}>
                This transaction is linked to
                {deleteConfirmation.associations.bill ? ' a bill payment' : ''}
                {deleteConfirmation.associations.bill && deleteConfirmation.associations.income ? ' and' : ''}
                {deleteConfirmation.associations.income ? ' an income receipt' : ''}
                {(deleteConfirmation.associations.bill || deleteConfirmation.associations.income)
                  && deleteConfirmation.associations.debt ? ' and' : ''}
                {deleteConfirmation.associations.debt ? ' a debt payment' : ''}.
                {!deleteConfirmation.transaction.cleared && deleteConfirmation.associations.bill && ' The bill occurrence will return to Unpaid.'}
                {!deleteConfirmation.transaction.cleared && deleteConfirmation.associations.income && ' The income occurrence will return to Not Received.'}
                {deleteConfirmation.associations.debt && !deleteConfirmation.transaction.cleared && ' Its provisional payment entry and balance adjustment will be removed.'}
                {deleteConfirmation.associations.debt && deleteConfirmation.transaction.cleared && ' Its balance correction will remain in payment history.'}
              </p>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="theme-secondary-action"
                onClick={() => setDeleteConfirmation(null)}
                style={{
                  background: '#FFFFFF',
                  color: '#79502A',
                  border: '1px solid #E9D6B7',
                  borderRadius: 12,
                  padding: 11,
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="theme-danger-action"
                onClick={deleteTransaction}
                style={{
                  background: '#9B463E',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 12,
                  padding: 11,
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                {deleteConfirmation.associations.scheduledDebtPayment && !deleteConfirmation.transaction.cleared
                  ? 'Delete & Return to Bills'
                  : deleteConfirmation.clearedDebtPayment ? 'Delete & Correct History' : 'Delete'}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
