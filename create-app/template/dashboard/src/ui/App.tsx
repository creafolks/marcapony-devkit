import { useCallback, useEffect, useState } from 'react'
import { connectHost } from 'marcapony-sdk/host'
import { api, ApiError, errorMessage } from './api'

interface Me {
  email: string
}

interface Reservation {
  id: string
  requestedDate: string
  requestedTime: string
  duration: number | null
  status: string | number
  notes: string | null
  customerName: string | null
  productName: string | null
}

const host = connectHost()

const DETAIL = /^\/reservations\/([^/]+)$/

/** The member's local day, as YYYY-MM-DD. */
function today(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function dotFor(status: string | number): string {
  switch (String(status)) {
    case 'approved':
    case 'completed':
      return 'mp-dot--success'
    case 'pending':
      return 'mp-dot--warning'
    case 'rejected':
    case 'cancelled':
      return 'mp-dot--destructive'
    default:
      return ''
  }
}

/**
 * The app's own path. The dashboard keeps it in its address, so reload, back
 * and shared links come back to the same screen: tell it about every change.
 */
function useRoute() {
  const [path, setPath] = useState(() => window.location.pathname)

  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname)
      host.navigate(window.location.pathname)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const go = useCallback((to: string) => {
    window.history.pushState(null, '', to)
    setPath(to)
    host.navigate(to)
  }, [])

  return { path, go }
}

export function App() {
  const { path, go } = useRoute()
  const [me, setMe] = useState<Me | null>(null)
  const [denied, setDenied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<Me>('/api/me')
      .then(setMe)
      .catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setDenied(err.message)
          // Without an identity the dashboard offers to open the app in its own tab.
          host.reportIdentity(false)
        } else {
          setError(errorMessage(err))
        }
      })
  }, [])

  const detail = DETAIL.exec(path)?.[1]

  if (denied) {
    return (
      <main className="mp-page">
        <h1 className="mp-title">Reservations</h1>
        <p className="mp-muted">{denied}</p>
      </main>
    )
  }

  if (!me) {
    return (
      <main className="mp-page">
        <h1 className="mp-title">Reservations</h1>
        {error ? (
          <p className="mp-notice mp-notice--destructive">{error}</p>
        ) : (
          <p className="mp-muted">Loading…</p>
        )}
      </main>
    )
  }

  return (
    <main className="mp-page">
      {detail ? (
        <ReservationPage id={decodeURIComponent(detail)} onBack={() => go('/')} />
      ) : (
        <ReservationsPage onOpen={(id) => go(`/reservations/${encodeURIComponent(id)}`)} />
      )}
    </main>
  )
}

function ReservationsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const [date, setDate] = useState(today)
  const [reservations, setReservations] = useState<Reservation[] | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    host.setTitle('Reservations')
  }, [])

  useEffect(() => {
    setReservations(null)
    setError(null)
    api<{ reservations: Reservation[]; truncated: boolean }>(
      `/api/reservations?date=${encodeURIComponent(date)}`,
    )
      .then((body) => {
        setReservations(body.reservations)
        setTruncated(body.truncated)
      })
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [date])

  return (
    <>
      <h1 className="mp-title">Reservations</h1>

      <div className="toolbar">
        <div className="mp-field">
          <label className="mp-label" htmlFor="day">
            Day
          </label>
          <input
            id="day"
            className="mp-input"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || today())}
          />
        </div>
      </div>

      {error ? <p className="mp-notice mp-notice--destructive">{error}</p> : null}
      {truncated ? (
        <p className="mp-notice">Only the most recent reservations were searched for this day.</p>
      ) : null}

      <section className="section">
        <h2 className="mp-section-title">On this day</h2>
        {reservations === null && !error ? <p className="mp-muted">Loading…</p> : null}
        {reservations?.length === 0 ? (
          <div className="mp-empty">No reservations on this day.</div>
        ) : null}
        {reservations && reservations.length > 0 ? (
          <div className="mp-list">
            {reservations.map((reservation) => (
              <button type="button" key={reservation.id} onClick={() => onOpen(reservation.id)}>
                <strong>{reservation.requestedTime}</strong>
                <span>{reservation.customerName ?? 'Unknown customer'}</span>
                <span className="mp-list__meta">
                  <span className={`mp-dot ${dotFor(reservation.status)}`} />
                  {String(reservation.status)}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </section>
    </>
  )
}

function ReservationPage({ id, onBack }: { id: string; onBack: () => void }) {
  const [reservation, setReservation] = useState<Reservation | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    host.setTitle('Reservation')
  }, [])

  useEffect(() => {
    api<{ reservation: Reservation }>(`/api/reservations/${encodeURIComponent(id)}`)
      .then((body) => {
        setReservation(body.reservation)
        host.setTitle(`Reservation ${body.reservation.requestedTime}`)
      })
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [id])

  return (
    <>
      <div>
        <button type="button" className="mp-link" onClick={onBack}>
          Back to reservations
        </button>
      </div>
      <h1 className="mp-title">Reservation</h1>
      {error ? <p className="mp-notice mp-notice--destructive">{error}</p> : null}
      {reservation === null && !error ? <p className="mp-muted">Loading…</p> : null}
      {reservation ? (
        <>
          <dl className="detail">
            <dt>When</dt>
            <dd>
              {reservation.requestedDate.slice(0, 10)} {reservation.requestedTime}
              {reservation.duration ? `, ${reservation.duration} min` : ''}
            </dd>
            <dt>Customer</dt>
            <dd>{reservation.customerName ?? 'Unknown customer'}</dd>
            {reservation.productName ? (
              <>
                <dt>Service</dt>
                <dd>{reservation.productName}</dd>
              </>
            ) : null}
            <dt>Status</dt>
            <dd>
              <span className={`mp-dot ${dotFor(reservation.status)}`} />
              {String(reservation.status)}
            </dd>
            {reservation.notes ? (
              <>
                <dt>Notes</dt>
                <dd>{reservation.notes}</dd>
              </>
            ) : null}
          </dl>
          <div className="actions">
            <button
              type="button"
              className="mp-btn mp-btn--outline"
              onClick={() => host.open({ kind: 'reservation', id: reservation.id })}
            >
              Open in the dashboard
            </button>
            <button
              type="button"
              className="mp-btn mp-btn--ghost"
              onClick={() =>
                host.askMarco(
                  `Write a short reminder message for ${reservation.customerName ?? 'the customer'} about their reservation at ${reservation.requestedTime}.`,
                )
              }
            >
              Ask Marco to draft a reminder
            </button>
          </div>
        </>
      ) : null}
    </>
  )
}
