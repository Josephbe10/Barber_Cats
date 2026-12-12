/**
 * Motor puro de reportes del dashboard de administración.
 *
 * Reglas de negocio (auditoría 2026-12-12):
 * - Ingresos = SOLO citas `completed` (cobradas), nunca confirmadas ni
 *   canceladas. Antes "semana/mes" sumaban también agendadas sin cobrar.
 * - Fechas en America/Mexico_City: una cita de las 8:30 pm en México no
 *   salta al día siguiente por UTC.
 * - Cliente único = teléfono canónico de 10 dígitos (sin +52/521), para
 *   que variantes del mismo número no cuenten doble.
 * - Reiniciar contadores NO borra datos: crea un corte (snapshot) y el
 *   periodo "desde el último reinicio" cuenta desde cero a partir de ahí.
 * - Clientes archivados no cuentan como activos ni en riesgo, pero sus
 *   citas históricas SÍ permanecen en ingresos/reportes pasados.
 */

export type ReportPeriodKey = 'today' | 'week' | 'month' | 'sinceReset' | 'all'

export interface ReportRange {
  key: ReportPeriodKey
  label: string
  /** Inclusive, YYYY-MM-DD en America/Mexico_City; null = sin límite. */
  startDate: string | null
  /** Inclusive, YYYY-MM-DD; null = sin límite. */
  endDate: string | null
  /** Instante exacto de inicio (corte de reinicio); tiene prioridad. */
  startAtIso: string | null
}

export interface ReportAppointment {
  id: string
  customer_id: string
  status: string
  final_price: number
  start_at: string
  customer?: { full_name: string; phone: string; archived_at?: string | null } | null
  service?: { name: string } | null
}

export interface ReportCustomer {
  id: string
  full_name: string
  phone: string
  created_at: string
  archived_at?: string | null
  loyalty?: {
    facial_reward_available: boolean
    free_cut_reward_available: boolean
  } | null
}

export interface ReportEvent {
  customer_id: string
  event_type: string
  notes: string | null
  created_at: string
}

export interface ServiceReportRow {
  name: string
  requested: number
  completed: number
  revenue: number
}

export interface DayReportRow {
  date: string
  completed: number
  revenue: number
  cancelled: number
}

export interface AtRiskCustomer {
  id: string
  fullName: string
  phone: string
  lastVisitDate: string
  daysSince: number
  completedVisits: number
}

export interface BusinessReport {
  range: ReportRange
  revenue: number
  previousRevenue: number | null
  revenueChangePct: number | null
  completedCount: number
  confirmedInPeriod: number
  upcomingConfirmed: number
  upcomingRevenue: number
  cancelledCount: number
  cancellationRatePct: number
  attendedCustomers: number
  newCustomers: number
  recurrentCustomers: number
  recurrenceRatePct: number
  activeCustomers: number
  archivedCustomers: number
  topRevenueService: ServiceReportRow | null
  topRequestedService: ServiceReportRow | null
  serviceBreakdown: ServiceReportRow[]
  dailyBreakdown: DayReportRow[]
  peakDayLabel: string | null
  peakHourLabel: string | null
  rewardsPending: number
  rewardsRedeemed: number
  cardsCompleted: number
  atRisk: AtRiskCustomer[]
}

const TZ = 'America/Mexico_City'

export function mexicoDateStr(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function mexicoHour(input: Date | string): number {
  const date = typeof input === 'string' ? new Date(input) : input
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour: 'numeric',
    hour12: false,
  }).format(date)
  return Number(hour) % 24
}

export function canonicalReportPhone(raw: string): string {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3)
  if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2)
  return digits
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days, 12))
  return dt.toISOString().slice(0, 10)
}

function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12)).getUTCDay()
}

const WEEKDAY_LABELS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
]

export function reportRangeFor(
  key: ReportPeriodKey,
  now: Date,
  lastResetAtIso: string | null
): ReportRange {
  const today = mexicoDateStr(now)
  if (key === 'today') {
    return { key, label: 'Hoy', startDate: today, endDate: today, startAtIso: null }
  }
  if (key === 'week') {
    const dow = weekdayOf(today) // 0 domingo
    const monday = addDays(today, dow === 0 ? -6 : 1 - dow)
    return {
      key,
      label: 'Esta semana',
      startDate: monday,
      endDate: addDays(monday, 6),
      startAtIso: null,
    }
  }
  if (key === 'month') {
    const [y, m] = today.split('-')
    const start = `${y}-${m}-01`
    const nextMonth =
      m === '12' ? `${Number(y) + 1}-01-01` : `${y}-${String(Number(m) + 1).padStart(2, '0')}-01`
    return {
      key,
      label: 'Este mes',
      startDate: start,
      endDate: addDays(nextMonth, -1),
      startAtIso: null,
    }
  }
  if (key === 'sinceReset') {
    return {
      key,
      label: 'Desde el último reinicio',
      startDate: lastResetAtIso ? mexicoDateStr(lastResetAtIso) : null,
      endDate: null,
      startAtIso: lastResetAtIso,
    }
  }
  return { key, label: 'Todo el historial', startDate: null, endDate: null, startAtIso: null }
}

function previousRange(range: ReportRange): ReportRange | null {
  if (!range.startDate || !range.endDate) return null
  const start = new Date(`${range.startDate}T12:00:00Z`).getTime()
  const end = new Date(`${range.endDate}T12:00:00Z`).getTime()
  const lengthDays = Math.round((end - start) / 86400_000) + 1
  return {
    ...range,
    startDate: addDays(range.startDate, -lengthDays),
    endDate: addDays(range.startDate, -1),
    startAtIso: null,
  }
}

function inRange(iso: string, range: ReportRange): boolean {
  if (range.startAtIso && new Date(iso).getTime() < new Date(range.startAtIso).getTime()) {
    return false
  }
  const date = mexicoDateStr(iso)
  if (range.startDate && date < range.startDate) return false
  if (range.endDate && date > range.endDate) return false
  return true
}

function revenueOf(appts: ReportAppointment[], range: ReportRange): number {
  return appts
    .filter((a) => a.status === 'completed' && inRange(a.start_at, range))
    .reduce((sum, a) => sum + Number(a.final_price || 0), 0)
}

export function computeBusinessReport(input: {
  appointments: ReportAppointment[]
  customers: ReportCustomer[]
  events: ReportEvent[]
  range: ReportRange
  now: Date
}): BusinessReport {
  const { appointments, customers, events, range, now } = input
  const inPeriod = appointments.filter((a) => inRange(a.start_at, range))
  const completed = inPeriod.filter((a) => a.status === 'completed')
  const cancelled = inPeriod.filter((a) => a.status === 'cancelled')
  const confirmedInPeriod = inPeriod.filter((a) => a.status === 'confirmed')

  const nowMs = now.getTime()
  const upcoming = appointments.filter(
    (a) =>
      a.status === 'confirmed' &&
      new Date(a.start_at).getTime() >= nowMs &&
      !a.customer?.archived_at
  )

  const revenue = completed.reduce((s, a) => s + Number(a.final_price || 0), 0)
  const prev = previousRange(range)
  const previousRevenue = prev ? revenueOf(appointments, prev) : null
  const revenueChangePct =
    previousRevenue !== null && previousRevenue > 0
      ? Math.round(((revenue - previousRevenue) / previousRevenue) * 100)
      : null

  const resolved = completed.length + cancelled.length
  const cancellationRatePct =
    resolved > 0 ? Math.round((cancelled.length / resolved) * 100) : 0

  // Clientes atendidos únicos por teléfono canónico.
  const attendedPhones = new Map<string, number>()
  for (const a of completed) {
    const phone = canonicalReportPhone(a.customer?.phone ?? a.customer_id)
    attendedPhones.set(phone, (attendedPhones.get(phone) ?? 0) + 1)
  }
  // Recurrente: ya tenía una cita completada antes del periodo o repitió
  // dentro del periodo.
  const completedBefore = new Set<string>()
  for (const a of appointments) {
    if (a.status !== 'completed') continue
    const before =
      (range.startAtIso && new Date(a.start_at).getTime() < new Date(range.startAtIso).getTime()) ||
      (range.startDate && mexicoDateStr(a.start_at) < range.startDate)
    if (before) {
      completedBefore.add(canonicalReportPhone(a.customer?.phone ?? a.customer_id))
    }
  }
  let recurrentCustomers = 0
  for (const [phone, count] of attendedPhones) {
    if (count > 1 || completedBefore.has(phone)) recurrentCustomers += 1
  }
  const attendedCustomers = attendedPhones.size
  const recurrenceRatePct =
    attendedCustomers > 0
      ? Math.round((recurrentCustomers / attendedCustomers) * 100)
      : 0

  const newCustomers = customers.filter((c) => inRange(c.created_at, range)).length
  const activeCustomers = customers.filter((c) => !c.archived_at).length
  const archivedCustomers = customers.filter((c) => c.archived_at).length

  // Servicios: solicitados (sin canceladas) e ingresos (solo completadas).
  const srvMap = new Map<string, ServiceReportRow>()
  for (const a of inPeriod) {
    if (a.status === 'cancelled') continue
    const name = a.service?.name ?? 'Servicio'
    const row = srvMap.get(name) ?? { name, requested: 0, completed: 0, revenue: 0 }
    row.requested += 1
    if (a.status === 'completed') {
      row.completed += 1
      row.revenue += Number(a.final_price || 0)
    }
    srvMap.set(name, row)
  }
  const serviceBreakdown = [...srvMap.values()].sort((a, b) => b.revenue - a.revenue)
  const topRevenueService =
    serviceBreakdown.find((s) => s.revenue > 0) ?? serviceBreakdown[0] ?? null
  const topRequestedService =
    [...serviceBreakdown].sort((a, b) => b.requested - a.requested)[0] ?? null

  // Ingresos por día (solo completadas) + canceladas por día.
  const dayMap = new Map<string, DayReportRow>()
  for (const a of inPeriod) {
    const date = mexicoDateStr(a.start_at)
    const row = dayMap.get(date) ?? { date, completed: 0, revenue: 0, cancelled: 0 }
    if (a.status === 'completed') {
      row.completed += 1
      row.revenue += Number(a.final_price || 0)
    }
    if (a.status === 'cancelled') row.cancelled += 1
    dayMap.set(date, row)
  }
  const dailyBreakdown = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date))

  // Día y hora con más citas completadas (para horarios y promociones).
  const weekdayCounts = new Array(7).fill(0) as number[]
  const hourCounts = new Map<number, number>()
  for (const a of completed) {
    weekdayCounts[weekdayOf(mexicoDateStr(a.start_at))] += 1
    const h = mexicoHour(a.start_at)
    hourCounts.set(h, (hourCounts.get(h) ?? 0) + 1)
  }
  const peakWeekday = weekdayCounts.indexOf(Math.max(...weekdayCounts))
  const peakDayLabel =
    completed.length > 0
      ? `${WEEKDAY_LABELS[peakWeekday]} (${weekdayCounts[peakWeekday]} citas)`
      : null
  const peakHourEntry = [...hourCounts.entries()].sort((a, b) => b[1] - a[1])[0]
  const peakHourLabel = peakHourEntry
    ? `${formatHourLabel(peakHourEntry[0])} (${peakHourEntry[1]} citas)`
    : null

  const rewardsPending = customers
    .filter((c) => !c.archived_at)
    .reduce(
      (n, c) =>
        n +
        (c.loyalty?.facial_reward_available ? 1 : 0) +
        (c.loyalty?.free_cut_reward_available ? 1 : 0),
      0
    )
  const eventsInPeriod = events.filter((e) => inRange(e.created_at, range))
  const rewardsRedeemed = eventsInPeriod.filter(
    (e) => e.event_type === 'facial_redeemed' || e.event_type === 'cut_redeemed'
  ).length
  const cardsCompleted = eventsInPeriod.filter(
    (e) =>
      e.event_type === 'visit_added' &&
      /Corte gratis \(visita 10\)|completó su tarjeta|reinició ciclo/i.test(e.notes ?? '')
  ).length

  // Clientes en riesgo: activos, con al menos 1 visita completada, sin
  // visita en 30+ días y sin cita futura confirmada.
  const today = mexicoDateStr(now)
  const lastCompletedByCustomer = new Map<string, { date: string; count: number }>()
  for (const a of appointments) {
    if (a.status !== 'completed') continue
    const date = mexicoDateStr(a.start_at)
    const prevRow = lastCompletedByCustomer.get(a.customer_id)
    lastCompletedByCustomer.set(a.customer_id, {
      date: prevRow && prevRow.date > date ? prevRow.date : date,
      count: (prevRow?.count ?? 0) + 1,
    })
  }
  const withFuture = new Set(upcoming.map((a) => a.customer_id))
  const atRisk: AtRiskCustomer[] = []
  for (const c of customers) {
    if (c.archived_at || withFuture.has(c.id)) continue
    const last = lastCompletedByCustomer.get(c.id)
    if (!last) continue
    const daysSince = Math.round(
      (new Date(`${today}T12:00:00Z`).getTime() -
        new Date(`${last.date}T12:00:00Z`).getTime()) /
        86400_000
    )
    if (daysSince >= 30) {
      atRisk.push({
        id: c.id,
        fullName: c.full_name,
        phone: c.phone,
        lastVisitDate: last.date,
        daysSince,
        completedVisits: last.count,
      })
    }
  }
  atRisk.sort((a, b) => b.daysSince - a.daysSince)

  return {
    range,
    revenue,
    previousRevenue,
    revenueChangePct,
    completedCount: completed.length,
    confirmedInPeriod: confirmedInPeriod.length,
    upcomingConfirmed: upcoming.length,
    upcomingRevenue: upcoming.reduce((s, a) => s + Number(a.final_price || 0), 0),
    cancelledCount: cancelled.length,
    cancellationRatePct,
    attendedCustomers,
    newCustomers,
    recurrentCustomers,
    recurrenceRatePct,
    activeCustomers,
    archivedCustomers,
    topRevenueService,
    topRequestedService,
    serviceBreakdown,
    dailyBreakdown,
    peakDayLabel,
    peakHourLabel,
    rewardsPending,
    rewardsRedeemed,
    cardsCompleted,
    atRisk,
  }
}

export function formatHourLabel(hour24: number): string {
  const suffix = hour24 >= 12 ? 'PM' : 'AM'
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${h12}:00 ${suffix}`
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function buildReportCsv(report: BusinessReport, generatedAt: Date): string {
  const lines: string[] = []
  const row = (...cells: (string | number)[]) => lines.push(cells.map(csvCell).join(','))
  row('Reporte The Barber Cats')
  row('Periodo', report.range.label)
  row('Desde', report.range.startAtIso ?? report.range.startDate ?? 'inicio')
  row('Hasta', report.range.endDate ?? mexicoDateStr(generatedAt))
  row('Generado', generatedAt.toISOString())
  lines.push('')
  row('RESUMEN')
  row('Indicador', 'Valor')
  row('Ingresos cobrados (citas completadas)', report.revenue)
  row('Ingresos periodo anterior equivalente', report.previousRevenue ?? 'sin comparación')
  row('Cambio de ingresos %', report.revenueChangePct ?? 'sin comparación')
  row('Citas completadas', report.completedCount)
  row('Citas confirmadas en el periodo', report.confirmedInPeriod)
  row('Próximas citas confirmadas (desde hoy)', report.upcomingConfirmed)
  row('Ingresos por cobrar de próximas citas', report.upcomingRevenue)
  row('Citas canceladas', report.cancelledCount)
  row('% cancelación (canceladas / completadas+canceladas)', report.cancellationRatePct)
  row('Clientes atendidos únicos', report.attendedCustomers)
  row('Clientes nuevos registrados', report.newCustomers)
  row('Clientes recurrentes atendidos', report.recurrentCustomers)
  row('% recurrencia', report.recurrenceRatePct)
  row('Clientes activos', report.activeCustomers)
  row('Clientes archivados', report.archivedCustomers)
  row('Servicio con más ingresos', report.topRevenueService?.name ?? '—')
  row('Servicio más solicitado', report.topRequestedService?.name ?? '—')
  row('Día con más citas completadas', report.peakDayLabel ?? '—')
  row('Hora con más citas completadas', report.peakHourLabel ?? '—')
  row('Recompensas pendientes por canjear', report.rewardsPending)
  row('Recompensas canjeadas en el periodo', report.rewardsRedeemed)
  row('Tarjetas de fidelidad completadas en el periodo', report.cardsCompleted)
  lines.push('')
  row('INGRESOS POR SERVICIO')
  row('Servicio', 'Solicitadas', 'Completadas', 'Ingresos cobrados')
  for (const s of report.serviceBreakdown) {
    row(s.name, s.requested, s.completed, s.revenue)
  }
  lines.push('')
  row('INGRESOS POR DÍA')
  row('Fecha', 'Completadas', 'Ingresos cobrados', 'Canceladas')
  for (const d of report.dailyBreakdown) {
    row(d.date, d.completed, d.revenue, d.cancelled)
  }
  lines.push('')
  row('CLIENTES EN RIESGO (30+ días sin visita)')
  row('Cliente', 'Teléfono', 'Última visita', 'Días sin visita', 'Visitas completadas')
  for (const c of report.atRisk) {
    row(c.fullName, canonicalReportPhone(c.phone), c.lastVisitDate, c.daysSince, c.completedVisits)
  }
  // BOM para que Excel abra acentos correctamente.
  return '﻿' + lines.join('\r\n') + '\r\n'
}

export function reportCsvFilename(report: BusinessReport, now: Date): string {
  const start = report.range.startDate ?? 'inicio'
  const end = report.range.endDate ?? mexicoDateStr(now)
  return `reporte-barber-cats-${report.range.key}-${start}-a-${end}.csv`
}
