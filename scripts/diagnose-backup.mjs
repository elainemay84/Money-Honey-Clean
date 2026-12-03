// Read-only Money Honey backup diagnostic. Files are only read; nothing is written anywhere.
//
//   node scripts/diagnose-backup.mjs <backup.json>                       Simulate import → save → reload of one backup.
//   node scripts/diagnose-backup.mjs <original.json> <re-exported.json>  Compare an original backup with a later export.
//   Add --target 1379.76 to look for money-in transactions that add up to a specific missing amount.
import { readFileSync } from 'node:fs'
import {
  compareBackupFiles,
  describeBalanceExclusions,
  diagnoseBackupRoundTrip,
  findAmountCombination
} from '../src/backupDiagnostics.js'

const args = process.argv.slice(2)
const targetIndex = args.indexOf('--target')
const target = targetIndex === -1 ? null : Math.round(Number(args.splice(targetIndex, 2)[1]) * 100)
const files = args
if (files.length < 1 || files.length > 2 || Number.isNaN(target)) {
  console.error('Usage: node scripts/diagnose-backup.mjs <backup.json> [<re-exported.json>] [--target 1379.76]')
  process.exit(2)
}

const read = path => readFileSync(path, 'utf8')
const report = files.length === 1
  ? diagnoseBackupRoundTrip(read(files[0]))
  : compareBackupFiles(read(files[0]), read(files[1]))
const money = value => `${value < 0 ? '-' : ''}$${(Math.abs(value) / 100).toFixed(2)}`
const later = report.mode === 'compare' ? 'second file' : 'after import + reload'

console.log(report.mode === 'compare' ? `Comparing ${files[0]} → ${files[1]}` : `Simulating import of ${files[0]}`)
console.log(`Transactions: ${report.original.transactions.length} → ${report.result.transactions.length}; accounts: ${report.original.accounts.length} → ${report.result.accounts.length}`)

console.log(`\nAccount balances (original → ${later}):`)
for (const [id, totals] of Object.entries(report.original.balances)) {
  const after = report.result.balances[id]
  console.log(`  ${id} ${totals.name}: Balance ${money(totals.cleared)} → ${money(after?.cleared ?? 0)}, Available ${money(totals.available)} → ${money(after?.available ?? 0)}`)
}

const { original, result } = report.income
console.log('\nMoney in (original → ' + later + '):')
console.log(`  all positive amounts:     ${money(original.positiveCents)} → ${money(result.positiveCents)}`)
console.log(`  cleared positive amounts: ${money(original.clearedPositiveCents)} → ${money(result.clearedPositiveCents)}`)
console.log(`  classified as income:     ${money(original.classifiedIncomeCents)} → ${money(result.classifiedIncomeCents)}`)

console.log(`\nDifferences: ${report.differences.length}`)
for (const difference of report.differences) console.log(' ', JSON.stringify(difference))

const notes = describeBalanceExclusions(report.result)
console.log(`\nNotes about the ${report.mode === 'compare' ? 'second file' : 'backup'} (existing data, not import changes): ${notes.length}`)
const sums = {}
for (const note of notes) {
  console.log(`  [${note.kind}] transaction ${note.id}${note.amount == null ? '' : ` ${note.amount}`}: ${note.detail}`)
  if (note.amount > 0) sums[note.kind] = (sums[note.kind] ?? 0) + Math.round(note.amount * 100)
}
for (const [kind, total] of Object.entries(sums)) console.log(`  money in, ${kind}: ${money(total)}`)

if (target) {
  console.log(`\nLooking for ${money(target)}:`)
  const changedIds = new Set(report.differences.flatMap(difference => difference.ids ?? (difference.kind === 'transaction' ? [difference.id] : [])))
  const pools = [
    ['changed, missing, added, or reclassified transactions', [...report.original.transactions, ...report.result.transactions].filter((transaction, index, list) => changedIds.has(transaction.id) && list.findIndex(item => item.id === transaction.id) === index)],
    ...Object.keys(sums).map(kind => [`"${kind}" money in`, report.result.transactions.filter(transaction => notes.some(note => note.kind === kind && note.id === transaction.id))]),
    ['all money in (weak hint only)', report.result.transactions]
  ]
  let found = false
  for (const [label, pool] of pools) {
    const match = pool.length ? findAmountCombination(pool, target) : null
    if (!match) continue
    found = true
    console.log(`  Matches ${label}:`)
    for (const transaction of match) console.log(`    id ${transaction.id} ${transaction.date} ${transaction.name} ${transaction.amount} cleared=${transaction.cleared === true}`)
    break
  }
  if (!found) console.log('  No exact combination found.')
}

process.exit(report.differences.length ? 1 : 0)
