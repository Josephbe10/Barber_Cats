import { supabase } from '../lib/supabase'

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

export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '')
}

export function isValidPhone(raw: string): boolean {
  const digits = normalizePhone(raw)
  return (
    digits.length === 10 ||
    (digits.length === 12 && digits.startsWith('52')) ||
    (digits.length === 13 && digits.startsWith('521'))
  )
}

export function normalizeMexicanPhone(raw: string): string {
  const digits = normalizePhone(raw)
  if (digits.length === 10) return digits
  if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2)
  if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3)
  throw new Error('Ingresa un número mexicano válido de 10 dígitos.')
}

export function toSupabaseAuthPhone(raw: string): string {
  return '+52' + normalizeMexicanPhone(raw)
}

export async function requestCustomerPhoneOtp(rawPhone: string): Promise<void> {
  const phone = toSupabaseAuthPhone(rawPhone)
  const { error } = await supabase.auth.signInWithOtp({
    phone,
    options: { shouldCreateUser: true },
  })
  if (error) throw new Error(`No se pudo enviar el código SMS: ${error.message}`)
}

export async function verifyCustomerPhoneOtp(rawPhone: string, token: string): Promise<void> {
  const phone = toSupabaseAuthPhone(rawPhone)
  const cleanToken = token.replace(/\s/g, '')
  if (!/^\d{6}$/.test(cleanToken)) {
    throw new Error('Escribe el código SMS de 6 dígitos.')
  }
  const { data, error } = await supabase.auth.verifyOtp({
    phone,
    token: cleanToken,
    type: 'sms',
  })
  if (error) throw new Error(`No se pudo verificar el código: ${error.message}`)
  if (!data.user?.phone_confirmed_at || normalizeMexicanPhone(data.user.phone ?? '') !== normalizeMexicanPhone(rawPhone)) {
    await supabase.auth.signOut()
    throw new Error('El código no confirmó el teléfono indicado. Solicita uno nuevo.')
  }
}

export async function isCustomerPhoneVerified(rawPhone: string): Promise<boolean> {
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user?.phone || !data.user.phone_confirmed_at) return false
  try {
    return normalizeMexicanPhone(data.user.phone) === normalizeMexicanPhone(rawPhone)
  } catch {
    return false
  }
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

  if (error) throw new Error(`No se pudo cargar el catálogo de servicios: ${error.message}`)
  if (!data || data.length === 0) {
    throw new Error('No hay servicios activos configurados en Barber Cats. Solicita al administrador que revise el catálogo.')
  }

  return data.map((row) => ({
    ...row,
    price: Number(row.price),
  }))
}

export async function fetchAppointmentsByDate(
  dateStr: string
): Promise<Array<{ start_at: string; end_at: string; status: string }>> {
  // La disponibilidad pública se expone exclusivamente mediante un RPC que
  // devuelve intervalos ocupados, nunca nombres, teléfonos ni IDs de clientes.
  const { data, error } = await supabase.rpc('get_booked_slots', { p_date: dateStr })
  if (error) {
    throw new Error(`No se pudieron consultar los horarios seguros. Verifica la migración de producción: ${error.message}`)
  }
  if (!Array.isArray(data)) {
    throw new Error('El servidor devolvió una respuesta de disponibilidad inválida.')
  }
  return data as Array<{ start_at: string; end_at: string; status: string }>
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
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'notification_recipients' },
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
  whatsappServiceOptIn?: boolean
  promoPriceOverride?: number | null
  promoId?: string | null
}

export interface BookingResult {
  appointment: Appointment
  customer: Pick<Customer, 'full_name' | 'phone'>
  loyalty: LoyaltyAccount | null
  isReturningCustomer: boolean
}

export async function createBooking(
  payload: CreateBookingPayload
): Promise<BookingResult> {
  const cleanPhone = normalizeMexicanPhone(payload.phone)
  if (!(await isCustomerPhoneVerified(cleanPhone))) {
    throw new Error('Antes de confirmar, verifica este teléfono con el código SMS que te enviamos.')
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

  const serviceId = payload.service.id

  // Reservar exclusivamente mediante el RPC transaccional del servidor.
  // No existe una ruta de respaldo desde el navegador: si falta el SQL, se falla de forma segura.
  const { data, error } = await supabase.rpc('create_public_booking', {
    p_full_name: cleanName,
    p_phone: cleanPhone,
    p_service_id: serviceId,
    p_start_at: startAtIso,
    p_marketing_opt_in: false,
    p_promo_id: payload.promoId ?? null,
    p_whatsapp_service_opt_in: payload.whatsappServiceOptIn ?? false,
  })

  if (error) {
    if (error.code === 'PGRST202' || error.message.includes('Could not find the function')) {
      throw new Error('La base de datos aún no tiene instalada la versión de producción. Contacta a Barber Cats para completar la configuración.')
    }
    throw new Error(error.message)
  }

  if (!data || typeof data !== 'object' || !('appointment' in data)) {
    throw new Error('La reservación no pudo verificarse. Intenta nuevamente.')
  }

  const result = data as BookingResult
  if (!result.appointment?.id || !result.customer?.phone) {
    throw new Error('La reservación se guardó, pero el servidor devolvió una respuesta incompleta. Contacta a Barber Cats antes de volver a reservar.')
  }

  return result
}


export async function updateMyMarketingConsent(optIn: boolean): Promise<void> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user?.phone || !userData.user.phone_confirmed_at) {
    throw new Error('Verifica tu teléfono mediante el código SMS antes de cambiar tus preferencias de promociones.')
  }
  const { error } = await supabase.rpc('set_my_marketing_consent', { p_opt_in: optIn })
  if (error) throw new Error(`No se pudo actualizar tu preferencia: ${error.message}`)
}

export async function cancelCustomerAppointment(appointmentId: string): Promise<void> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user?.phone || !userData.user.phone_confirmed_at) {
    throw new Error('Verifica tu número de teléfono mediante el código SMS para administrar tus citas.')
  }

  const { error } = await supabase.rpc('cancel_my_appointment', {
    p_appointment_id: appointmentId,
  })
  if (error) {
    throw new Error(error.message)
  }
}

export interface CustomerLoyaltyBundle {
  customer: Customer | null
  loyalty: LoyaltyAccount | null
  events: LoyaltyEvent[]
  upcomingAppointments: Appointment[]
}

export async function fetchCustomerLoyaltyForCurrentUser(): Promise<CustomerLoyaltyBundle> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  const user = userData.user
  if (userError || !user?.phone || !user.phone_confirmed_at) {
    throw new Error('Primero verifica tu número de teléfono mediante el código SMS para consultar tu tarjeta.')
  }

  // El teléfono procede del token de una sesión OTP verificada, nunca de un campo escrito libremente.
  const userPhoneDigits = normalizePhone(user.phone)
  const cleanPhone = userPhoneDigits.length === 10
    ? userPhoneDigits
    : userPhoneDigits.length === 12 && userPhoneDigits.startsWith('52')
      ? userPhoneDigits.slice(2)
      : userPhoneDigits.length === 13 && userPhoneDigits.startsWith('521')
        ? userPhoneDigits.slice(3)
        : ''
  if (cleanPhone.length !== 10) {
    throw new Error('La tarjeta sólo admite teléfonos mexicanos verificados con lada +52.')
  }

  const { data: customer, error: customerError } = await supabase
    .from('customers')
    .select('id, full_name, phone, marketing_opt_in, created_at')
    .eq('phone', cleanPhone)
    .maybeSingle()

  if (customerError) throw new Error(`No se pudo consultar tu tarjeta: ${customerError.message}`)
  if (!customer) {
    return { customer: null, loyalty: null, events: [], upcomingAppointments: [] }
  }

  const [loyaltyResult, eventsResult, appointmentsResult] = await Promise.all([
    supabase.from('loyalty_accounts').select('*').eq('customer_id', customer.id).maybeSingle(),
    supabase.from('loyalty_events').select('*').eq('customer_id', customer.id).order('created_at', { ascending: false }).limit(15),
    supabase.from('appointments').select('*, service:services(id, name, price, duration_minutes, active)').eq('customer_id', customer.id).in('status', ['confirmed', 'completed']).gte('start_at', new Date(Date.now() - 2 * 60 * 60_000).toISOString()).order('start_at', { ascending: true }).limit(10),
  ])

  if (loyaltyResult.error) throw new Error(`No se pudo consultar tu tarjeta: ${loyaltyResult.error.message}`)
  if (eventsResult.error) throw new Error(`No se pudo consultar tu historial: ${eventsResult.error.message}`)
  if (appointmentsResult.error) throw new Error(`No se pudieron consultar tus citas: ${appointmentsResult.error.message}`)

  return {
    customer: customer as Customer,
    loyalty: (loyaltyResult.data as LoyaltyAccount | null) ?? null,
    events: (eventsResult.data ?? []) as LoyaltyEvent[],
    upcomingAppointments: (appointmentsResult.data ?? []) as Appointment[],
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

export interface NotificationRecipient {
  id: string
  label: string
  phone: string
  is_active: boolean
  is_blocked: boolean
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export function normalizeNotificationPhone(rawPhone: string): string {
  const digits = normalizePhone(rawPhone)
  if (digits.length === 10) return `52${digits}`
  if (digits.length === 12 && digits.startsWith('52')) return digits
  if (digits.length === 13 && digits.startsWith('521')) return `52${digits.slice(3)}`
  if (digits.length >= 11 && digits.length <= 15) return digits
  throw new Error('Ingresa un teléfono internacional válido, incluyendo lada de país.')
}

export async function fetchNotificationRecipients(): Promise<NotificationRecipient[]> {
  const { data, error } = await supabase
    .from('notification_recipients')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`No se pudieron cargar los destinatarios: ${error.message}`)
  return (data ?? []) as NotificationRecipient[]
}

export async function addNotificationRecipient(label: string, rawPhone: string): Promise<void> {
  const cleanLabel = label.trim().slice(0, 60)
  if (!cleanLabel) throw new Error('Escribe un nombre para identificar el número.')
  const phone = normalizeNotificationPhone(rawPhone)
  const { error } = await supabase.from('notification_recipients').insert({
    label: cleanLabel,
    phone,
    is_active: true,
    is_blocked: false,
  })
  if (error) {
    if (error.code === '23505') throw new Error('Ese número ya está registrado.')
    throw new Error(`No se pudo agregar el número: ${error.message}`)
  }
}

export async function updateNotificationRecipient(
  id: string,
  changes: Partial<Pick<NotificationRecipient, 'label' | 'is_active' | 'is_blocked'>>
): Promise<void> {
  const { error } = await supabase
    .from('notification_recipients')
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq('id', id)
    .is('deleted_at', null)
  if (error) throw new Error(`No se pudo actualizar el número: ${error.message}`)
}

export async function deleteNotificationRecipient(id: string): Promise<void> {
  const { error } = await supabase
    .from('notification_recipients')
    .update({
      is_active: false,
      is_blocked: true,
      deleted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .is('deleted_at', null)
  if (error) throw new Error(`No se pudo eliminar el número: ${error.message}`)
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
    supabase.rpc('is_business_admin'),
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
    securityRpcReady: !rpcProbe.error && rpcProbe.data === true,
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

  const { data, error } = await supabase.rpc('complete_appointment_and_add_stamp', {
    p_appointment_id: appointment.id,
  })
  if (error) throw new Error(`No se pudo completar la cita: ${error.message}`)
  if (!data || typeof data !== 'object') {
    throw new Error('El servidor no confirmó la actualización de la visita.')
  }
  return data as {
    newVisitsCount: number
    unlockedFacial: boolean
    unlockedFreeCut: boolean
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
  const { error } = await supabase.rpc('redeem_loyalty_reward', {
    p_customer_id: customerId,
    p_reward_type: rewardType,
  })
  if (error) throw new Error(`No se pudo canjear el premio: ${error.message}`)
}
