import { supabase } from '../lib/supabase'
import { canonicalPhone } from '../lib/rememberedCustomer'

export { canonicalPhone }

// Sin valores personales de respaldo: deben definirse en el entorno de despliegue.
// VITE_* queda visible en el bundle; la autorización real sigue siendo RLS en Supabase.
export const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || '')
  .trim()
  .toLowerCase()

export const ADMIN_DEMO_PHONE = (
  import.meta.env.VITE_ADMIN_WHATSAPP || ''
).trim()

export const BUSINESS_TIMEZONE = 'America/Mexico_City'

export interface ServiceItem {
  id: string
  name: string
  price: number
  duration_minutes: number
  active: boolean
}

export interface Customer {
  id: string
  full_name: string
  phone: string
  marketing_opt_in: boolean
  created_at: string
  /** Archivo reversible (SQL_ADMIN_CLIENTES_REPORTES.sql); null = activo. */
  archived_at?: string | null
  archived_reason?: string | null
}

export interface DashboardReset {
  id: string
  reset_at: string
  period_start: string | null
  summary: Record<string, unknown>
  created_by: string | null
  created_at: string
}

export interface LoyaltyAccount {
  id: string
  customer_id: string
  visits_count: number
  completed_cards_count?: number | null
  facial_reward_available: boolean
  free_cut_reward_available: boolean
  updated_at: string
}

export interface LoyaltyEvent {
  id: string
  customer_id: string
  appointment_id: string | null
  event_type: 'visit_added' | 'facial_redeemed' | 'cut_redeemed' | string
  notes: string | null
  created_at: string
  customer?: Pick<Customer, 'full_name' | 'phone'> | null
}

export interface Appointment {
  id: string
  customer_id: string
  service_id: string
  start_at: string
  end_at: string
  status: 'confirmed' | 'completed' | 'cancelled' | string
  final_price: number
  reminder_sent: boolean
  created_at: string
  customer?: Customer | null
  service?: ServiceItem | null
}

export interface PromotionItem {
  id: string
  title: string
  message: string
  promo_date: string | null
  promo_price: number | null
  active: boolean
  created_at: string
}

export interface DateOption {
  dateStr: string
  dayShort: string
  dayNumber: string
  monthShort: string
  label: string
  isToday: boolean
  isThursday: boolean
}

export interface TimeSlot {
  value: string // HH:mm (24h)
  label: string // 10:00 AM
  period: 'Mañana' | 'Tarde' | 'Noche'
  available: boolean
  reason?: string
}

export const SHOP_OPEN_HOUR = 10 // 10:00 AM
export const SHOP_CLOSE_HOUR = 21 // 9:00 PM
export const DAILY_TOTAL_SLOTS = (SHOP_CLOSE_HOUR - SHOP_OPEN_HOUR) * 2 // 22 turnos de 30 min

// Coordenadas exactas del local para mapa y navegación.
export const SHOP_ADDRESS = {
  label: 'Ubicación de The Barber Cats',
  addressLine: '19.815908, -97.359655',
  reference: 'Abre cómo llegar en tu aplicación de mapas preferida.',
  appleMapsUrl: 'https://maps.apple.com/?daddr=19.815908,-97.359655',
  googleMapsUrl: 'https://www.google.com/maps/dir/?api=1&destination=19.815908%2C-97.359655',
  googleMapsEmbedUrl: 'https://maps.google.com/maps?ll=19.815908,-97.359655&z=16&output=embed',
  wazeUrl: 'https://www.waze.com/ul?ll=19.815908%2C-97.359655&navigate=yes',
}

const FALLBACK_SERVICES: ServiceItem[] = [
  {
    id: 'fallback-corte',
    name: 'Corte de caballero',
    price: 150,
    duration_minutes: 30,
    active: true,
  },
  {
    id: 'fallback-promo',
    name: 'Promo Jueves Estudiantes',
    price: 100,
    duration_minutes: 30,
    active: true,
  },
  {
    // Precio provisional de demostración (investigado el 2026-12-17):
    // debe confirmarlo Karen antes de venderlo como precio definitivo.
    // El servicio reservable real se crea en Supabase con
    // supabase/SQL_ALACIADO_PERMANENTE.sql.
    id: 'fallback-alaciado-permanente',
    name: 'Alaciado Permanente (precio aprox.)',
    price: 600,
    duration_minutes: 120,
    active: true,
  },
]

export const PRODUCTION_SECURITY_SQL = `-- Ejecuta este script en Supabase -> SQL Editor -> New Query
-- 1. Índice único anti-empalmes
create unique index if not exists unique_active_appointment_slot
  on public.appointments (start_at)
  where status <> 'cancelled';

-- 2. Tabla de promociones
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  promo_date date,
  promo_price numeric(10,2),
  active boolean default true,
  created_at timestamptz default now()
);

-- (Para el script completo con RPCs y políticas RLS, abre supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql de tu proyecto)`

export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '')
}

export function isValidPhone(raw: string): boolean {
  // Acepta 10 dígitos y variantes +52/521; la identidad es el canónico.
  return canonicalPhone(raw).length === 10
}

export function formatPhoneDisplay(raw: string): string {
  const digits = normalizePhone(raw)
  if (digits.length === 10) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`
  }
  if (digits.length === 13 && digits.startsWith('521')) {
    const local = digits.slice(3)
    return `+52 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`
  }
  if (digits.length === 12 && digits.startsWith('52')) {
    const local = digits.slice(2)
    return `+52 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`
  }
  return raw
}

export function normalizeWhatsAppPhone(raw: string): string {
  const digits = normalizePhone(raw)
  if (digits.length === 10) {
    return `521${digits}`
  }
  if (digits.length === 12 && digits.startsWith('52')) {
    return `521${digits.slice(2)}`
  }
  return digits
}

export function buildWhatsAppUrl(rawPhone: string, text: string): string {
  const intlPhone = normalizeWhatsAppPhone(rawPhone)
  return `https://api.whatsapp.com/send?phone=${encodeURIComponent(intlPhone)}&text=${encodeURIComponent(text)}`
}

export function isThursdayService(
  service: Pick<ServiceItem, 'name'> | null | undefined
): boolean {
  if (!service) return false
  return service.name.toLowerCase().includes('jueves')
}

export function isDateThursday(dateStr: string): boolean {
  if (!dateStr) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12, 0, 0))
  return dt.getUTCDay() === 4
}

export function formatTime12h(hour24: number, minute: number): string {
  const suffix = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`
}

/**
 * Convierte cualquier Date o ISO timestamp a fecha YYYY-MM-DD en zona horaria America/Mexico_City.
 * Evita que citas nocturnas en México salten al día siguiente por diferencia UTC.
 */
export function toMexicoDateStr(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026'
  const month = parts.find((p) => p.type === 'month')?.value ?? '01'
  const day = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${year}-${month}-${day}`
}

export function toLocalDateStr(date: Date): string {
  return toMexicoDateStr(date)
}

export function getMexicoHour(iso: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso))
  const raw = Number(parts.find((p) => p.type === 'hour')?.value ?? '12')
  return raw === 24 ? 0 : raw
}

export function buildMexicoIso(dateStr: string, timeValue: string): string {
  const [hh, mm] = timeValue.split(':')
  const hourPadded = String(Number(hh ?? 10)).padStart(2, '0')
  const minPadded = String(Number(mm ?? 0)).padStart(2, '0')
  // Centro de México (America/Mexico_City) opera de forma permanente en UTC-6
  return new Date(`${dateStr}T${hourPadded}:${minPadded}:00-06:00`).toISOString()
}

export function formatTimeFromIso(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: BUSINESS_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso))
}

export function formatDateLong(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12, 0, 0))
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date)
}

export function formatDateTimeShort(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: BUSINESS_TIMEZONE,
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso))
}

export function getAvailableDates(daysCount = 21): DateOption[] {
  const days: DateOption[] = []
  const todayStr = toMexicoDateStr(new Date())
  const [baseY, baseM, baseD] = todayStr.split('-').map(Number)

  const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const monthNames = [
    'Ene',
    'Feb',
    'Mar',
    'Abr',
    'May',
    'Jun',
    'Jul',
    'Ago',
    'Sep',
    'Oct',
    'Nov',
    'Dic',
  ]

  for (let i = 0; i < daysCount; i++) {
    const dt = new Date(
      Date.UTC(baseY ?? 2026, (baseM ?? 1) - 1, (baseD ?? 1) + i, 12, 0, 0)
    )
    const y = dt.getUTCFullYear()
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
    const d = String(dt.getUTCDate()).padStart(2, '0')
    const dateStr = `${y}-${m}-${d}`
    const dow = dt.getUTCDay()
    const dayShort = dayNames[dow] ?? ''
    const monthShort = monthNames[dt.getUTCMonth()] ?? ''
    const dayNumber = String(dt.getUTCDate())

    let label = `${dayShort} ${dayNumber} ${monthShort}`
    if (i === 0) label = 'Hoy'
    if (i === 1) label = 'Mañana'

    days.push({
      dateStr,
      dayShort,
      dayNumber,
      monthShort,
      label,
      isToday: i === 0,
      isThursday: dow === 4,
    })
  }
  return days
}

export function generateDaySlots(
  dateStr: string,
  bookedAppointments: Array<{ start_at: string; end_at: string; status: string }>,
  durationMinutes = 30
): TimeSlot[] {
  const nowMs = Date.now()
  const slots: TimeSlot[] = []

  const openTotalMinutes = SHOP_OPEN_HOUR * 60
  const closeTotalMinutes = SHOP_CLOSE_HOUR * 60

  for (
    let mins = openTotalMinutes;
    mins + durationMinutes <= closeTotalMinutes;
    mins += 30
  ) {
    const hour24 = Math.floor(mins / 60)
    const minute = mins % 60
    const timeValue = `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    const slotStartMs = new Date(buildMexicoIso(dateStr, timeValue)).getTime()
    const slotEndMs = slotStartMs + durationMinutes * 60_000

    const isPast = slotStartMs <= nowMs + 5 * 60_000
    const overlapsBooked = bookedAppointments.some((appt) => {
      if (appt.status === 'cancelled') return false
      const apptStart = new Date(appt.start_at).getTime()
      const apptEnd = new Date(appt.end_at).getTime()
      return slotStartMs < apptEnd && slotEndMs > apptStart
    })

    let period: TimeSlot['period'] = 'Mañana'
    if (hour24 >= 12 && hour24 < 18) period = 'Tarde'
    if (hour24 >= 18) period = 'Noche'

    slots.push({
      value: timeValue,
      label: formatTime12h(hour24, minute),
      period,
      available: !isPast && !overlapsBooked,
      reason: isPast ? 'Pasado' : overlapsBooked ? 'Reservado' : undefined,
    })
  }

  return slots
}

export async function fetchServices(): Promise<ServiceItem[]> {
  const { data, error } = await supabase
    .from('services')
    .select('id, name, price, duration_minutes, active')
    .eq('active', true)
    .order('price', { ascending: false })

  if (error || !data || data.length === 0) {
    return FALLBACK_SERVICES
  }

  return data.map((row) => ({
    ...row,
    price: Number(row.price),
  }))
}

export async function fetchAppointmentsByDate(
  dateStr: string
): Promise<Array<{ start_at: string; end_at: string; status: string }>> {
  // Solo RPC: nunca leer appointments directamente desde un cliente público.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'get_booked_slots',
    { p_date: dateStr }
  )

  if (rpcError || !Array.isArray(rpcData)) {
    throw new Error(
      'No se pudieron consultar los horarios de forma segura. Inténtalo de nuevo.'
    )
  }

  return rpcData as Array<{ start_at: string; end_at: string; status: string }>
}

export function subscribeToAppointmentsChanges(onChange: () => void): () => void {
  const channel = supabase
    .channel(`appointments-live-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'appointments' },
      () => {
        onChange()
      }
    )
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export function subscribeToAllBusinessChanges(onChange: () => void): () => void {
  const channel = supabase
    .channel(`admin-business-live-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'appointments' },
      () => onChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'customers' },
      () => onChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'loyalty_accounts' },
      () => onChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'loyalty_events' },
      () => onChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'promotions' },
      () => onChange()
    )
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export function subscribeToPromotionsChanges(onChange: () => void): () => void {
  const channel = supabase
    .channel(`promotions-live-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'promotions' },
      () => {
        onChange()
      }
    )
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export interface CreateBookingPayload {
  fullName: string
  phone: string
  service: ServiceItem
  dateStr: string
  timeValue: string // HH:mm
  marketingOptIn?: boolean
  promoPriceOverride?: number | null
  promoId?: string | null
}

export interface BookingResult {
  appointment: Pick<
    Appointment,
    'id' | 'service_id' | 'start_at' | 'end_at' | 'status' | 'final_price'
  >
  customer: Pick<Customer, 'full_name' | 'phone'>
  loyalty: null
  isReturningCustomer: boolean
}

export async function createBooking(
  payload: CreateBookingPayload
): Promise<BookingResult> {
  const cleanPhone = canonicalPhone(payload.phone)
  if (!isValidPhone(cleanPhone)) {
    throw new Error('Ingresa un número de teléfono válido de al menos 10 dígitos.')
  }

  const cleanName = payload.fullName.trim().slice(0, 80)
  if (cleanName.length < 2) {
    throw new Error('Ingresa tu nombre completo para registrar la cita.')
  }

  if (isThursdayService(payload.service) && !isDateThursday(payload.dateStr)) {
    throw new Error(
      'La Promo Jueves Estudiantes es exclusiva de los días jueves. Elige un jueves o selecciona otro servicio.'
    )
  }

  const startAtIso = buildMexicoIso(payload.dateStr, payload.timeValue)
  if (new Date(startAtIso).getTime() <= Date.now()) {
    throw new Error('Ese horario ya pasó. Elige una hora futura disponible.')
  }

  let serviceId = payload.service.id
  if (serviceId.startsWith('fallback-')) {
    const realServices = await fetchServices()
    const matched = realServices.find((s) => s.name === payload.service.name)
    if (!matched || matched.id.startsWith('fallback-')) {
      throw new Error(
        'No se encontraron los servicios en Supabase. Verifica la tabla services.'
      )
    }
    serviceId = matched.id
  }

  // Única vía de escritura pública: RPC validado en servidor.
  // Si falta o falla, se falla cerrado; no hay respaldo directo a tablas.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'create_public_booking',
    {
      p_full_name: cleanName,
      p_phone: cleanPhone,
      p_service_id: serviceId,
      p_start_at: startAtIso,
      p_marketing_opt_in: payload.marketingOptIn ?? false,
      p_promo_id: payload.promoId ?? null,
    }
  )

  if (rpcError) {
    throw new Error(rpcError.message)
  }
  if (!rpcData || typeof rpcData !== 'object') {
    throw new Error('No se pudo confirmar la reservación. Inténtalo de nuevo.')
  }

  const result = rpcData as BookingResult
  if (!result.appointment || !result.customer) {
    throw new Error('No se pudo confirmar la reservación. Inténtalo de nuevo.')
  }
  return result
}

/* ==================== WHATSAPP HELPERS ==================== */

export function buildWhatsAppPromoLink(
  rawPhone: string,
  customerName: string,
  promo: PromotionItem,
  bookingUrl: string
): string {
  const separator = bookingUrl.includes('?') ? '&' : '?'
  const promoLink = `${bookingUrl}${separator}promo=${encodeURIComponent(promo.id)}`
  const datePart = promo.promo_date
    ? ` Válida el ${formatDateLong(promo.promo_date)}.`
    : ''
  const pricePart =
    promo.promo_price !== null ? ` Precio especial: $${promo.promo_price}.` : ''
  const text = `¡Hola ${customerName}! 🐱💈 En *The Barber Cats* tenemos promoción para ti: *${promo.title}* — ${promo.message}${pricePart}${datePart} Agenda tu lugar aquí: ${promoLink}`
  return buildWhatsAppUrl(rawPhone, text)
}

export function buildWhatsAppAppointmentLink(
  appt: Appointment,
  loyaltyUrl: string
): string {
  const name = appt.customer?.full_name ?? 'Cliente'
  const phone = appt.customer?.phone ?? ''
  const serviceName = appt.service?.name ?? 'Servicio de barbería'
  const dateStr = toMexicoDateStr(appt.start_at)
  const dateLabel = formatDateLong(dateStr)
  const timeLabel = formatTimeFromIso(appt.start_at)
  const text = `¡Hola ${name}! 🐱💈 Te confirmamos tu cita en *The Barber Cats*:
✂️ Servicio: *${serviceName}* ($${appt.final_price})
📅 Fecha: *${dateLabel}*
⏰ Hora: *${timeLabel}*

Consulta tus sellos aquí: ${loyaltyUrl}`
  return buildWhatsAppUrl(phone, text)
}

export function buildWhatsAppLoyaltyLink(
  customer: CustomerWithLoyalty,
  bookingUrl: string
): string {
  const visits = customer.loyalty?.visits_count ?? 0
  const completedCards = customer.loyalty?.completed_cards_count
  let rewardText = `Llevas *${visits}/10 sellos* en tu tarjeta actual${
    typeof completedCards === 'number'
      ? ` y *${completedCards} tarjeta(s) completada(s)*`
      : ''
  }.`
  if (customer.loyalty?.free_cut_reward_available) {
    rewardText = '¡Tienes un *CORTE GRATIS* desbloqueado por tu 10.ª visita!'
  } else if (customer.loyalty?.facial_reward_available) {
    rewardText = '¡Tienes un *FACIAL GRATIS* desbloqueado por tu 5.ª visita!'
  }
  const text = `¡Hola ${customer.full_name}! 🐱💈 Gracias por ser parte de *The Barber Cats*. ${rewardText} Agenda tu próxima visita aquí: ${bookingUrl}`
  return buildWhatsAppUrl(customer.phone, text)
}

/* ==================== PROMOCIONES Y ALERTAS ==================== */

export async function fetchActivePromotions(): Promise<{
  promotions: PromotionItem[]
  tableMissing: boolean
}> {
  const today = toMexicoDateStr(new Date())
  const { data, error } = await supabase
    .from('promotions')
    .select('*')
    .eq('active', true)
    .order('created_at', { ascending: false })

  if (error) {
    if (error.code === 'PGRST205' || error.message.includes('promotions')) {
      return { promotions: [], tableMissing: true }
    }
    return { promotions: [], tableMissing: false }
  }

  const valid = ((data ?? []) as PromotionItem[]).filter(
    (p) => !p.promo_date || p.promo_date >= today
  )
  return { promotions: valid, tableMissing: false }
}

export async function fetchAllPromotions(): Promise<{
  promotions: PromotionItem[]
  tableMissing: boolean
}> {
  const { data, error } = await supabase
    .from('promotions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(30)

  if (error) {
    if (error.code === 'PGRST205' || error.message.includes('promotions')) {
      return { promotions: [], tableMissing: true }
    }
    throw new Error(`No se pudieron cargar las promociones: ${error.message}`)
  }

  return { promotions: (data ?? []) as PromotionItem[], tableMissing: false }
}

export async function createPromotion(payload: {
  title: string
  message: string
  promoDate?: string
  promoPrice?: number | null
}): Promise<PromotionItem> {
  const { data, error } = await supabase
    .from('promotions')
    .insert({
      title: payload.title.trim(),
      message: payload.message.trim(),
      promo_date: payload.promoDate || null,
      promo_price:
        typeof payload.promoPrice === 'number' && payload.promoPrice > 0
          ? payload.promoPrice
          : null,
      active: true,
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(
      error?.message ?? 'No se pudo publicar la promoción en Supabase.'
    )
  }

  return data as PromotionItem
}

export async function togglePromotionActive(
  id: string,
  active: boolean
): Promise<void> {
  const { error } = await supabase
    .from('promotions')
    .update({ active })
    .eq('id', id)
  if (error) {
    throw new Error(`No se pudo actualizar la promoción: ${error.message}`)
  }
}

export async function deletePromotion(id: string): Promise<void> {
  const { error } = await supabase.from('promotions').delete().eq('id', id)
  if (error) {
    throw new Error(`No se pudo eliminar la promoción: ${error.message}`)
  }
}

/* ==================== ADMINISTRACIÓN ==================== */

export interface CustomerWithLoyalty extends Customer {
  loyalty: LoyaltyAccount | null
  appointmentsCount: number
  completedCount: number
  /** Fecha de emisión/renovación del QR privado; null si no tiene QR activo. */
  loyaltyCardIssuedAt: string | null
}

export interface AdminOverviewData {
  appointments: Appointment[]
  customers: CustomerWithLoyalty[]
  events: LoyaltyEvent[]
  services: ServiceItem[]
  promotions: PromotionItem[]
  promotionsTableMissing: boolean
  securityRpcReady: boolean
  /** false si aún no se ejecutó supabase/SQL_TARJETA_QR.sql en Supabase. */
  loyaltyQrReady: boolean
  /** Cortes de contadores, del más reciente al más antiguo. */
  dashboardResets: DashboardReset[]
  /** false si aún no se ejecutó supabase/SQL_ADMIN_CLIENTES_REPORTES.sql. */
  adminReportsReady: boolean
}

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  const [
    appts,
    customers,
    { data: loyalties, error: loyErr },
    { data: events, error: evErr },
    services,
    promoRes,
    rpcProbe,
    tokenRes,
    resetsRes,
  ] = await Promise.all([
    fetchAllAdminAppointments(),
    fetchAllAdminCustomers(),
    supabase.from('loyalty_accounts').select('*'),
    supabase
      .from('loyalty_events')
      .select('*, customer:customers(full_name, phone)')
      .order('created_at', { ascending: false })
      .limit(150),
    fetchServices(),
    fetchAllPromotions(),
    supabase.rpc('get_booked_slots', { p_date: toMexicoDateStr(new Date()) }),
    // Solo metadatos de emisión; el hash nunca se necesita en el panel.
    // Si la tabla aún no existe (SQL_TARJETA_QR sin ejecutar), se degrada
    // sin romper el resto del panel.
    supabase
      .from('loyalty_card_tokens')
      .select('customer_id, updated_at'),
    supabase
      .from('dashboard_resets')
      .select('*')
      .order('reset_at', { ascending: false })
      .limit(24),
  ])

  if (loyErr) throw new Error(`Error al cargar tarjetas: ${loyErr.message}`)
  if (evErr) throw new Error(`Error al cargar historial: ${evErr.message}`)

  const loyaltyMap = new Map<string, LoyaltyAccount>()
  for (const l of (loyalties ?? []) as LoyaltyAccount[]) {
    loyaltyMap.set(l.customer_id, l)
  }

  const countMap = new Map<string, { total: number; completed: number }>()
  for (const a of appts) {
    const prev = countMap.get(a.customer_id) ?? { total: 0, completed: 0 }
    prev.total += 1
    if (a.status === 'completed') prev.completed += 1
    countMap.set(a.customer_id, prev)
  }

  const tokenMap = new Map<string, string>()
  if (!tokenRes.error) {
    for (const t of (tokenRes.data ?? []) as {
      customer_id: string
      updated_at: string
    }[]) {
      tokenMap.set(t.customer_id, t.updated_at)
    }
  }

  const enrichedCustomers: CustomerWithLoyalty[] = (
    customers
  ).map((c) => ({
    ...c,
    loyalty: loyaltyMap.get(c.id) ?? null,
    appointmentsCount: countMap.get(c.id)?.total ?? 0,
    completedCount: countMap.get(c.id)?.completed ?? 0,
    loyaltyCardIssuedAt: tokenMap.get(c.id) ?? null,
  }))

  return {
    appointments: appts,
    customers: enrichedCustomers,
    events: (events ?? []) as LoyaltyEvent[],
    services,
    promotions: promoRes.promotions,
    promotionsTableMissing: promoRes.tableMissing,
    securityRpcReady: !rpcProbe.error,
    loyaltyQrReady: !tokenRes.error,
    dashboardResets: resetsRes.error
      ? []
      : ((resetsRes.data ?? []) as DashboardReset[]),
    adminReportsReady: !resetsRes.error,
  }
}

/* ==================== CLIENTES: ARCHIVO Y CORTES ====================
 * Requieren supabase/SQL_ADMIN_CLIENTES_REPORTES.sql. Sin ese SQL las
 * funciones fallan con un mensaje claro: nunca se finge persistencia
 * local, porque Karen podría perder el corte al cambiar de equipo.
 */

const ADMIN_REPORTS_SQL_HINT =
  'Falta ejecutar supabase/SQL_ADMIN_CLIENTES_REPORTES.sql en Supabase (SQL Editor) para activar archivo de clientes y reinicio de contadores.'

export async function archiveCustomer(
  customerId: string,
  cancelFuture: boolean,
  reason?: string
): Promise<{ futureCancelled: number }> {
  const { data, error } = await supabase.rpc('admin_archive_customer', {
    p_customer_id: customerId,
    p_cancel_future: cancelFuture,
    p_reason: reason?.trim() || null,
  })
  if (error) {
    throw new Error(
      /admin_archive_customer|archived_at|schema cache|Could not find the function/i.test(
        error.message
      )
        ? 'Falta ejecutar supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql en Supabase (SQL Editor) para activar eliminar contactos.'
        : `No se pudo eliminar el contacto: ${error.message}`
    )
  }
  const row = (data ?? {}) as {
    archived?: boolean
    archived_at?: string | null
    future_cancelled?: number
  }
  if (row.archived !== true) {
    throw new Error(
      'Supabase no confirmó el archivo del contacto. Ejecuta supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql y vuelve a intentarlo.'
    )
  }
  return { futureCancelled: Number(row.future_cancelled ?? 0) }
}

export async function restoreCustomer(customerId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_restore_customer', {
    p_customer_id: customerId,
  })
  if (error) {
    throw new Error(
      /admin_restore_customer|archived_at/.test(error.message)
        ? 'Falta ejecutar supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql en Supabase (SQL Editor).'
        : `No se pudo restaurar el contacto: ${error.message}`
    )
  }
}

export async function deleteCustomerIfNoHistory(
  customerId: string
): Promise<void> {
  const { error } = await supabase.rpc(
    'admin_delete_customer_if_no_history',
    { p_customer_id: customerId }
  )
  if (error) {
    throw new Error(
      /admin_delete_customer/.test(error.message)
        ? 'Falta ejecutar supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql en Supabase (SQL Editor).'
        : `No se pudo eliminar el contacto: ${error.message}`
    )
  }
}

export async function createDashboardReset(input: {
  periodStartIso: string | null
  summary: Record<string, unknown>
  createdBy: string | null
}): Promise<DashboardReset> {
  const { data, error } = await supabase
    .from('dashboard_resets')
    .insert({
      period_start: input.periodStartIso,
      summary: input.summary,
      created_by: input.createdBy,
    })
    .select('*')
    .single()
  if (error || !data) {
    throw new Error(
      error && /dashboard_resets/.test(error.message)
        ? ADMIN_REPORTS_SQL_HINT
        : (error?.message ?? 'No se pudo guardar el corte de contadores.')
    )
  }
  return data as DashboardReset
}

/** Texto exacto del mensaje QR por WhatsApp: incluye la URL privada. */
export function buildLoyaltyQrWhatsAppText(input: {
  customerName: string
  link: string
  stamps: number
  completedCards: number
}): string {
  return [
    `¡Hola ${input.customerName}! 🐱💈`,
    'Esta es tu tarjeta privada de fidelidad de *The Barber Cats*.',
    `⭐ Sellos actuales: ${input.stamps}/10 · Tarjetas completadas: ${input.completedCards}`,
    `Este es tu código/enlace privado de tarjeta de fidelidad: ${input.link}`,
    'Guárdalo y no lo compartas; muéstralo en tu próxima visita para consultar tus sellos y recompensas.',
  ].join('\n')
}

const ADMIN_OVERVIEW_PAGE_SIZE = 1000

async function fetchAllAdminAppointments(): Promise<Appointment[]> {
  const rows: Appointment[] = []
  for (let offset = 0; ; offset += ADMIN_OVERVIEW_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('appointments')
      .select('*, customer:customers(*), service:services(*)')
      .order('start_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + ADMIN_OVERVIEW_PAGE_SIZE - 1)
    if (error) throw new Error(`Error al cargar citas: ${error.message}`)
    const page = (data ?? []) as Appointment[]
    rows.push(...page)
    if (page.length < ADMIN_OVERVIEW_PAGE_SIZE) return rows
  }
}

async function fetchAllAdminCustomers(): Promise<Customer[]> {
  const rows: Customer[] = []
  for (let offset = 0; ; offset += ADMIN_OVERVIEW_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + ADMIN_OVERVIEW_PAGE_SIZE - 1)
    if (error) throw new Error(`Error al cargar clientes: ${error.message}`)
    const page = (data ?? []) as Customer[]
    rows.push(...page)
    if (page.length < ADMIN_OVERVIEW_PAGE_SIZE) return rows
  }
}

export async function completeAppointmentAndAddStamp(
  appointment: Appointment
): Promise<{
  newVisitsCount: number
  unlockedFacial: boolean
  unlockedFreeCut: boolean
  completedCards: number
}> {
  if (appointment.status === 'completed') {
    throw new Error('Esta cita ya fue completada anteriormente.')
  }

  // Transición atómica: solo una llamada puede completar la cita, aunque
  // haya doble clic o dos pestañas. Sin fila actualizada no se da sello.
  const { data: completedRows, error: updateApptErr } = await supabase
    .from('appointments')
    .update({ status: 'completed' })
    .eq('id', appointment.id)
    .neq('status', 'completed')
    .select('id')

  if (updateApptErr) {
    throw new Error(`No se pudo completar la cita: ${updateApptErr.message}`)
  }
  if (!completedRows || completedRows.length === 0) {
    throw new Error('Esta cita ya fue completada anteriormente.')
  }

  let { data: loyalty, error: loyErr } = await supabase
    .from('loyalty_accounts')
    .select('*')
    .eq('customer_id', appointment.customer_id)
    .maybeSingle()

  if (loyErr) {
    throw new Error(`No se pudo leer la tarjeta: ${loyErr.message}`)
  }

  if (!loyalty) {
    const { data: created, error: createErr } = await supabase
      .from('loyalty_accounts')
      .insert({
        customer_id: appointment.customer_id,
        visits_count: 0,
      })
      .select('*')
      .single()

    if (createErr || !created) {
      throw new Error(
        `No se pudo crear la tarjeta de fidelidad: ${createErr?.message ?? 'error'}`
      )
    }
    loyalty = created
  }

  const currentVisits = Number(loyalty.visits_count ?? 0)
  const nextRawVisits = currentVisits + 1
  const unlockedFacial = nextRawVisits === 5
  const unlockedFreeCut = nextRawVisits >= 10
  const savedVisitsCount = unlockedFreeCut ? 0 : nextRawVisits

  // Al llegar a la meta (10) la tarjeta se completa: sellos reinician a 0
  // para el siguiente ciclo y el contador histórico sube una sola vez
  // (la transición de la cita ya es atómica). El canje del corte gratis
  // es posterior y no vuelve a contar la tarjeta.
  const completedCards = unlockedFreeCut
    ? Number(loyalty.completed_cards_count ?? 0) + 1
    : Number(loyalty.completed_cards_count ?? 0)
  const loyaltyUpdate: Record<string, unknown> = {
    visits_count: savedVisitsCount,
    facial_reward_available: unlockedFacial
      ? true
      : loyalty.facial_reward_available,
    free_cut_reward_available: unlockedFreeCut
      ? true
      : loyalty.free_cut_reward_available,
    completed_cards_count: completedCards,
    updated_at: new Date().toISOString(),
  }
  let { error: updateLoyErr } = await supabase
    .from('loyalty_accounts')
    .update(loyaltyUpdate)
    .eq('id', loyalty.id)

  if (updateLoyErr && /completed_cards_count/.test(updateLoyErr.message)) {
    // SQL_FIDELIDAD_CICLOS.sql aún no ejecutado: no bloquear el sello.
    delete loyaltyUpdate.completed_cards_count
    const retry = await supabase
      .from('loyalty_accounts')
      .update(loyaltyUpdate)
      .eq('id', loyalty.id)
    updateLoyErr = retry.error
  }

  if (updateLoyErr) {
    throw new Error(`No se pudo actualizar los sellos: ${updateLoyErr.message}`)
  }

  const noteParts = [
    `Visita #${nextRawVisits} acreditada (${appointment.service?.name ?? 'Servicio'}).`,
  ]
  if (unlockedFacial) noteParts.push('¡Desbloqueó Facial gratis (visita 5)!')
  if (unlockedFreeCut)
    noteParts.push('¡Desbloqueó Corte gratis (visita 10) y reinició ciclo!')

  await supabase.from('loyalty_events').insert({
    customer_id: appointment.customer_id,
    appointment_id: appointment.id,
    event_type: 'visit_added',
    notes: noteParts.join(' '),
  })

  return {
    newVisitsCount: savedVisitsCount,
    unlockedFacial,
    unlockedFreeCut,
    completedCards,
  }
}

export async function cancelAppointment(appointmentId: string): Promise<void> {
  const { error } = await supabase
    .from('appointments')
    .update({ status: 'cancelled' })
    .eq('id', appointmentId)

  if (error) {
    throw new Error(`No se pudo cancelar la cita: ${error.message}`)
  }
}

export async function redeemReward(
  customerId: string,
  rewardType: 'facial' | 'cut'
): Promise<void> {
  const updateFields =
    rewardType === 'facial'
      ? { facial_reward_available: false, updated_at: new Date().toISOString() }
      : { free_cut_reward_available: false, updated_at: new Date().toISOString() }

  // Canje atómico: solo procede si la recompensa sigue disponible.
  const flagColumn =
    rewardType === 'facial'
      ? 'facial_reward_available'
      : 'free_cut_reward_available'
  const { data: redeemedRows, error } = await supabase
    .from('loyalty_accounts')
    .update(updateFields)
    .eq('customer_id', customerId)
    .eq(flagColumn, true)
    .select('id')

  if (error) {
    throw new Error(`No se pudo canjear el premio: ${error.message}`)
  }
  if (!redeemedRows || redeemedRows.length === 0) {
    throw new Error('Esa recompensa ya fue canjeada o no está disponible.')
  }

  await supabase.from('loyalty_events').insert({
    customer_id: customerId,
    appointment_id: null,
    event_type: rewardType === 'facial' ? 'facial_redeemed' : 'cut_redeemed',
    notes:
      rewardType === 'facial'
        ? 'Facial de cortesía canjeado en barbería.'
        : 'Corte gratis de 10.ª visita canjeado en barbería.',
  })
}

/* ==================== TARJETA PRIVADA CON QR ====================
 * El token es aleatorio (32 bytes) y solo lo genera el administrador.
 * En Supabase se guarda únicamente su hash SHA-256
 * (supabase/SQL_TARJETA_QR.sql); el token visible no se puede recuperar,
 * solo regenerar (invalida el anterior) o revocar.
 */

export interface PrivateLoyaltyCard {
  fullName: string
  visitsCount: number
  completedCardsCount: number | null
  facialRewardAvailable: boolean
  freeCutRewardAvailable: boolean
  nextAppointment: { startAt: string; serviceName: string } | null
}

/** Formato exacto del token emitido: 32 bytes en base64url. */
export const LOYALTY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export function generateLoyaltyToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export async function hashLoyaltyToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  )
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Consulta pública de solo lectura con el token del QR/enlace privado.
 * Devuelve null si el token no existe, fue regenerado o fue revocado.
 */
export async function fetchPrivateLoyaltyCard(
  token: string
): Promise<PrivateLoyaltyCard | null> {
  if (!LOYALTY_TOKEN_PATTERN.test(token)) return null
  const { data, error } = await supabase.rpc('get_loyalty_card_by_token', {
    p_token: token,
  })
  if (error) {
    throw new Error(`No se pudo consultar la tarjeta: ${error.message}`)
  }
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  const next = row.next_appointment as
    | { start_at?: unknown; service_name?: unknown }
    | null
    | undefined
  return {
    fullName: String(row.full_name ?? 'Cliente'),
    visitsCount: Number(row.visits_count ?? 0),
    completedCardsCount:
      row.completed_cards_count === undefined ||
      row.completed_cards_count === null
        ? null
        : Number(row.completed_cards_count),
    facialRewardAvailable: Boolean(row.facial_reward_available),
    freeCutRewardAvailable: Boolean(row.free_cut_reward_available),
    nextAppointment:
      next && typeof next.start_at === 'string'
        ? {
            startAt: next.start_at,
            serviceName: String(next.service_name ?? 'Servicio'),
          }
        : null,
  }
}

/**
 * Genera (o regenera) el QR privado de un cliente.
 * Vía principal: RPC admin_issue_loyalty_card_token (security definer,
 * verifica administrador y confirma la fila escrita). Si la RPC aún no
 * existe, respaldo directo a la tabla CON verificación de filas: RLS
 * puede filtrar en silencio (0 filas sin error) y eso antes parecía
 * que el botón "no hacía nada".
 */
const ADMIN_ACTIONS_SQL_HINT =
  'Ejecuta supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql en Supabase (SQL Editor) y vuelve a intentarlo.'

function isMissingRpc(error: { code?: string; message: string }): boolean {
  return (
    error.code === 'PGRST202' ||
    /Could not find the function|schema cache/i.test(error.message)
  )
}

export async function issueLoyaltyCardToken(
  customerId: string
): Promise<string> {
  const token = generateLoyaltyToken()
  const tokenHash = await hashLoyaltyToken(token)
  const rpc = await supabase.rpc('admin_issue_loyalty_card_token', {
    p_customer_id: customerId,
    p_token_hash: tokenHash,
  })
  if (!rpc.error) {
    const row = (rpc.data ?? {}) as { issued?: boolean }
    if (row.issued === true) return token
    throw new Error(
      `Supabase no confirmó la generación del QR. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
  if (!isMissingRpc(rpc.error)) {
    throw new Error(`No se pudo generar el QR: ${rpc.error.message}`)
  }
  const { data, error } = await supabase
    .from('loyalty_card_tokens')
    .upsert(
      {
        customer_id: customerId,
        token_hash: tokenHash,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'customer_id' }
    )
    .select('customer_id')
  if (error) {
    throw new Error(
      `No se pudo generar el QR: ${error.message}. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
  if (!data || data.length === 0) {
    throw new Error(
      `Supabase rechazó guardar el QR por permisos (RLS): no se escribió ninguna fila. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
  return token
}

/** Revoca el QR vigente y verifica que la fila realmente desapareció. */
export async function revokeLoyaltyCardToken(
  customerId: string
): Promise<void> {
  const rpc = await supabase.rpc('admin_revoke_loyalty_card_token', {
    p_customer_id: customerId,
  })
  if (!rpc.error) {
    const row = (rpc.data ?? {}) as { revoked?: boolean }
    if (row.revoked === true) return
    throw new Error(
      `Supabase no confirmó la revocación del QR. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
  if (!isMissingRpc(rpc.error)) {
    throw new Error(`No se pudo revocar el QR: ${rpc.error.message}`)
  }
  const { data, error } = await supabase
    .from('loyalty_card_tokens')
    .delete()
    .eq('customer_id', customerId)
    .select('customer_id')
  if (error) {
    throw new Error(
      `No se pudo revocar el QR: ${error.message}. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
  if (!data || data.length === 0) {
    throw new Error(
      `Supabase no borró el QR por permisos (RLS): sigue activo. ${ADMIN_ACTIONS_SQL_HINT}`
    )
  }
}
