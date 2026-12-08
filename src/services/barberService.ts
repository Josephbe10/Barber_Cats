import { supabase } from '../lib/supabase'

export const ADMIN_EMAIL = (
  import.meta.env.VITE_ADMIN_EMAIL || 'belloj565@gmail.com'
)
  .trim()
  .toLowerCase()

export const ADMIN_DEMO_PHONE = (
  import.meta.env.VITE_ADMIN_WHATSAPP || '7441089706'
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
}

export interface LoyaltyAccount {
  id: string
  customer_id: string
  visits_count: number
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
  const digits = normalizePhone(raw)
  return digits.length >= 10 && digits.length <= 15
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
  // 1. Intentar primero mediante el RPC seguro (no expone datos personales de clientes)
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'get_booked_slots',
    { p_date: dateStr }
  )

  if (!rpcError && Array.isArray(rpcData)) {
    return rpcData as Array<{ start_at: string; end_at: string; status: string }>
  }

  // 2. Respaldo si aún no se ejecuta SQL_PRODUCCION_Y_SEGURIDAD.sql
  const dayStartIso = buildMexicoIso(dateStr, '00:00')
  const dayEndIso = new Date(
    new Date(dayStartIso).getTime() + 24 * 3600_000 - 1
  ).toISOString()

  const { data, error } = await supabase
    .from('appointments')
    .select('start_at, end_at, status')
    .gte('start_at', dayStartIso)
    .lte('start_at', dayEndIso)
    .neq('status', 'cancelled')
    .order('start_at', { ascending: true })

  if (error) {
    throw new Error(`No se pudieron consultar los horarios: ${error.message}`)
  }

  return (data ?? []) as Array<{ start_at: string; end_at: string; status: string }>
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

export interface CustomerRecognition {
  customer: Customer
  loyalty: LoyaltyAccount | null
  upcomingAppointments: Appointment[]
}

export async function lookupCustomerByPhone(
  rawPhone: string
): Promise<CustomerRecognition | null> {
  const cleanPhone = normalizePhone(rawPhone)
  if (!isValidPhone(cleanPhone)) return null

  // 1. Intentar RPC público seguro
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    'lookup_customer_public',
    { p_phone: cleanPhone }
  )

  if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
    const payload = rpcRes as {
      found?: boolean
      customer?: Customer
      loyalty?: LoyaltyAccount | null
      upcomingAppointments?: Appointment[]
    }
    if (!payload.found || !payload.customer) return null
    return {
      customer: payload.customer,
      loyalty: payload.loyalty ?? null,
      upcomingAppointments: payload.upcomingAppointments ?? [],
    }
  }

  // 2. Respaldo directo
  const { data: customer, error } = await supabase
    .from('customers')
    .select('*')
    .eq('phone', cleanPhone)
    .maybeSingle()

  if (error || !customer) return null

  const [{ data: loyalty }, { data: upcoming }] = await Promise.all([
    supabase
      .from('loyalty_accounts')
      .select('*')
      .eq('customer_id', customer.id)
      .maybeSingle(),
    supabase
      .from('appointments')
      .select('*, service:services(id, name, price, duration_minutes, active)')
      .eq('customer_id', customer.id)
      .eq('status', 'confirmed')
      .gte('start_at', new Date(Date.now() - 30 * 60_000).toISOString())
      .order('start_at', { ascending: true })
      .limit(5),
  ])

  return {
    customer: customer as Customer,
    loyalty: (loyalty as LoyaltyAccount | null) ?? null,
    upcomingAppointments: (upcoming ?? []) as Appointment[],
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
  appointment: Appointment
  customer: Customer
  loyalty: LoyaltyAccount | null
  isReturningCustomer: boolean
}

export async function createBooking(
  payload: CreateBookingPayload
): Promise<BookingResult> {
  const cleanPhone = normalizePhone(payload.phone)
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
  const startAtMs = new Date(startAtIso).getTime()
  const endAtIso = new Date(
    startAtMs + payload.service.duration_minutes * 60_000
  ).toISOString()

  if (startAtMs <= Date.now()) {
    throw new Error('Ese horario ya pasó. Elige una hora futura disponible.')
  }

  // Resolver service_id real en Supabase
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

  // 1. Intentar primero mediante el RPC atómico seguro (previene manipulación de precios y race conditions)
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'create_public_booking',
    {
      p_full_name: cleanName,
      p_phone: cleanPhone,
      p_service_id: serviceId,
      p_start_at: startAtIso,
      p_marketing_opt_in: payload.marketingOptIn ?? true,
      p_promo_id: payload.promoId ?? null,
    }
  )

  if (!rpcError && rpcData && typeof rpcData === 'object') {
    const result = rpcData as BookingResult
    if (result.appointment && result.customer) {
      return result
    }
  }

  // Si el RPC devolvió un error de validación de negocio, propagarlo directo al usuario
  if (
    rpcError &&
    !rpcError.message.includes('Could not find the function') &&
    rpcError.code !== 'PGRST202'
  ) {
    throw new Error(rpcError.message)
  }

  // 2. Respaldo si aún no se ejecuta SQL_PRODUCCION_Y_SEGURIDAD.sql
  const existingSameDay = await fetchAppointmentsByDate(payload.dateStr)
  const endAtMs = new Date(endAtIso).getTime()
  const conflict = existingSameDay.some((appt) => {
    const aStart = new Date(appt.start_at).getTime()
    const aEnd = new Date(appt.end_at).getTime()
    return startAtMs < aEnd && endAtMs > aStart
  })

  if (conflict) {
    throw new Error(
      'Ese horario acaba de ser reservado. Por favor elige otro horario disponible.'
    )
  }

  const { data: existingCustomer, error: findCustomerError } = await supabase
    .from('customers')
    .select('*')
    .eq('phone', cleanPhone)
    .maybeSingle()

  if (findCustomerError) {
    throw new Error(`Error al buscar cliente: ${findCustomerError.message}`)
  }

  const isReturningCustomer = Boolean(existingCustomer)
  let customer = existingCustomer as Customer | null

  if (!customer) {
    const { data: createdCustomer, error: createCustomerError } = await supabase
      .from('customers')
      .insert({
        full_name: cleanName,
        phone: cleanPhone,
        marketing_opt_in: payload.marketingOptIn ?? true,
      })
      .select('*')
      .single()

    if (createCustomerError || !createdCustomer) {
      throw new Error(
        `No se pudo registrar el cliente: ${createCustomerError?.message ?? 'error desconocido'}`
      )
    }
    customer = createdCustomer as Customer
  } else if (
    customer.full_name !== cleanName ||
    customer.marketing_opt_in !== (payload.marketingOptIn ?? customer.marketing_opt_in)
  ) {
    await supabase
      .from('customers')
      .update({
        full_name: cleanName,
        marketing_opt_in: payload.marketingOptIn ?? customer.marketing_opt_in,
      })
      .eq('id', customer.id)
    customer = {
      ...customer,
      full_name: cleanName,
      marketing_opt_in: payload.marketingOptIn ?? customer.marketing_opt_in,
    }
  }

  let { data: loyalty } = await supabase
    .from('loyalty_accounts')
    .select('*')
    .eq('customer_id', customer.id)
    .maybeSingle()

  if (!loyalty) {
    const { data: createdLoyalty } = await supabase
      .from('loyalty_accounts')
      .insert({
        customer_id: customer.id,
        visits_count: 0,
      })
      .select('*')
      .single()
    loyalty = createdLoyalty
  }

  const finalPrice =
    typeof payload.promoPriceOverride === 'number' && payload.promoPriceOverride >= 0
      ? payload.promoPriceOverride
      : payload.service.price

  const { data: appointment, error: apptError } = await supabase
    .from('appointments')
    .insert({
      customer_id: customer.id,
      service_id: serviceId,
      start_at: startAtIso,
      end_at: endAtIso,
      status: 'confirmed',
      final_price: finalPrice,
      reminder_sent: false,
    })
    .select('*')
    .single()

  if (apptError || !appointment) {
    if (apptError?.code === '23505') {
      throw new Error(
        'Ese horario ya fue reservado por otra persona. Elige otro horario disponible.'
      )
    }
    throw new Error(
      `No se pudo guardar la cita: ${apptError?.message ?? 'error desconocido'}`
    )
  }

  return {
    appointment: appointment as Appointment,
    customer,
    loyalty: (loyalty as LoyaltyAccount | null) ?? null,
    isReturningCustomer,
  }
}

export async function cancelCustomerAppointment(
  appointmentId: string,
  rawPhone: string
): Promise<void> {
  const cleanPhone = normalizePhone(rawPhone)
  if (!isValidPhone(cleanPhone)) {
    throw new Error('Se requiere tu número de teléfono para cancelar esta cita.')
  }

  // 1. Intentar RPC seguro
  const { error: rpcErr } = await supabase.rpc('cancel_appointment_by_phone', {
    p_appointment_id: appointmentId,
    p_phone: cleanPhone,
  })

  if (!rpcErr) return

  if (
    !rpcErr.message.includes('Could not find the function') &&
    rpcErr.code !== 'PGRST202'
  ) {
    throw new Error(rpcErr.message)
  }

  // 2. Respaldo directo
  const { data: customer } = await supabase
    .from('customers')
    .select('id')
    .eq('phone', cleanPhone)
    .maybeSingle()

  if (!customer) {
    throw new Error('No se encontró una cuenta con ese teléfono.')
  }

  const { data: updated, error } = await supabase
    .from('appointments')
    .update({ status: 'cancelled' })
    .eq('id', appointmentId)
    .eq('customer_id', customer.id)
    .eq('status', 'confirmed')
    .select('id')

  if (error) {
    throw new Error(`No se pudo cancelar la cita: ${error.message}`)
  }
  if (!updated || updated.length === 0) {
    throw new Error('Solo el titular de la cita o administración puede cancelarla.')
  }
}

export interface CustomerLoyaltyBundle {
  customer: Customer | null
  loyalty: LoyaltyAccount | null
  events: LoyaltyEvent[]
  upcomingAppointments: Appointment[]
}

export async function fetchCustomerLoyaltyByPhone(
  rawPhone: string
): Promise<CustomerLoyaltyBundle> {
  const cleanPhone = normalizePhone(rawPhone)
  if (!cleanPhone) {
    return { customer: null, loyalty: null, events: [], upcomingAppointments: [] }
  }

  // 1. Intentar RPC seguro
  const { data: rpcRes, error: rpcErr } = await supabase.rpc(
    'lookup_customer_public',
    { p_phone: cleanPhone }
  )

  if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
    const payload = rpcRes as {
      found?: boolean
      customer?: Customer | null
      loyalty?: LoyaltyAccount | null
      events?: LoyaltyEvent[]
      upcomingAppointments?: Appointment[]
    }
    if (!payload.found || !payload.customer) {
      return { customer: null, loyalty: null, events: [], upcomingAppointments: [] }
    }
    return {
      customer: payload.customer,
      loyalty: payload.loyalty ?? null,
      events: payload.events ?? [],
      upcomingAppointments: payload.upcomingAppointments ?? [],
    }
  }

  // 2. Respaldo directo
  const { data: customer, error: custErr } = await supabase
    .from('customers')
    .select('*')
    .eq('phone', cleanPhone)
    .maybeSingle()

  if (custErr) {
    throw new Error(`No se pudo consultar el cliente: ${custErr.message}`)
  }

  if (!customer) {
    return { customer: null, loyalty: null, events: [], upcomingAppointments: [] }
  }

  const [{ data: loyalty }, { data: events }, { data: appts }] = await Promise.all([
    supabase
      .from('loyalty_accounts')
      .select('*')
      .eq('customer_id', customer.id)
      .maybeSingle(),
    supabase
      .from('loyalty_events')
      .select('*')
      .eq('customer_id', customer.id)
      .order('created_at', { ascending: false })
      .limit(15),
    supabase
      .from('appointments')
      .select('*, service:services(id, name, price, duration_minutes, active)')
      .eq('customer_id', customer.id)
      .neq('status', 'cancelled')
      .gte('start_at', new Date(Date.now() - 2 * 3600_000).toISOString())
      .order('start_at', { ascending: true })
      .limit(5),
  ])

  return {
    customer: customer as Customer,
    loyalty: (loyalty as LoyaltyAccount | null) ?? null,
    events: (events ?? []) as LoyaltyEvent[],
    upcomingAppointments: (appts ?? []) as Appointment[],
  }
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
  let rewardText = `Llevas *${visits}/10 sellos* en tu tarjeta de fidelidad.`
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
}

export interface AdminOverviewData {
  appointments: Appointment[]
  customers: CustomerWithLoyalty[]
  events: LoyaltyEvent[]
  services: ServiceItem[]
  promotions: PromotionItem[]
  promotionsTableMissing: boolean
  securityRpcReady: boolean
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

  const enrichedCustomers: CustomerWithLoyalty[] = (
    customers
  ).map((c) => ({
    ...c,
    loyalty: loyaltyMap.get(c.id) ?? null,
    appointmentsCount: countMap.get(c.id)?.total ?? 0,
    completedCount: countMap.get(c.id)?.completed ?? 0,
  }))

  return {
    appointments: appts,
    customers: enrichedCustomers,
    events: (events ?? []) as LoyaltyEvent[],
    services,
    promotions: promoRes.promotions,
    promotionsTableMissing: promoRes.tableMissing,
    securityRpcReady: !rpcProbe.error,
  }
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
}> {
  if (appointment.status === 'completed') {
    throw new Error('Esta cita ya fue completada anteriormente.')
  }

  const { error: updateApptErr } = await supabase
    .from('appointments')
    .update({ status: 'completed' })
    .eq('id', appointment.id)

  if (updateApptErr) {
    throw new Error(`No se pudo completar la cita: ${updateApptErr.message}`)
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

  const { error: updateLoyErr } = await supabase
    .from('loyalty_accounts')
    .update({
      visits_count: savedVisitsCount,
      facial_reward_available: unlockedFacial
        ? true
        : loyalty.facial_reward_available,
      free_cut_reward_available: unlockedFreeCut
        ? true
        : loyalty.free_cut_reward_available,
      updated_at: new Date().toISOString(),
    })
    .eq('id', loyalty.id)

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

  const { error } = await supabase
    .from('loyalty_accounts')
    .update(updateFields)
    .eq('customer_id', customerId)

  if (error) {
    throw new Error(`No se pudo canjear el premio: ${error.message}`)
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
