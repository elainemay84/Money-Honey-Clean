import { useState } from 'react'
import { downloadBackup } from './backupData.js'

export default function DebtStorageReview({ report, onRetry, storage = localStorage }) {
  const [error, setError] = useState('')
  const label = report.label ?? 'Debt'
  return (
    <main style={{ maxWidth: 600, margin: 'auto', padding: 20 }}>
      <h1>{label} data needs review</h1>
      <p role="alert">Saved {label.toLowerCase()} data could not be safely loaded: {report.message}</p>
      <p>No records were changed or discarded. Financial operations are paused to protect the saved data. Export a backup before reviewing the records.</p>
      {report.records.map(record => (
        <section key={record.index}>
          <h2>{record.name}</h2>
          <p>{record.message}</p>
          <details><summary>View saved record</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(record.value, null, 2)}</pre></details>
        </section>
      ))}
      <details><summary>View original {label.toLowerCase()} data</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{report.raw}</pre></details>
      <button type="button" onClick={() => {
        try {
          downloadBackup(storage)
          setError('')
        } catch (failure) {
          setError(`Backup export failed: ${failure.message}`)
        }
      }}>Export backup</button>{' '}
      <button type="button" onClick={onRetry}>Check again</button>
      {error && <p role="alert">{error}</p>}
    </main>
  )
}
