import { Hono } from 'hono'
import {
  errorResponse,
  identityOf,
  marcaponyFromEnv,
  siteThemeResponse,
  type MarcaponyBindings,
} from './marcapony'

/**
 * A game anyone can play; a signed-in customer keeps their best score. Only
 * `/api/*` reaches this worker; everything else is served from `dist/client`
 * (see `run_worker_first` in marcapony.json).
 *
 * `"placement": "public"` with `"accounts": "customers"` in marcapony.json means
 * a visitor reaches the app without signing in, so `identityOf` answers null
 * for them. Signing in happens
 * in the browser (see `src/ui/App.tsx`); this server only ever asks who the
 * request is from, and never sees a password, a code or the session.
 */
const app = new Hono<{ Bindings: MarcaponyBindings }>()

// A type alias, not an interface: a record's data must be assignable to plain JSON.
type Score = { score: number }

const BEST = 'best'
const MAX_SCORE = 500

app.get('/api/health', (c) => c.json({ ok: true }))
app.get('/api/site-theme', (c) => siteThemeResponse(c.env))

/**
 * Who this request is from, for an interface that cannot ask Marcapony's own
 * sign-in routes (they are not served under a site's `/_apps/<slug>` address).
 */
app.get('/api/me', async (c) => {
  const who = await identityOf(marcaponyFromEnv(c.env), c.env, c.req.raw)
  if (!who || who.kind !== 'customer') return c.json({ signedIn: false })
  return c.json({ signedIn: true, email: who.email })
})

app.get('/api/score', async (c) => {
  const mp = marcaponyFromEnv(c.env)
  const who = await identityOf(mp, c.env, c.req.raw)
  if (!who || who.kind !== 'customer') return c.json({ best: null })
  const record = await mp.forRequest(c.req.raw).me.records<Score>('scores').get(BEST)
  return c.json({ best: record?.data.score ?? null })
})

app.put('/api/score', async (c) => {
  const mp = marcaponyFromEnv(c.env)
  const who = await identityOf(mp, c.env, c.req.raw)
  if (!who) return c.json({ error: 'Sign in to keep your score.' }, 401)
  if (who.kind !== 'customer') return c.json({ error: 'Scores are kept for customers.' }, 403)

  const body = (await c.req.json().catch(() => ({}))) as { score?: unknown }
  const { score } = body
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > MAX_SCORE) {
    return c.json({ error: 'score is a whole number from 0 to 500.' }, 400)
  }

  // The browser reports the score, so a player can cheat. A game that matters
  // keeps the round on the server and counts there.
  const scores = mp.forRequest(c.req.raw).me.records<Score>('scores')
  const current = await scores.get(BEST)
  if (current && current.data.score >= score) return c.json({ best: current.data.score })
  const saved = await scores.put(BEST, { score })
  return c.json({ best: saved.data.score })
})

app.onError((err) => errorResponse(err))

export default app
