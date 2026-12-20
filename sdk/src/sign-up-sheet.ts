/**
 * The sign-up form in a dialog, without a framework. `verifyCode()` answers
 * `needsProfile` for a new address whose sign-up asks for more than the
 * e-mail; `signUpSheet()` asks for those fields over the app's own page and
 * finishes the sign-up, so the visitor never leaves the app.
 *
 * Styling is through CSS variables set anywhere above the sheet (`:root` is
 * fine): `--mp-sheet-bg`, `--mp-sheet-fg`, `--mp-sheet-primary`,
 * `--mp-sheet-primary-fg`, `--mp-sheet-error`, `--mp-sheet-radius` and
 * `--mp-sheet-font`. On narrow screens the dialog is a bottom sheet.
 */

import {
  auth as defaultAuth,
  type BrowserAuth,
  RateLimitedError,
  SignUpError,
  type SignUpField,
  type UsernameAvailability,
} from './browser.js'
import {
  type UsernameProblem,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  validateUsername,
} from './username.js'

/** Why a value is refused before it is sent. */
export type SignUpFieldProblem =
  | 'required'
  | 'email'
  | 'phone'
  | 'date'
  | 'option'
  | 'minLength'
  | 'maxLength'
  | 'pattern'
  | UsernameProblem

/** The texts of the sheet. Field labels come from the platform, in the visitor's language. */
export interface SignUpSheetMessages {
  title: string
  description: string
  submit: string
  cancel: string
  /** After the label of a field that may stay empty. */
  optional: string
  /** The empty first choice of a select field. */
  choose: string
  required: string
  email: string
  phone: string
  date: string
  option: string
  /** `{min}` is replaced with the number. */
  minLength: string
  /** `{max}` is replaced with the number. */
  maxLength: string
  pattern: string
  /** `{min}` and `{max}` are replaced with the limits. */
  usernameLength: string
  usernameCharacters: string
  usernameReserved: string
  usernameTaken: string
  usernameChecking: string
  usernameAvailable: string
  /** A refused value whose reason the sheet does not know. */
  invalid: string
  /** The sign-up could not be sent. */
  failed: string
}

const MESSAGES: Record<'en' | 'tr', SignUpSheetMessages> = {
  en: {
    title: 'Finish signing up',
    description: 'Your e-mail address is confirmed. A few more details and your account is ready.',
    submit: 'Create account',
    cancel: 'Cancel',
    optional: '(optional)',
    choose: 'Choose',
    required: 'Fill in this field.',
    email: 'Enter a valid e-mail address.',
    phone: 'Enter a valid phone number.',
    date: 'Enter a valid date.',
    option: 'Choose one of the options.',
    minLength: 'Use at least {min} characters.',
    maxLength: 'Use at most {max} characters.',
    pattern: 'This value is not in the expected format.',
    usernameLength: 'Use {min} to {max} characters.',
    usernameCharacters: 'Use letters, digits, _ . and - only, and do not start or end with . or -.',
    usernameReserved: 'This username cannot be used.',
    usernameTaken: 'This username is taken.',
    usernameChecking: 'Checking…',
    usernameAvailable: 'This username is free.',
    invalid: 'Check this field.',
    failed: 'Your account could not be created. Try again.',
  },
  tr: {
    title: 'Kaydı tamamlayın',
    description: 'E-posta adresiniz doğrulandı. Birkaç bilgiyle hesabınız hazır.',
    submit: 'Hesabı oluştur',
    cancel: 'Vazgeç',
    optional: '(isteğe bağlı)',
    choose: 'Seçin',
    required: 'Bu alanı doldurun.',
    email: 'Geçerli bir e-posta adresi yazın.',
    phone: 'Geçerli bir telefon numarası yazın.',
    date: 'Geçerli bir tarih girin.',
    option: 'Seçeneklerden birini seçin.',
    minLength: 'En az {min} karakter yazın.',
    maxLength: 'En fazla {max} karakter yazın.',
    pattern: 'Bu değer beklenen biçimde değil.',
    usernameLength: '{min} ile {max} karakter arasında olmalı.',
    usernameCharacters: 'Yalnızca harf, rakam, _ . ve - kullanın; . ya da - ile başlayıp bitmesin.',
    usernameReserved: 'Bu kullanıcı adı kullanılamaz.',
    usernameTaken: 'Bu kullanıcı adı alınmış.',
    usernameChecking: 'Kontrol ediliyor…',
    usernameAvailable: 'Bu kullanıcı adı boşta.',
    invalid: 'Bu alanı kontrol edin.',
    failed: 'Hesabınız oluşturulamadı. Yeniden deneyin.',
  },
}

export interface SignUpSheetOptions {
  /** The fields to ask for: `fields` of a `needsProfile` answer, or `signUpForm.fields`. */
  fields: SignUpField[]
  /** The helpers to finish the sign-up with. Defaults to the ready-made `auth`. */
  auth?: BrowserAuth
  /** Values to start with, by field key. */
  values?: Record<string, string>
  /**
   * The language of the sheet's own texts, `en` or `tr`. Defaults to the
   * page's `lang`, then English.
   */
  locale?: string
  /** Texts to use instead of the built-in ones. */
  messages?: Partial<SignUpSheetMessages>
  /** Closes the sheet, which then resolves as cancelled. */
  signal?: AbortSignal
  /** A nonce for the sheet's style element, for a page whose CSP asks for one. */
  nonce?: string
  /** How long to wait after typing before asking whether a username is free. */
  availabilityDelayMs?: number
  /** The document to draw in. Defaults to the global one. */
  document?: Document
}

/**
 * How the sheet closed. `cancelled`: the visitor closed it (or `signal`
 * aborted). `expired`: the sign-up waited too long; send a new code.
 */
export type SignUpSheetResult =
  | { signedIn: true }
  | { signedIn: false; reason: 'cancelled' | 'expired' }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^\+?[\d\s().-]+$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

function codePoints(value: string): number {
  return [...value].length
}

function matchesPattern(pattern: string, value: string): boolean {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u').test(value)
  } catch {
    // A pattern this browser cannot read is left to the platform.
    return true
  }
}

/**
 * Checks one value the way the sheet does before sending it. An app that
 * draws the fields itself can use it too; the platform checks again.
 */
export function checkSignUpField(field: SignUpField, input: string): SignUpFieldProblem | null {
  const value = input.trim()
  if (value === '') return field.required ? 'required' : null
  if (field.type === 'username') {
    const check = validateUsername(value)
    if (!check.ok) return check.reason
  }
  if (field.type === 'email' && !EMAIL.test(value)) return 'email'
  if (field.type === 'phone' && (!PHONE.test(value) || value.replace(/\D/g, '').length < 6)) {
    return 'phone'
  }
  if (field.type === 'date' && (!DATE.test(value) || Number.isNaN(Date.parse(value)))) {
    return 'date'
  }
  if (field.type === 'select' && field.options && !field.options.includes(value)) return 'option'
  const rules = field.validation
  if (rules?.minLength !== undefined && codePoints(value) < rules.minLength) return 'minLength'
  if (rules?.maxLength !== undefined && codePoints(value) > rules.maxLength) return 'maxLength'
  if (rules?.pattern && !matchesPattern(rules.pattern, value)) return 'pattern'
  return null
}

function describeProblem(
  problem: string,
  field: SignUpField | undefined,
  messages: SignUpSheetMessages,
): string {
  switch (problem) {
    case 'required':
      return messages.required
    case 'email':
      return messages.email
    case 'phone':
      return messages.phone
    case 'date':
      return messages.date
    case 'option':
      return messages.option
    case 'minLength':
      return messages.minLength.replace('{min}', String(field?.validation?.minLength ?? ''))
    case 'maxLength':
      return messages.maxLength.replace('{max}', String(field?.validation?.maxLength ?? ''))
    case 'pattern':
      return messages.pattern
    case 'length':
      return field?.type === 'username' || field === undefined
        ? messages.usernameLength
            .replace('{min}', String(USERNAME_MIN_LENGTH))
            .replace('{max}', String(USERNAME_MAX_LENGTH))
        : messages.invalid
    case 'characters':
      return messages.usernameCharacters
    case 'reserved':
      return messages.usernameReserved
    case 'taken':
      return messages.usernameTaken
    default:
      return messages.invalid
  }
}

const STYLE_ID = 'mp-sheet-style'

const STYLES = `
.mp-sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.45);
}
.mp-sheet {
  box-sizing: border-box;
  width: 100%;
  max-width: 420px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 24px;
  background: var(--mp-sheet-bg, #fff);
  color: var(--mp-sheet-fg, #111);
  border-radius: var(--mp-sheet-radius, 12px);
  font-family: var(--mp-sheet-font, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif);
  font-size: 15px;
  line-height: 1.45;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
}
.mp-sheet-title { margin: 0 0 4px; font-size: 18px; font-weight: 600; }
.mp-sheet-description { margin: 0 0 16px; opacity: 0.75; }
.mp-sheet-form { display: flex; flex-direction: column; gap: 14px; margin: 0; }
.mp-sheet-field { display: flex; flex-direction: column; gap: 4px; }
.mp-sheet-label { font-weight: 500; }
.mp-sheet-optional { font-weight: 400; opacity: 0.65; }
.mp-sheet-control {
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
  padding: 8px 10px;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
  border-radius: calc(var(--mp-sheet-radius, 12px) / 2);
}
textarea.mp-sheet-control { min-height: 80px; resize: vertical; }
.mp-sheet-control:focus-visible,
.mp-sheet-button:focus-visible {
  outline: 2px solid var(--mp-sheet-primary, #4f46e5);
  outline-offset: 2px;
}
.mp-sheet-control[aria-invalid='true'] { border-color: var(--mp-sheet-error, #b91c1c); }
.mp-sheet-message { margin: 0; min-height: 1em; font-size: 13px; opacity: 0.75; }
.mp-sheet-message.is-error { color: var(--mp-sheet-error, #b91c1c); opacity: 1; }
.mp-sheet-error { margin: 0; color: var(--mp-sheet-error, #b91c1c); }
.mp-sheet-error:empty { display: none; }
.mp-sheet-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.mp-sheet-button {
  min-height: 40px;
  padding: 8px 16px;
  font: inherit;
  font-weight: 500;
  color: inherit;
  background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
  border-radius: calc(var(--mp-sheet-radius, 12px) / 2);
  cursor: pointer;
}
.mp-sheet-button[data-primary] {
  color: var(--mp-sheet-primary-fg, #fff);
  background: var(--mp-sheet-primary, #4f46e5);
  border-color: var(--mp-sheet-primary, #4f46e5);
}
.mp-sheet-button:disabled { opacity: 0.6; cursor: default; }
@media (max-width: 640px) {
  .mp-sheet-backdrop { align-items: flex-end; padding: 0; }
  .mp-sheet {
    max-width: none;
    max-height: 90vh;
    border-radius: var(--mp-sheet-radius, 12px) var(--mp-sheet-radius, 12px) 0 0;
    padding-bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  }
  .mp-sheet-actions { flex-direction: column-reverse; }
  .mp-sheet-button { width: 100%; }
}
@media (prefers-reduced-motion: no-preference) {
  .mp-sheet { animation: mp-sheet-in 160ms ease-out; }
  @media (max-width: 640px) {
    .mp-sheet { animation-name: mp-sheet-up; }
  }
}
@keyframes mp-sheet-in { from { opacity: 0; transform: scale(0.98); } }
@keyframes mp-sheet-up { from { transform: translateY(100%); } }
`

const FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

let sheetCount = 0

function pickMessages(options: SignUpSheetOptions, doc: Document): SignUpSheetMessages {
  const lang = (options.locale ?? doc.documentElement?.lang ?? '').toLowerCase()
  const base = lang.startsWith('tr') ? MESSAGES.tr : MESSAGES.en
  return { ...base, ...options.messages }
}

function inputTypeOf(field: SignUpField): string {
  switch (field.type) {
    case 'email':
      return 'email'
    case 'phone':
      return 'tel'
    case 'date':
      return 'date'
    default:
      return 'text'
  }
}

/**
 * Opens the sign-up form over the page and resolves when it closes. On
 * submit it checks every field, asks the platform to create the account
 * (`completeSignUp()`) and resolves `{ signedIn: true }`; refused values are
 * shown at their field.
 */
export function signUpSheet(options: SignUpSheetOptions): Promise<SignUpSheetResult> {
  const doc = options.document ?? globalThis.document
  if (!doc) return Promise.reject(new TypeError('signUpSheet() needs a document'))
  const client = options.auth ?? defaultAuth
  const messages = pickMessages(options, doc)
  const delay = options.availabilityDelayMs ?? 400
  const id = `mp-sheet-${++sheetCount}`

  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style')
    style.id = STYLE_ID
    if (options.nonce) style.nonce = options.nonce
    style.textContent = STYLES
    doc.head.appendChild(style)
  }

  const previousFocus = doc.activeElement as HTMLElement | null
  let closed = false
  let busy = false

  const backdrop = doc.createElement('div')
  backdrop.className = 'mp-sheet-backdrop'
  const sheet = doc.createElement('div')
  sheet.className = 'mp-sheet'
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-modal', 'true')
  sheet.setAttribute('aria-labelledby', `${id}-title`)
  sheet.setAttribute('aria-describedby', `${id}-description`)
  backdrop.appendChild(sheet)

  const title = doc.createElement('h2')
  title.className = 'mp-sheet-title'
  title.id = `${id}-title`
  title.textContent = messages.title
  const description = doc.createElement('p')
  description.className = 'mp-sheet-description'
  description.id = `${id}-description`
  description.textContent = messages.description
  const form = doc.createElement('form')
  form.className = 'mp-sheet-form'
  form.noValidate = true
  sheet.append(title, description, form)

  interface Row {
    field: SignUpField
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    message: HTMLParagraphElement
  }
  const rows: Row[] = []

  options.fields.forEach((field, index) => {
    const controlId = `${id}-field-${index}`
    const wrapper = doc.createElement('div')
    wrapper.className = 'mp-sheet-field'
    const label = doc.createElement('label')
    label.className = 'mp-sheet-label'
    label.setAttribute('for', controlId)
    label.textContent = field.label
    if (!field.required) {
      const optional = doc.createElement('span')
      optional.className = 'mp-sheet-optional'
      optional.textContent = ` ${messages.optional}`
      label.appendChild(optional)
    }

    let control: Row['control']
    if (field.type === 'select') {
      const select = doc.createElement('select')
      const empty = doc.createElement('option')
      empty.value = ''
      empty.textContent = messages.choose
      select.appendChild(empty)
      for (const choice of field.options ?? []) {
        const option = doc.createElement('option')
        option.value = choice
        option.textContent = choice
        select.appendChild(option)
      }
      control = select
    } else if (field.type === 'textarea') {
      control = doc.createElement('textarea')
    } else {
      const input = doc.createElement('input')
      input.type = inputTypeOf(field)
      if (field.type === 'username') {
        input.autocomplete = 'username'
        input.setAttribute('autocapitalize', 'none')
        input.spellcheck = false
        input.maxLength = USERNAME_MAX_LENGTH
      } else if (field.key === 'firstName') {
        input.autocomplete = 'given-name'
      } else if (field.key === 'lastName') {
        input.autocomplete = 'family-name'
      } else if (field.type === 'email') {
        input.autocomplete = 'email'
      } else if (field.type === 'phone') {
        input.autocomplete = 'tel'
      }
      control = input
    }
    control.id = controlId
    control.name = field.key
    control.className = 'mp-sheet-control'
    if (field.required) {
      control.required = true
      control.setAttribute('aria-required', 'true')
    }
    const message = doc.createElement('p')
    message.className = 'mp-sheet-message'
    message.id = `${controlId}-message`
    message.setAttribute('aria-live', 'polite')
    control.setAttribute('aria-describedby', message.id)
    const start = options.values?.[field.key]
    if (start !== undefined) control.value = start

    wrapper.append(label, control, message)
    form.appendChild(wrapper)
    rows.push({ field, control, message })
  })

  const formError = doc.createElement('p')
  formError.className = 'mp-sheet-error'
  formError.setAttribute('role', 'alert')
  const actions = doc.createElement('div')
  actions.className = 'mp-sheet-actions'
  const cancel = doc.createElement('button')
  cancel.type = 'button'
  cancel.className = 'mp-sheet-button'
  cancel.textContent = messages.cancel
  const submit = doc.createElement('button')
  submit.type = 'submit'
  submit.className = 'mp-sheet-button'
  submit.setAttribute('data-primary', '')
  submit.textContent = messages.submit
  actions.append(cancel, submit)
  form.append(formError, actions)

  function setMessage(row: Row, text: string, isError: boolean) {
    row.message.textContent = text
    row.message.classList.toggle('is-error', isError && text !== '')
    if (isError && text !== '') row.control.setAttribute('aria-invalid', 'true')
    else row.control.removeAttribute('aria-invalid')
  }

  function check(row: Row): boolean {
    const problem = checkSignUpField(row.field, row.control.value)
    if (problem) {
      setMessage(row, describeProblem(problem, row.field, messages), true)
      return false
    }
    if (row.control.getAttribute('aria-invalid') === 'true') setMessage(row, '', false)
    return true
  }

  const timers = new Map<Row, ReturnType<typeof setTimeout>>()
  const latest = new Map<Row, number>()
  let checks = 0
  // After a 429 no availability check is sent until this time; the platform
  // checks the name again on submit anyway.
  let pausedUntil = 0

  function scheduleAvailability(row: Row) {
    const timer = timers.get(row)
    if (timer) clearTimeout(timer)
    const ticket = ++checks
    latest.set(row, ticket)
    const local = validateUsername(row.control.value)
    // While typing, a name that breaks the rule says nothing; leaving the
    // field or submitting shows why.
    setMessage(row, '', false)
    if (!local.ok) return
    const wait = Math.max(delay, pausedUntil - Date.now())
    timers.set(
      row,
      setTimeout(() => {
        if (latest.get(row) !== ticket || closed) return
        setMessage(row, messages.usernameChecking, false)
        client
          .usernameAvailable(local.value)
          .then((answer: UsernameAvailability) => {
            if (latest.get(row) !== ticket || closed) return
            if (answer.available) setMessage(row, messages.usernameAvailable, false)
            else
              setMessage(row, describeProblem(answer.reason ?? 'taken', row.field, messages), true)
          })
          .catch((err: unknown) => {
            if (latest.get(row) !== ticket || closed) return
            setMessage(row, '', false)
            if (err instanceof RateLimitedError) {
              pausedUntil = Date.now() + err.retryAfterSeconds * 1000
              // Check the name once the wait is over, unless the visitor typed again.
              scheduleAvailability(row)
            }
          })
      }, wait),
    )
  }

  for (const row of rows) {
    if (row.field.type === 'username') {
      row.control.addEventListener('input', () => scheduleAvailability(row))
    } else {
      row.control.addEventListener('input', () => {
        if (row.control.getAttribute('aria-invalid') === 'true') check(row)
      })
    }
    // Leaving a filled field says what is wrong with it; an empty one waits
    // for submit, so tabbing through the form does not fill it with errors.
    row.control.addEventListener('blur', () => {
      if (closed || row.control.value.trim() === '') return
      const problem = checkSignUpField(row.field, row.control.value)
      if (problem) setMessage(row, describeProblem(problem, row.field, messages), true)
    })
  }

  let resolveSheet: (result: SignUpSheetResult) => void = () => {}
  const result = new Promise<SignUpSheetResult>((resolve) => {
    resolveSheet = resolve
  })

  function close(outcome: SignUpSheetResult) {
    if (closed) return
    closed = true
    for (const timer of timers.values()) clearTimeout(timer)
    doc.removeEventListener('focusin', keepFocus, true)
    options.signal?.removeEventListener('abort', onAbort)
    backdrop.remove()
    if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
      previousFocus.focus()
    }
    resolveSheet(outcome)
  }

  function focusables(): HTMLElement[] {
    return Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE))
  }

  function keepFocus(event: FocusEvent) {
    const target = event.target as Node | null
    if (target && !sheet.contains(target)) focusables()[0]?.focus()
  }

  function onAbort() {
    close({ signedIn: false, reason: 'cancelled' })
  }

  sheet.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (!busy) close({ signedIn: false, reason: 'cancelled' })
      return
    }
    if (event.key !== 'Tab') return
    const items = focusables()
    if (items.length === 0) return
    const first = items[0]!
    const last = items[items.length - 1]!
    const active = doc.activeElement
    if (event.shiftKey && (active === first || !sheet.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  })
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop && !busy) close({ signedIn: false, reason: 'cancelled' })
  })
  cancel.addEventListener('click', () => {
    if (!busy) close({ signedIn: false, reason: 'cancelled' })
  })

  function setBusy(value: boolean) {
    busy = value
    submit.disabled = value
    cancel.disabled = value
    sheet.setAttribute('aria-busy', value ? 'true' : 'false')
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (busy) return
    formError.textContent = ''
    let firstInvalid: Row | null = null
    for (const row of rows) {
      if (!check(row) && !firstInvalid) firstInvalid = row
    }
    if (firstInvalid) {
      firstInvalid.control.focus()
      return
    }
    const values: Record<string, string> = {}
    for (const row of rows) {
      const raw = row.control.value.trim()
      if (raw === '') continue
      if (row.field.type === 'username') {
        const name = validateUsername(raw)
        values[row.field.key] = name.ok ? name.value : raw
      } else {
        values[row.field.key] = raw
      }
    }
    setBusy(true)
    client
      .completeSignUp(values)
      .then(() => close({ signedIn: true }))
      .catch((err: unknown) => {
        setBusy(false)
        if (err instanceof SignUpError) {
          if (err.code === 'pending_expired') {
            close({ signedIn: false, reason: 'expired' })
            return
          }
          const key = err.code === 'username_taken' ? 'username' : err.field
          const row =
            rows.find((r) => r.field.key === key) ??
            (err.code === 'username_taken'
              ? rows.find((r) => r.field.type === 'username')
              : undefined)
          const text = describeProblem(
            err.code === 'username_taken' ? 'taken' : (err.reason ?? ''),
            row?.field,
            messages,
          )
          if (row) {
            setMessage(row, text, true)
            row.control.focus()
          } else {
            formError.textContent = text
          }
          return
        }
        formError.textContent = messages.failed
      })
  })

  doc.body.appendChild(backdrop)
  doc.addEventListener('focusin', keepFocus, true)
  if (options.signal) {
    if (options.signal.aborted) onAbort()
    else options.signal.addEventListener('abort', onAbort)
  }
  if (!closed) (rows[0]?.control ?? submit).focus()
  return result
}
