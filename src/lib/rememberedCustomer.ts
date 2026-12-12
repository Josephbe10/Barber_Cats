export interface RememberedCustomer {
  version: 2
  fullName: string
  phoneHash: string
  phoneSalt: string
  phoneLast4: string
  savedAt: number
  expiresAt: number
}

const STORAGE_KEY = 'barber-cats:remembered-customer:v2'
const LEGACY_STORAGE_KEY = 'barber-cats:remembered-customer:v1'
const HASH_CONTEXT = 'barber-cats:remembered-phone:v2'
const REMEMBER_DAYS = 180
const DAY_MS = 24 * 60 * 60 * 1000

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80)
}

/**
 * Teléfono canónico mexicano de 10 dígitos: acepta espacios, guiones y
 * prefijos +52 / 521. Sin esto, el mismo número con y sin lada internacional
 * se trataba como dos identidades distintas (formulario vs. chatbot).
 */
export function canonicalPhone(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3)
  if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2)
  return digits.length === 10 ? digits : ''
}

function sanitizePhone(raw: unknown): string {
  return canonicalPhone(raw)
}

export function firstNameOf(fullName: string): string {
  return sanitizeName(fullName).split(' ')[0] ?? ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function randomSalt(): string {
  const bytes = new Uint8Array(16)
  window.crypto.getRandomValues(bytes)
  return bytesToHex(bytes)
}

async function hashPhone(phone: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${HASH_CONTEXT}:${salt}:${phone}`)
  const digest = await window.crypto.subtle.digest('SHA-256', data)
  return bytesToHex(new Uint8Array(digest))
}

function validDates(savedAt: unknown, expiresAt: unknown): boolean {
  const now = Date.now()
  return (
    typeof savedAt === 'number' &&
    typeof expiresAt === 'number' &&
    Number.isFinite(savedAt) &&
    Number.isFinite(expiresAt) &&
    savedAt <= now + DAY_MS &&
    expiresAt > now
  )
}

async function buildProfile(input: {
  fullName: string
  phone: string
  savedAt?: number
  expiresAt?: number
}): Promise<RememberedCustomer | null> {
  const fullName = sanitizeName(input.fullName)
  const phone = sanitizePhone(input.phone)
  if (fullName.length < 2 || !phone || !window.crypto?.subtle) return null
  const now = Date.now()
  const phoneSalt = randomSalt()
  return {
    version: 2,
    fullName,
    phoneHash: await hashPhone(phone, phoneSalt),
    phoneSalt,
    phoneLast4: phone.slice(-4),
    savedAt: input.savedAt ?? now,
    expiresAt: input.expiresAt ?? now + REMEMBER_DAYS * DAY_MS,
  }
}

/**
 * Perfil mínimo guardado solo en este navegador después de una cita exitosa.
 * El teléfono completo no se guarda: solo una huella SHA-256 con sal local.
 * Nunca se consulta al servidor por teléfono para reconocer a un cliente.
 */
export async function loadRememberedCustomer(): Promise<RememberedCustomer | null> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed) || parsed.version !== 2) {
        clearRememberedCustomer()
        return null
      }
      const fullName = sanitizeName(parsed.fullName)
      const phoneHash = typeof parsed.phoneHash === 'string' ? parsed.phoneHash : ''
      const phoneSalt = typeof parsed.phoneSalt === 'string' ? parsed.phoneSalt : ''
      const phoneLast4 = typeof parsed.phoneLast4 === 'string' ? parsed.phoneLast4 : ''
      if (
        fullName.length < 2 ||
        !/^[a-f0-9]{64}$/.test(phoneHash) ||
        !/^[a-f0-9]{32}$/.test(phoneSalt) ||
        !/^\d{4}$/.test(phoneLast4) ||
        !validDates(parsed.savedAt, parsed.expiresAt)
      ) {
        clearRememberedCustomer()
        return null
      }
      return {
        version: 2,
        fullName,
        phoneHash,
        phoneSalt,
        phoneLast4,
        savedAt: parsed.savedAt as number,
        expiresAt: parsed.expiresAt as number,
      }
    }

    // Migración segura del formato anterior: se convierte a huella y se
    // elimina de inmediato el teléfono en texto plano.
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY)
    if (!legacyRaw) return null
    const legacy: unknown = JSON.parse(legacyRaw)
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    if (
      !isRecord(legacy) ||
      legacy.version !== 1 ||
      !validDates(legacy.savedAt, legacy.expiresAt)
    ) {
      return null
    }
    const migrated = await buildProfile({
      fullName: sanitizeName(legacy.fullName),
      phone: sanitizePhone(legacy.phone),
      savedAt: legacy.savedAt as number,
      expiresAt: legacy.expiresAt as number,
    })
    if (!migrated) return null
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated))
    return migrated
  } catch {
    return null
  }
}

export async function saveRememberedCustomer(input: {
  fullName: string
  phone: string
}): Promise<RememberedCustomer | null> {
  try {
    const profile = await buildProfile(input)
    if (!profile) return null
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile))
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    return profile
  } catch {
    return null
  }
}

export async function matchesRememberedPhone(
  profile: RememberedCustomer | null,
  rawPhone: string
): Promise<boolean> {
  if (!profile || !window.crypto?.subtle) return false
  const phone = sanitizePhone(rawPhone)
  if (!phone || phone.slice(-4) !== profile.phoneLast4) return false
  // Perfiles guardados antes de canonizar pudieron hashear la variante con
  // prefijo 52/521; se aceptan esas huellas para no perder el reconocimiento.
  const candidates = [phone, `52${phone}`, `521${phone}`]
  try {
    for (const candidate of candidates) {
      if ((await hashPhone(candidate, profile.phoneSalt)) === profile.phoneHash) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

export function clearRememberedCustomer(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Algunos navegadores bloquean el almacenamiento; la cita no debe fallar.
  }
}

export function maskedPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 4 ? `••• ${digits.slice(-4)}` : '•••'
}
