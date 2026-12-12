export interface RememberedCustomer {
  version: 1
  fullName: string
  phone: string
  savedAt: number
  expiresAt: number
}

const STORAGE_KEY = 'barber-cats:remembered-customer:v1'
const REMEMBER_DAYS = 180
const DAY_MS = 24 * 60 * 60 * 1000

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80)
}

function sanitizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const digits = raw.replace(/\D/g, '')
  return digits.length >= 10 && digits.length <= 15 ? digits : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Perfil mínimo guardado solo en este navegador después de una cita exitosa.
 * Nunca se consulta al servidor por teléfono para reconocer a un cliente.
 */
export function loadRememberedCustomer(): RememberedCustomer | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1) {
      clearRememberedCustomer()
      return null
    }

    const fullName = sanitizeName(parsed.fullName)
    const phone = sanitizePhone(parsed.phone)
    const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : NaN
    const expiresAt =
      typeof parsed.expiresAt === 'number' ? parsed.expiresAt : NaN
    const now = Date.now()

    if (
      fullName.length < 2 ||
      !phone ||
      !Number.isFinite(savedAt) ||
      !Number.isFinite(expiresAt) ||
      savedAt > now + DAY_MS ||
      expiresAt <= now
    ) {
      clearRememberedCustomer()
      return null
    }

    return { version: 1, fullName, phone, savedAt, expiresAt }
  } catch {
    return null
  }
}

export function saveRememberedCustomer(input: {
  fullName: string
  phone: string
}): RememberedCustomer | null {
  const fullName = sanitizeName(input.fullName)
  const phone = sanitizePhone(input.phone)
  if (fullName.length < 2 || !phone) return null

  const now = Date.now()
  const profile: RememberedCustomer = {
    version: 1,
    fullName,
    phone,
    savedAt: now,
    expiresAt: now + REMEMBER_DAYS * DAY_MS,
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile))
    return profile
  } catch {
    return null
  }
}

export function clearRememberedCustomer(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Algunos navegadores bloquean el almacenamiento; la cita no debe fallar.
  }
}

export function rememberedFirstName(profile: RememberedCustomer): string {
  return profile.fullName.split(' ')[0] ?? profile.fullName
}

export function maskedPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 4 ? `••• ${digits.slice(-4)}` : '•••'
}
