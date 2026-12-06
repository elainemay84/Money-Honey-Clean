import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withFinancialTransaction } from './financialTransaction.js'

function makeStorage() {
  const values = new Map([
    ['money-honey-account-data', JSON.stringify({ version: 1, accounts: [], transactions: [] })],
    ['money-honey-bills', JSON.stringify({ version: 1, bills: [], incomes: [] })],
    ['money-honey-debts', JSON.stringify({ version: 1, debts: [] })]
  ])
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }
}

const nextValues = {
  'money-honey-account-data': JSON.stringify({ version: 1, accounts: [{ id: 1 }], transactions: [] }),
  'money-honey-bills': JSON.stringify({ version: 1, bills: [{ id: 1 }], incomes: [] }),
  'money-honey-debts': JSON.stringify({ version: 1, debts: [{ id: 1, name: 'Loan', startingBalance: 10, currentBalance: 10, paymentHistory: [] }] })
}

test('validation failure and a failed later write leave all financial keys unchanged', () => {
  for (const failAt of ['validation', 'money-honey-bills', 'money-honey-debts']) {
    const storage = makeStorage()
    const keys = ['money-honey-account-data', 'money-honey-bills', 'money-honey-debts']
    const before = keys.map(key => storage.getItem(key))
    let failed = false
    const write = storage.setItem
    storage.setItem = (key, value) => {
      if (!failed && key === failAt) {
        failed = true
        throw new Error('simulated storage failure')
      }
      write(key, value)
    }
    assert.throws(() => withFinancialTransaction(storage, draft => {
      for (const key of keys) draft.setItem(key, nextValues[key])
      if (failAt === 'validation') draft.setItem('money-honey-bills', '{"version":1,"bills":[],"incomes":{}}')
    }))
    assert.deepEqual(keys.map(key => storage.getItem(key)), before)
  }
})

test('a concurrent change aborts the staged write without overwriting the newer data', () => {
  const storage = makeStorage()
  const beforeDebt = storage.getItem('money-honey-debts')
  const newerBills = nextValues['money-honey-bills']
  assert.throws(() => withFinancialTransaction(storage, draft => {
    draft.setItem('money-honey-debts', nextValues['money-honey-debts'])
    storage.setItem('money-honey-bills', newerBills)
  }), /changed while saving/)
  assert.equal(storage.getItem('money-honey-debts'), beforeDebt)
  assert.equal(storage.getItem('money-honey-bills'), newerBills)
})
