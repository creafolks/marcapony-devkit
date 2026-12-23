import { useEffect, useState } from 'react'
import { connectHost, type HostLocale } from 'marcapony-sdk/host'
import { api, ApiError, errorMessage } from './api'

interface Home {
  name: string
  preview: boolean
  next: { id: string; date: string; time: string } | null
}

const TEXTS = {
  en: {
    title: 'Home',
    welcome: (name: string) => `Welcome, ${name}`,
    next: 'Your next appointment',
    none: 'You have no upcoming appointment.',
    open: 'View appointment',
    signIn: 'Sign in to the portal to see this page.',
    preview: 'Preview: you are viewing this page as a customer.',
    loading: 'Loading…',
  },
  tr: {
    title: 'Ana sayfa',
    welcome: (name: string) => `Hoş geldiniz, ${name}`,
    next: 'Sonraki randevunuz',
    none: 'Yaklaşan bir randevunuz yok.',
    open: 'Randevuyu görüntüle',
    signIn: 'Bu sayfayı görmek için portala giriş yapın.',
    preview: 'Önizleme: bu sayfayı bir müşteri olarak görüyorsunuz.',
    loading: 'Yükleniyor…',
  },
} satisfies Record<HostLocale, unknown>

const host = connectHost()

/** The language the portal is shown in; it changes with the portal's own switch. */
function useHostLocale(): HostLocale {
  const [locale, setLocale] = useState(host.locale)
  useEffect(() => host.onChange((next) => setLocale(next.locale)), [])
  return locale
}

export function App() {
  const locale = useHostLocale()
  const t = TEXTS[locale]
  const [home, setHome] = useState<Home | null>(null)
  const [signedOut, setSignedOut] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    host.setTitle(t.title)
    document.documentElement.lang = locale
  }, [locale, t.title])

  useEffect(() => {
    api<Home>('api/home')
      .then(setHome)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) setSignedOut(true)
        else setError(errorMessage(err))
      })
  }, [])

  if (signedOut) return <main>{t.signIn}</main>
  if (!home) return <main>{error ? <p className="error">{error}</p> : <p>{t.loading}</p>}</main>

  const { next } = home
  return (
    <main>
      <h1>{t.welcome(home.name)}</h1>
      {home.preview ? <p className="notice">{t.preview}</p> : null}

      <h2>{t.next}</h2>
      {next ? (
        <ul className="rows">
          <li>
            <span>{formatTime(next.date, next.time, locale)}</span>
            <button type="button" onClick={() => host.open({ kind: 'reservation', id: next.id })}>
              {t.open}
            </button>
          </li>
        </ul>
      ) : (
        <p className="muted">{t.none}</p>
      )}
    </main>
  )
}

/** The appointment's own wall-clock time, not converted to the visitor's time zone. */
function formatTime(date: string, time: string, locale: HostLocale): string {
  const at = new Date(`${date.slice(0, 10)}T${time.slice(0, 5)}:00Z`)
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(at)
}
