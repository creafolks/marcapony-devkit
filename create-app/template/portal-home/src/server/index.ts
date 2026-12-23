import { Hono } from 'hono'
import {
  errorResponse,
  identityOf,
  marcaponyFromEnv,
  siteThemeResponse,
  type MarcaponyBindings,
} from './marcapony'

/**
 * A home page for the customer portal. Only `/api/*` reaches this worker;
 * everything else is served from `dist/client`.
 *
 * Everything about the visitor goes through `mp.forRequest(c.req.raw).me`, so
 * the platform limits it to the signed-in customer. Never keep a scoped client
 * or its answers in module scope: one worker serves many visitors.
 */
const app = new Hono<{ Bindings: MarcaponyBindings }>()

/** `YYYY-MM-DD HH:MM` on the business's clock, the one appointments are kept in. */
function nowIn(timeZone: string): string {
  return new Date().toLocaleString('sv-SE', { timeZone }).slice(0, 16)
}

/** A cancelled or finished appointment is not the next one. */
const UPCOMING = new Set(['pending', 'approved'])

app.get('/api/health', (c) => c.json({ ok: true }))
app.get('/api/site-theme', (c) => siteThemeResponse(c.env))

app.get('/api/home', async (c) => {
  const mp = marcaponyFromEnv(c.env)
  const who = await identityOf(mp, c.env, c.req.raw)
  if (!who) return c.json({ error: 'Please sign in to the portal.' }, 401)

  const base = { name: who.username ?? who.email, preview: who.preview }
  if (who.kind !== 'customer' || !who.can('view-bookings')) return c.json({ ...base, next: null })

  // A home page has to open even when one of its parts cannot be read.
  try {
    const business = await mp.business.get()
    const now = nowIn(business.timezone)
    // The newest come first: without `from`, old appointments take up the page.
    const page = await mp
      .forRequest(c.req.raw)
      .me.reservations.list({ from: now.slice(0, 10), perPage: 50 })
    const startOf = (entry: { requestedDate: string; requestedTime: string }) =>
      `${entry.requestedDate.slice(0, 10)} ${entry.requestedTime.slice(0, 5)}`
    const [next] = page.data
      .filter((entry) => UPCOMING.has(String(entry.status)) && startOf(entry) >= now)
      .sort((a, b) => startOf(a).localeCompare(startOf(b)))
    return c.json({
      ...base,
      next: next ? { id: next.id, date: next.requestedDate, time: next.requestedTime } : null,
    })
  } catch (err) {
    console.error('could not read the appointments', err)
    return c.json({ ...base, next: null })
  }
})

app.onError((err) => errorResponse(err))

export default app
