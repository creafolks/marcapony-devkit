import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir, storeFor, type LoginStorage, type SecretStore } from './login-store.js'

/**
 * The logins of `marcapony agency login`, apart from the app logins: another
 * credential, another index file, another keychain entry. The index holds no
 * secrets.
 */
export interface AgencyLoginRecord {
  apiRoot: string
  agencyId: string
  agencyName: string | null
  userEmail: string | null
  credentialId: string
  expiresAt: string
  storage: LoginStorage
}

type Key = Pick<AgencyLoginRecord, 'apiRoot' | 'agencyId'>

export function agencySecretKey(record: Key): string {
  return `${new URL(record.apiRoot).host}:agency:${record.agencyId}`
}

export class AgencyLoginIndex {
  constructor(private readonly dir: string = configDir()) {}

  private get path(): string {
    return join(this.dir, 'agency-logins.json')
  }

  all(): AgencyLoginRecord[] {
    if (!existsSync(this.path)) return []
    try {
      const list = JSON.parse(readFileSync(this.path, 'utf8')) as unknown
      return Array.isArray(list) ? (list as AgencyLoginRecord[]) : []
    } catch {
      return []
    }
  }

  forApi(apiRoot: string): AgencyLoginRecord[] {
    return this.all().filter((record) => record.apiRoot === apiRoot)
  }

  save(record: AgencyLoginRecord): void {
    this.write([...this.without(record), record])
  }

  remove(record: Key): void {
    this.write(this.without(record))
  }

  private without(record: Key): AgencyLoginRecord[] {
    return this.all().filter(
      (r) => !(r.apiRoot === record.apiRoot && r.agencyId === record.agencyId),
    )
  }

  private write(records: AgencyLoginRecord[]): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    writeFileSync(this.path, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 })
    try {
      chmodSync(this.path, 0o600)
    } catch {
      // Not supported on this filesystem (Windows): the user profile protects it.
    }
  }
}

export type AgencyStoreOf = (record: AgencyLoginRecord) => Promise<SecretStore | null>

export const agencyStoreOf: AgencyStoreOf = (record) => storeFor(record.storage)
