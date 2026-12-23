import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createBrowserAuth,
  type SignedInState,
  type SignInOptions,
  signUpSheet,
} from 'marcapony-sdk/browser'
import { api, errorMessage } from './api'

const ROUND_SECONDS = 5

/**
 * Where the app is mounted: `/_apps/<slug>` on a site's address, nothing on the
 * app's own host. Only `auth.signInUrl()` works under a site's address.
 */
const mount = /^\/_apps\/[^/]+/.exec(location.pathname)?.[0] ?? ''
const auth = createBrowserAuth({ base: mount })

/** What a visitor gets under a site's address, where only the hosted sign-in page exists. */
const HOSTED_ONLY: SignInOptions = {
  emailCode: false,
  emailDelivery: 'both',
  signUp: 'hosted',
  google: false,
  signUpForm: null,
}

/**
 * Sign-in inside the app. `auth` calls routes Marcapony serves on the app's
 * own address, so there is no key here and the app never sees a password or
 * the session. Those routes exist on the deployed app only: locally every call
 * fails, and the game is played signed out.
 */
function SignIn({ offer, onSignedIn }: { offer: SignInOptions; onSignedIn: () => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // With a link-only e-mail there is no code to type: wait until the player
  // opens the link, in this tab or another one in the same browser.
  const linkOnly = offer.emailDelivery === 'link'
  // Kept in a ref: the parent re-renders every second during a round, and the
  // wait must not restart each time.
  const signedIn = useRef(onSignedIn)
  signedIn.current = onSignedIn

  useEffect(() => {
    if (!sent || !linkOnly) return
    const controller = new AbortController()
    auth
      .waitForSignIn({ signal: controller.signal })
      .then((state) => {
        // The link is used either way: a dismissed sign-up sheet starts over.
        setSent(false)
        if (state.signedIn || ('needsProfile' in state && state.needsProfile)) signedIn.current()
        else setError('That took too long. Ask for a new link.')
      })
      .catch(() => {
        // Stopped: the player asked for another address or left the screen.
      })
    return () => controller.abort()
  }, [sent, linkOnly])

  async function send() {
    setBusy(true)
    setError(null)
    try {
      await auth.sendCode(email.trim())
      setSent(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function verify() {
    setBusy(true)
    setError(null)
    try {
      const result = await auth.verifyCode(email.trim(), code.trim())
      if (result.needsProfile) {
        // A new player, and the sign-up asks for more than the e-mail (a
        // username, say): ask for it over the game, then the account exists.
        const done = await signUpSheet({ fields: result.fields, auth })
        if (done.signedIn) onSignedIn()
        else if (done.reason === 'expired') {
          setSent(false)
          setError('That took too long. Ask for a new code.')
        }
        return
      }
      if (result.signedIn) onSignedIn()
      else setError('That code is wrong or has expired. Ask for a new one.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h2>Keep your best score</h2>
      {offer.emailCode && !sent ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          <label>
            E-mail
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !email.trim()}>
            {linkOnly ? 'Send me a link' : 'Send me a code'}
          </button>
        </form>
      ) : null}
      {offer.emailCode && sent && linkOnly ? (
        <div>
          <p className="muted">
            If {email.trim()} can sign in, a link is on its way. Open it in this browser and the
            game carries on here, signed in.
            {offer.signUp === 'app' ? ' New here? The link creates your account.' : null}
          </p>
          <p className="actions">
            <button type="button" onClick={() => setSent(false)}>
              Use another address
            </button>
          </p>
        </div>
      ) : null}
      {offer.emailCode && sent && !linkOnly ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify()
          }}
        >
          <p className="muted">
            If {email.trim()} can sign in, a code is on its way.
            {offer.emailDelivery === 'both'
              ? ' The e-mail also has a link that signs you in.'
              : null}
            {offer.signUp === 'app' ? ' New here? The code creates your account.' : null}
          </p>
          <label>
            Code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <p className="actions">
            <button type="submit" disabled={busy || code.trim().length !== 6}>
              Sign in
            </button>
            <button type="button" disabled={busy} onClick={() => setSent(false)}>
              Use another address
            </button>
          </p>
        </form>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      <p>
        {/* Password, Google and registration live on the full sign-in page. */}
        <a href={auth.signInUrl()}>{offer.emailCode ? 'Other ways to sign in' : 'Sign in'}</a>
        {offer.signUp === 'hosted' ? (
          <span className="muted"> (new accounts start there)</span>
        ) : null}
      </p>
    </section>
  )
}

export function App() {
  // undefined while loading; null when sign-in is not available (local dev).
  const [who, setWho] = useState<SignedInState | null | undefined>(undefined)
  const [offer, setOffer] = useState<SignInOptions | null>(null)
  const [best, setBest] = useState<number | null>(null)
  const [score, setScore] = useState(0)
  const [left, setLeft] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (mount !== '') {
      // `me()` and `options()` are not served under a site's address: ask this
      // app's own server who is signed in, and offer the hosted sign-in page.
      try {
        const me = await api<{ signedIn: boolean; email?: string }>('api/me')
        if (me.signedIn && me.email) {
          setWho({ signedIn: true, email: me.email, name: null, username: null, access: true })
        } else {
          setWho({ signedIn: false })
          setOffer(HOSTED_ONLY)
        }
      } catch {
        setWho({ signedIn: false })
        setOffer(HOSTED_ONLY)
      }
    } else {
      try {
        let state = await auth.me()
        if (!state.signedIn && state.needsProfile) {
          // The e-mail link proved a new address; the sign-up still needs its
          // fields (a username, say). Ask for them over the game.
          const form = (await auth.options()).signUpForm
          const done = await signUpSheet({ fields: form?.fields ?? [], auth })
          state = done.signedIn ? await auth.me() : { signedIn: false }
        }
        setWho(state)
        if (!state.signedIn) setOffer(await auth.options())
      } catch {
        setWho(null)
      }
    }
    try {
      setBest((await api<{ best: number | null }>('api/score')).best)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  // Also covers a visitor who comes back from the sign-in page or the e-mail link.
  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (left === null || left <= 0) return
    const timer = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(timer)
  }, [left])

  const playing = left !== null && left > 0
  const finished = left === 0

  useEffect(() => {
    if (!finished || !who?.signedIn || !who.access) return
    api<{ best: number }>('api/score', { method: 'PUT', body: { score } })
      .then((saved) => setBest(saved.best))
      .catch((err: unknown) => setError(errorMessage(err)))
  }, [finished, who, score])

  function start() {
    setError(null)
    setScore(0)
    setLeft(ROUND_SECONDS)
  }

  async function signOut() {
    try {
      await auth.signOut()
    } catch (err) {
      setError(errorMessage(err))
    }
    setBest(null)
    await refresh()
  }

  return (
    <main>
      <h1>Tap as fast as you can</h1>
      <p className="muted">
        {ROUND_SECONDS} seconds a round. Anyone can play; sign in to keep your best score.
      </p>

      <p className="actions">
        {playing ? (
          <button type="submit" onClick={() => setScore((value) => value + 1)}>
            Tap ({left}s)
          </button>
        ) : (
          <button type="submit" onClick={start}>
            {finished ? 'Play again' : 'Start'}
          </button>
        )}
      </p>
      <p>
        Score: <strong>{score}</strong>
        {best !== null ? <span className="muted"> · Best: {best}</span> : null}
      </p>
      {error ? <p className="error">{error}</p> : null}

      {who?.signedIn && !who.access ? (
        <p className="actions">
          <span className="muted">This account cannot use this app here.</span>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </p>
      ) : null}
      {who?.signedIn && who.access ? (
        <p className="actions">
          <span className="muted">Signed in as {who.username ?? who.name ?? who.email}</span>
          {mount === '' ? (
            <button type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          ) : null}
        </p>
      ) : null}
      {who && !who.signedIn && offer ? (
        <SignIn offer={offer} onSignedIn={() => void refresh()} />
      ) : null}
      {who === null ? (
        <p className="notice">
          Sign-in works on the deployed app. Run <code>bun run deploy</code> and open the address it
          prints.
        </p>
      ) : null}
    </main>
  )
}
