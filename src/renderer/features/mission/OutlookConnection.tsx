import { useState, type FormEvent } from 'react'
import { outlookRegistration, type OutlookRegistration } from '../../../shared/outlook'

export function OutlookConnection({ busy, label, connect }: {
  busy: boolean; label: string; connect: (registration: OutlookRegistration) => void
}) {
  const [clientId, setClientId] = useState('')
  const [tenantId, setTenantId] = useState('')
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const registration = outlookRegistration.safeParse({ clientId: clientId.trim(), tenantId: tenantId.trim() || null })
    if (!registration.success) {
      setError('Enter the application ID and optional directory ID as UUIDs.')
      return
    }
    setError('')
    connect(registration.data)
  }

  return <form className="outlook-form" onSubmit={submit}>
    {error && <p className="error-text" role="status">{error}</p>}
    <label>Application (client) ID<input required value={clientId} onChange={(event) => setClientId(event.target.value)} disabled={busy} /></label>
    <label>Directory (tenant) ID, if single tenant<input value={tenantId} onChange={(event) => setTenantId(event.target.value)} disabled={busy} /></label>
    <button className="action" type="submit" disabled={busy}>{label}</button>
  </form>
}
