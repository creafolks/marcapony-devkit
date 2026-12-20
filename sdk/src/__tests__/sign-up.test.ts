import { describe, expect, it } from 'bun:test'
import { Window } from 'happy-dom'
import {
  foldUsername,
  type BrowserAuth,
  BrowserAuthError,
  checkSignUpField,
  RateLimitedError,
  createBrowserAuth,
  type SignUpField,
  SignUpError,
  signUpSheet,
  validateUsername,
  type VerifyCodeResult,
} from '../browser'

interface Call {
  url: string
  init: RequestInit
}

function stub(answer: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} }
    calls.push(call)
    return answer(call)
  }) as typeof globalThis.fetch
  return { calls, auth: createBrowserAuth({ base: '', fetch: fetchImpl }) }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => null).catch((err: unknown) => err)
}

const USERNAME: SignUpField = {
  key: 'username',
  type: 'username',
  required: true,
  label: 'Kullanıcı adı',
}

describe('validateUsername', () => {
  it('accepts letters of any script, digits, _ . and -', () => {
    expect(validateUsername('ada')).toEqual({ ok: true, value: 'ada' })
    expect(validateUsername('  Şule_99 ')).toEqual({ ok: true, value: 'Şule_99' })
    expect(validateUsername('a.b-c')).toEqual({ ok: true, value: 'a.b-c' })
    expect(validateUsername('ğüşiöç')).toEqual({ ok: true, value: 'ğüşiöç' })
  })

  it('stores the NFC form', () => {
    const decomposed = 'S\u0327ule'
    const check = validateUsername(decomposed)
    expect(check).toEqual({ ok: true, value: 'Şule' })
  })

  it('counts characters, not bytes', () => {
    expect(validateUsername('ab')).toEqual({ ok: false, reason: 'length' })
    expect(validateUsername('şğü')).toEqual({ ok: true, value: 'şğü' })
    expect(validateUsername('a'.repeat(24)).ok).toBe(true)
    expect(validateUsername('a'.repeat(25))).toEqual({ ok: false, reason: 'length' })
  })

  it('refuses other characters and a leading or trailing . or -', () => {
    for (const name of ['ada lovelace', 'ada!', 'ada@x', '.ada', 'ada.', '-ada', 'ada-', 'a😀a']) {
      expect(validateUsername(name)).toEqual({ ok: false, reason: 'characters' })
    }
    expect(validateUsername('_ada_').ok).toBe(true)
  })

  it('refuses the reserved names whatever the case, accents or separators', () => {
    for (const name of [
      'admin',
      'ADMIN',
      'ADMİN',
      'ad.min',
      'Destek',
      'yonetici',
      'Yönetici',
      'root',
      'marca_pony',
    ]) {
      expect(validateUsername(name)).toEqual({ ok: false, reason: 'reserved' })
    }
  })
})

describe('foldUsername', () => {
  it('folds case, Turkish letters and separators', () => {
    expect(foldUsername('Şükrü_Öz')).toBe('sukruoz')
    expect(foldUsername('ad.mi-n')).toBe('admin')
  })
})

describe('checkSignUpField', () => {
  it('asks for a required value only', () => {
    expect(checkSignUpField(USERNAME, '  ')).toBe('required')
    expect(checkSignUpField({ ...USERNAME, required: false }, '')).toBeNull()
  })

  it('applies the username rule to a username field', () => {
    expect(checkSignUpField(USERNAME, 'ab')).toBe('length')
    expect(checkSignUpField(USERNAME, 'admin')).toBe('reserved')
    expect(checkSignUpField(USERNAME, 'ada')).toBeNull()
  })

  it('checks types, choices, lengths and patterns', () => {
    const text: SignUpField = { key: 'city', type: 'text', required: true, label: 'City' }
    expect(checkSignUpField({ ...text, type: 'email' }, 'nope')).toBe('email')
    expect(checkSignUpField({ ...text, type: 'email' }, 'a@b.co')).toBeNull()
    expect(checkSignUpField({ ...text, type: 'phone' }, '12')).toBe('phone')
    expect(checkSignUpField({ ...text, type: 'phone' }, '+90 532 000 00 00')).toBeNull()
    expect(checkSignUpField({ ...text, type: 'date' }, '2026-13-45')).toBe('date')
    expect(checkSignUpField({ ...text, type: 'date' }, '2026-12-20')).toBeNull()
    const select: SignUpField = { ...text, type: 'select', options: ['A', 'B'] }
    expect(checkSignUpField(select, 'C')).toBe('option')
    expect(checkSignUpField(select, 'B')).toBeNull()
    const limited: SignUpField = { ...text, validation: { minLength: 3, maxLength: 5 } }
    expect(checkSignUpField(limited, 'ab')).toBe('minLength')
    expect(checkSignUpField(limited, 'abcdef')).toBe('maxLength')
    expect(checkSignUpField({ ...text, validation: { pattern: '[0-9]{5}' } }, '1234a')).toBe(
      'pattern',
    )
    expect(checkSignUpField({ ...text, validation: { pattern: '[0-9]{5}' } }, '34000')).toBeNull()
    // A pattern that cannot be read is left to the platform.
    expect(checkSignUpField({ ...text, validation: { pattern: '(' } }, 'x')).toBeNull()
  })
})

describe('sign-up through the browser helpers', () => {
  it('reads the sign-up form from the options', async () => {
    const { auth } = stub(() =>
      json({
        emailCode: true,
        signUp: 'app',
        google: false,
        signUpForm: {
          profile: { name: 'off', username: 'required', password: false },
          fields: [
            { key: 'username', type: 'username', required: true, label: 'Kullanıcı adı' },
            {
              key: 'city',
              type: 'select',
              required: false,
              label: 'Şehir',
              options: ['İstanbul', 'Ankara', 3],
            },
            { key: 'odd', type: 'signature', required: true, label: 'Unknown type' },
            { type: 'text', label: 'No key' },
          ],
        },
      }),
    )
    expect((await auth.options()).signUpForm).toEqual({
      profile: { name: 'off', username: 'required', password: false },
      fields: [
        { key: 'username', type: 'username', required: true, label: 'Kullanıcı adı' },
        {
          key: 'city',
          type: 'select',
          required: false,
          label: 'Şehir',
          options: ['İstanbul', 'Ankara'],
        },
      ],
    })
  })

  it('answers needsProfile with the fields to ask for', async () => {
    const { auth } = stub(() =>
      json({
        needsProfile: true,
        fields: [{ key: 'username', type: 'username', required: true, label: 'Username' }],
        expiresAt: '2026-12-20T10:10:00.000Z',
      }),
    )
    const result: VerifyCodeResult = await auth.verifyCode('a@b.co', '123456')
    expect(result).toEqual({
      signedIn: false,
      needsProfile: true,
      fields: [{ key: 'username', type: 'username', required: true, label: 'Username' }],
      expiresAt: '2026-12-20T10:10:00.000Z',
    })
  })

  it('asks for the labels in the visitor language', async () => {
    const { calls, auth } = stub(() => json({ signedIn: false }))
    await auth.options({ locale: 'tr' })
    expect(calls[0]!.url).toBe('/_marcapony/auth/options?locale=tr')
    await auth.verifyCode('a@b.co', '123456', { locale: 'tr' })
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({
      email: 'a@b.co',
      code: '123456',
      locale: 'tr',
    })
  })

  it('completes a sign-up with the fields', async () => {
    const { calls, auth } = stub(() => json({ signedIn: true }))
    expect(await auth.completeSignUp({ username: 'ada' })).toEqual({ signedIn: true })
    expect(calls[0]!.url).toBe('/_marcapony/auth/sign-up/complete')
    expect(calls[0]!.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ fields: { username: 'ada' } })
  })

  it('throws a typed error for each refusal', async () => {
    const invalid = stub(() =>
      json({ error: 'invalid_field', field: 'username', reason: 'reserved' }, 400),
    )
    const refused = await failure(invalid.auth.completeSignUp({ username: 'x' }))
    expect(refused).toBeInstanceOf(SignUpError)
    expect(refused).toBeInstanceOf(BrowserAuthError)
    expect(refused).toMatchObject({
      status: 400,
      code: 'invalid_field',
      field: 'username',
      reason: 'reserved',
    })

    const taken = stub(() => json({ error: 'username_taken' }, 409))
    expect(await failure(taken.auth.completeSignUp({ username: 'ada' }))).toMatchObject({
      status: 409,
      code: 'username_taken',
      field: 'username',
    })

    const expired = stub(() => json({ error: 'pending_expired' }, 410))
    expect(await failure(expired.auth.completeSignUp({ username: 'ada' }))).toMatchObject({
      status: 410,
      code: 'pending_expired',
    })

    const broken = stub(() => new Response('oops', { status: 500 }))
    const other = await failure(broken.auth.completeSignUp({ username: 'ada' }))
    expect(other).toBeInstanceOf(BrowserAuthError)
    expect(other).not.toBeInstanceOf(SignUpError)
  })

  it('asks whether a username is free, and answers a broken rule without a request', async () => {
    const { calls, auth } = stub(() => json({ available: false, reason: 'taken' }))
    expect(await auth.usernameAvailable('ab')).toEqual({ available: false, reason: 'length' })
    expect(calls).toEqual([])
    expect(await auth.usernameAvailable(' Şule ')).toEqual({ available: false, reason: 'taken' })
    expect(calls[0]!.url).toBe(
      `/_marcapony/auth/username-available?u=${encodeURIComponent('Şule')}`,
    )
    expect(calls[0]!.init.method).toBe('GET')

    const free = stub(() => json({ available: true }))
    expect(await free.auth.usernameAvailable('ada')).toEqual({ available: true })
  })

  it('says how long to wait when asked too often', async () => {
    const limited = stub(
      () =>
        new Response(JSON.stringify({ error: 'rate_limited' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
        }),
    )
    const err = await failure(limited.auth.usernameAvailable('ada'))
    expect(err).toBeInstanceOf(RateLimitedError)
    expect(err).toMatchObject({ status: 429, retryAfterSeconds: 60 })
  })

  it('refuses a username change without a session', async () => {
    const out = stub(() => json({ error: 'not_signed_in' }, 401))
    const err = await failure(out.auth.changeUsername('ada'))
    expect(err).toBeInstanceOf(BrowserAuthError)
    expect(err).not.toBeInstanceOf(SignUpError)
    expect((err as BrowserAuthError).status).toBe(401)
  })

  it('changes the username', async () => {
    const { calls, auth } = stub(() => json({ username: 'Ada' }))
    expect(await auth.changeUsername('Ada')).toEqual({ username: 'Ada' })
    expect(calls[0]!.url).toBe('/_marcapony/auth/profile/username')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ username: 'Ada' })

    const taken = stub(() => json({ error: 'username_taken' }, 409))
    expect(await failure(taken.auth.changeUsername('ada'))).toMatchObject({
      code: 'username_taken',
    })
  })

  it('says when a sign-up from the e-mail link waits for its fields', async () => {
    const { auth } = stub(() => json({ signedIn: false, needsProfile: true }))
    expect(await auth.me()).toEqual({ signedIn: false, needsProfile: true })
  })

  it('reads the username of who is signed in', async () => {
    const { auth } = stub(() =>
      json({ signedIn: true, email: 'a@b.co', name: null, username: 'ada' }),
    )
    expect(await auth.me()).toEqual({
      signedIn: true,
      access: true,
      email: 'a@b.co',
      name: null,
      username: 'ada',
    })
  })
})

function page() {
  const window = new Window()
  const document = window.document as unknown as Document
  document.documentElement.lang = 'tr'
  return { window, document }
}

function fakeAuth(over: Partial<BrowserAuth> = {}) {
  const completed: Record<string, string>[] = []
  const asked: string[] = []
  const auth = {
    completeSignUp: async (fields: Record<string, string>) => {
      completed.push(fields)
      return { signedIn: true as const }
    },
    usernameAvailable: async (name: string) => {
      asked.push(name)
      return { available: true }
    },
    ...over,
  } as unknown as BrowserAuth
  return { auth, completed, asked }
}

const FIELDS: SignUpField[] = [
  USERNAME,
  { key: 'city', type: 'text', required: false, label: 'Şehir' },
]

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function submit(window: Window, document: Document) {
  const form = document.querySelector('form')!
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }) as never)
}

function type(window: Window, input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as never)
}

describe('signUpSheet', () => {
  it('draws a labelled modal dialog and focuses the first field', () => {
    const { document } = page()
    const before = document.createElement('button')
    document.body.appendChild(before)
    before.focus()
    void signUpSheet({ fields: FIELDS, auth: fakeAuth().auth, document })

    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const title = document.getElementById(dialog.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toBe('Kaydı tamamlayın')

    const inputs = Array.from(document.querySelectorAll('input'))
    expect(inputs.length).toBe(2)
    for (const input of inputs) {
      const label = document.querySelector(`label[for="${input.id}"]`)
      expect(label).not.toBeNull()
      const message = document.getElementById(input.getAttribute('aria-describedby')!)
      expect(message).not.toBeNull()
    }
    expect(inputs[0]!.getAttribute('aria-required')).toBe('true')
    expect(inputs[0]!.autocomplete).toBe('username')
    expect(document.querySelector(`label[for="${inputs[1]!.id}"]`)?.textContent).toContain(
      'isteğe bağlı',
    )
    expect(document.activeElement).toBe(inputs[0]!)
  })

  it('refuses an empty required field before sending, with the error tied to it', async () => {
    const { window, document } = page()
    const { auth, completed } = fakeAuth()
    void signUpSheet({ fields: FIELDS, auth, document })
    submit(window, document)
    await tick()
    const input = document.querySelector('input')!
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const message = document.getElementById(input.getAttribute('aria-describedby')!)!
    expect(message.textContent).toBe('Bu alanı doldurun.')
    expect(completed).toEqual([])
    expect(document.activeElement).toBe(input)
  })

  it('creates the account with the values and closes', async () => {
    const { window, document } = page()
    const { auth, completed } = fakeAuth()
    const done = signUpSheet({ fields: FIELDS, auth, document })
    const [name, city] = Array.from(document.querySelectorAll('input'))
    type(window, name!, ' S\u0327ule ')
    type(window, city!, '')
    submit(window, document)
    expect(await done).toEqual({ signedIn: true })
    expect(completed).toEqual([{ username: 'Şule' }])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('shows a taken username at its field and stays open', async () => {
    const { window, document } = page()
    const { auth } = fakeAuth({
      completeSignUp: async () => {
        throw new SignUpError(409, 'username_taken', { field: 'username' })
      },
    })
    void signUpSheet({ fields: FIELDS, auth, document })
    const input = document.querySelector('input')!
    type(window, input, 'ada')
    submit(window, document)
    await tick()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Bu kullanıcı adı alınmış.',
    )
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('resolves expired when the sign-up waited too long', async () => {
    const { window, document } = page()
    const { auth } = fakeAuth({
      completeSignUp: async () => {
        throw new SignUpError(410, 'pending_expired')
      },
    })
    const done = signUpSheet({ fields: FIELDS, auth, document })
    type(window, document.querySelector('input')!, 'ada')
    submit(window, document)
    expect(await done).toEqual({ signedIn: false, reason: 'expired' })
  })

  it('closes on Escape and gives focus back', async () => {
    const { window, document } = page()
    const before = document.createElement('button')
    document.body.appendChild(before)
    before.focus()
    const done = signUpSheet({ fields: FIELDS, auth: fakeAuth().auth, document })
    const dialog = document.querySelector('[role="dialog"]')!
    dialog.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as never,
    )
    expect(await done).toEqual({ signedIn: false, reason: 'cancelled' })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(before)
  })

  it('keeps Tab inside the dialog', () => {
    const { window, document } = page()
    void signUpSheet({ fields: FIELDS, auth: fakeAuth().auth, document })
    const dialog = document.querySelector('[role="dialog"]')!
    const buttons = Array.from(dialog.querySelectorAll('button'))
    const last = buttons[buttons.length - 1]!
    last.focus()
    dialog.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }) as never,
    )
    expect(document.activeElement).toBe(document.querySelector('input'))
    dialog.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }) as never,
    )
    expect(document.activeElement).toBe(last)
  })

  it('asks whether the username is free once the visitor stops typing', async () => {
    const { window, document } = page()
    const asked: string[] = []
    const { auth } = fakeAuth({
      usernameAvailable: async (name: string) => {
        asked.push(name)
        return { available: false, reason: 'taken' as const }
      },
    })
    void signUpSheet({ fields: FIELDS, auth, document, availabilityDelayMs: 5 })
    const input = document.querySelector('input')!
    type(window, input, 'ad')
    type(window, input, 'ada')
    type(window, input, 'adam')
    await tick(30)
    expect(asked).toEqual(['adam'])
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Bu kullanıcı adı alınmış.',
    )
  })

  it('waits after a rate limit, then checks the name again', async () => {
    const { window, document } = page()
    const asked: string[] = []
    const { auth } = fakeAuth({
      usernameAvailable: async (name: string) => {
        asked.push(name)
        if (asked.length === 1) throw new RateLimitedError(0.03)
        return { available: true }
      },
    })
    void signUpSheet({ fields: FIELDS, auth, document, availabilityDelayMs: 5 })
    const input = document.querySelector('input')!
    type(window, input, 'ada')
    await tick(15)
    expect(asked).toEqual(['ada'])
    await tick(60)
    expect(asked).toEqual(['ada', 'ada'])
    expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Bu kullanıcı adı boşta.',
    )
  })

  it('closes when the signal aborts', async () => {
    const { document } = page()
    const controller = new AbortController()
    const done = signUpSheet({
      fields: FIELDS,
      auth: fakeAuth().auth,
      document,
      signal: controller.signal,
    })
    controller.abort()
    expect(await done).toEqual({ signedIn: false, reason: 'cancelled' })
  })

  it('uses English texts on an English page', () => {
    const { document } = page()
    document.documentElement.lang = 'en'
    void signUpSheet({ fields: FIELDS, auth: fakeAuth().auth, document })
    expect(document.querySelector('h2')?.textContent).toBe('Finish signing up')
  })
})
