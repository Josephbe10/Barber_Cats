<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import {
  ADMIN_DEMO_PHONE,
  ADMIN_EMAIL,
  buildWhatsAppAppointmentLink,
  buildWhatsAppLoyaltyLink,
  buildWhatsAppPromoLink,
  buildWhatsAppUrl,
  archiveCustomer,
  buildLoyaltyQrWhatsAppText,
  cancelAppointment,
  createDashboardReset,
  deleteCustomerIfNoHistory,
  completeAppointmentAndAddStamp,
  createPromotion,
  deletePromotion,
  fetchAdminOverview,
  formatDateLong,
  formatDateTimeShort,
  formatPhoneDisplay,
  formatTimeFromIso,
  isValidPhone,
  issueLoyaltyCardToken,
  revokeLoyaltyCardToken,
  PRODUCTION_SECURITY_SQL,
  redeemReward,
  restoreCustomer,
  subscribeToAllBusinessChanges,
  togglePromotionActive,
  toMexicoDateStr,
  type AdminOverviewData,
  type Appointment,
  type CustomerWithLoyalty,
  type PromotionItem,
} from '../services/barberService'
import {
  buildReportCsv,
  computeBusinessReport,
  reportCsvFilename,
  reportRangeFor,
  type ReportPeriodKey,
} from '../lib/adminReports'

const session = ref<Session | null>(null)
const authLoading = ref(true)
const email = ref('')
const password = ref('')
const authError = ref('')
const signingIn = ref(false)

type AdminSection = 'dashboard' | 'appointments' | 'promos' | 'customers' | 'events'
const activeTab = ref<AdminSection>('dashboard')
const menuOpen = ref(false)
const menuButtonRef = ref<HTMLButtonElement | null>(null)
const menuCloseRef = ref<HTMLButtonElement | null>(null)
const sectionLabels: Record<AdminSection, string> = {
  dashboard: 'Dashboard',
  appointments: 'Citas',
  promos: 'Promociones',
  customers: 'Clientes',
  events: 'Eventos',
}
const currentSectionLabel = computed(() => sectionLabels[activeTab.value])

async function openMenu() {
  menuOpen.value = true
  document.body.style.overflow = 'hidden'
  await nextTick()
  menuCloseRef.value?.focus()
}
function closeMenu(returnFocus = true) {
  if (!menuOpen.value) return
  menuOpen.value = false
  document.body.style.overflow = ''
  if (returnFocus) menuButtonRef.value?.focus()
}
function goToSection(section: AdminSection) {
  activeTab.value = section
  closeMenu(false)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}
function handleMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}
const loadingData = ref(false)
const lastSyncLabel = ref('')
const actionLoadingId = ref<string | null>(null)
const feedbackMsg = ref('')
const errorMsg = ref('')
const customerActionMsg = ref<Record<string, { ok: boolean; text: string }>>({})
const issuedQrBoxRef = ref<HTMLElement | null>(null)

// Confirmación dentro de la app: window.confirm/prompt pueden ser
// suprimidos por navegadores móviles/webviews y la acción parecía
// no hacer nada. Este modal siempre es visible y cancelable.
const confirmDialog = ref<{
  title: string
  message: string
  confirmLabel: string
  danger: boolean
  showReason: boolean
  reason: string
  resolve: (value: { confirmed: boolean; reason?: string }) => void
} | null>(null)

function askConfirm(options: {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  showReason?: boolean
}): Promise<{ confirmed: boolean; reason?: string }> {
  return new Promise((resolve) => {
    confirmDialog.value = {
      title: options.title,
      message: options.message,
      confirmLabel: options.confirmLabel,
      danger: options.danger ?? false,
      showReason: options.showReason ?? false,
      reason: '',
      resolve,
    }
    document.body.style.overflow = 'hidden'
  })
}
function settleConfirm(confirmed: boolean) {
  const dialog = confirmDialog.value
  if (!dialog) return
  confirmDialog.value = null
  document.body.style.overflow = ''
  dialog.resolve({
    confirmed,
    reason: dialog.showReason ? dialog.reason.trim() || undefined : undefined,
  })
}
function setCustomerActionMsg(customerId: string, ok: boolean, text: string) {
  customerActionMsg.value = {
    ...customerActionMsg.value,
    [customerId]: { ok, text },
  }
}
async function scrollToIssuedQr() {
  await nextTick()
  issuedQrBoxRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

const dateFilter = ref<'today' | 'all' | 'custom'>('today')
const customFilterDate = ref(toMexicoDateStr(new Date()))
const statusFilter = ref<'all' | 'confirmed' | 'completed' | 'cancelled'>('all')
const customerSearch = ref('')
const customerFilter = ref<'active' | 'archived' | 'all'>('active')
const reportPeriod = ref<ReportPeriodKey>('month')

// Formulario de promociones del día
const promoTitle = ref('')
const promoMessage = ref('')
const promoDate = ref(toMexicoDateStr(new Date()))
const promoPrice = ref<string>('')
const publishingPromo = ref(false)
const copiedNotice = ref('')

// Herramienta de envío directo / demo a cualquier número de WhatsApp
const demoTargetPhone = ref(ADMIN_DEMO_PHONE)
const demoTargetName = ref('Cliente Demo')
const demoPreset = ref<'promo' | 'confirm' | 'loyalty' | 'custom'>('confirm')
const demoCustomMessage = ref('')

const overview = ref<AdminOverviewData>({
  appointments: [],
  customers: [],
  events: [],
  services: [],
  promotions: [],
  promotionsTableMissing: false,
  securityRpcReady: true,
  loyaltyQrReady: false,
  dashboardResets: [],
  adminReportsReady: false,
})

// QR privado recién generado: el token solo existe en memoria del panel,
// porque en Supabase se guarda únicamente su hash.
const issuedQr = ref<{
  customerId: string
  customerName: string
  customerPhone: string
  link: string
  qrDataUrl: string
  stamps: number
  completedCards: number
} | null>(null)

let unsubscribeRealtime: (() => void) | null = null
let pollingTimer: ReturnType<typeof setInterval> | null = null

const todayStr = computed(() => toMexicoDateStr(new Date()))

const bookingPublicUrl = computed(() => `${window.location.origin}/reservar`)
const loyaltyPublicUrl = computed(() => `${window.location.origin}/tarjeta`)

const filteredAppointments = computed(() => {
  return overview.value.appointments.filter((appt) => {
    const apptDate = toMexicoDateStr(appt.start_at)
    if (dateFilter.value === 'today' && apptDate !== todayStr.value) {
      return false
    }
    if (dateFilter.value === 'custom' && apptDate !== customFilterDate.value) {
      return false
    }
    if (statusFilter.value !== 'all' && appt.status !== statusFilter.value) {
      return false
    }
    return true
  })
})

const todayAppointmentsList = computed(() =>
  overview.value.appointments
    .filter((a) => toMexicoDateStr(a.start_at) === todayStr.value)
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
)

const upcomingConfirmedList = computed(() =>
  overview.value.appointments
    .filter((a) => a.status === 'confirmed' && !a.customer?.archived_at)
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
)

const activeCustomersList = computed(() =>
  overview.value.customers.filter((c) => !c.archived_at)
)
const archivedCustomersList = computed(() =>
  overview.value.customers.filter((c) => c.archived_at)
)

const filteredCustomers = computed(() => {
  const base =
    customerFilter.value === 'active'
      ? activeCustomersList.value
      : customerFilter.value === 'archived'
        ? archivedCustomersList.value
        : overview.value.customers
  const q = customerSearch.value.trim().toLowerCase()
  if (!q) return base
  return base.filter(
    (c) =>
      c.full_name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q)
  )
})

function futureConfirmedOf(customerId: string): number {
  const nowMs = Date.now()
  return overview.value.appointments.filter(
    (a) =>
      a.customer_id === customerId &&
      a.status === 'confirmed' &&
      new Date(a.start_at).getTime() > nowMs
  ).length
}

function completedCardsOf(cust: CustomerWithLoyalty): number {
  const stored = cust.loyalty?.completed_cards_count
  if (typeof stored === 'number') return stored
  // Antes de ejecutar SQL_FIDELIDAD_CICLOS.sql: estimación desde eventos
  // (cortes canjeados + corte gratis aún pendiente = tarjetas completadas).
  const redeemed = overview.value.events.filter(
    (ev) => ev.customer_id === cust.id && ev.event_type === 'cut_redeemed'
  ).length
  return redeemed + (cust.loyalty?.free_cut_reward_available ? 1 : 0)
}

const optedInContacts = computed(() =>
  overview.value.customers.filter((c) => c.marketing_opt_in && !c.archived_at)
)

const activePromosList = computed(() =>
  overview.value.promotions.filter((p) => p.active)
)

const demoPreviewMessage = computed(() => {
  const name = demoTargetName.value.trim() || 'Cliente'
  if (demoPreset.value === 'custom' && demoCustomMessage.value.trim()) {
    return demoCustomMessage.value.trim()
  }
  if (demoPreset.value === 'promo' && activePromosList.value[0]) {
    const p = activePromosList.value[0]
    const pricePart = p.promo_price !== null ? ` Precio especial: $${p.promo_price}.` : ''
    return `¡Hola ${name}! 🐱💈 En *The Barber Cats* tenemos promoción: *${p.title}* — ${p.message}${pricePart} Agenda aquí: ${bookingPublicUrl.value}?promo=${encodeURIComponent(p.id)}`
  }
  if (demoPreset.value === 'loyalty') {
    return `¡Hola ${name}! 🐱💈 En *The Barber Cats* recuerda que en tu 5.ª visita tienes Facial Gratis y en tu 10.ª visita tu Corte es Gratis. Consulta tus sellos aquí: ${loyaltyPublicUrl.value}`
  }
  return `¡Hola ${name}! 🐱💈 Te confirmamos tu lugar en *The Barber Cats* (Horario: 10:00 AM – 9:00 PM). Consulta tu cita o tarjeta digital aquí: ${loyaltyPublicUrl.value}`
})

const demoWhatsAppHref = computed(() => {
  if (!isValidPhone(demoTargetPhone.value)) return ''
  return buildWhatsAppUrl(demoTargetPhone.value, demoPreviewMessage.value)
})

const lastResetAt = computed(
  () => overview.value.dashboardResets[0]?.reset_at ?? null
)

const report = computed(() =>
  computeBusinessReport({
    appointments: overview.value.appointments,
    customers: overview.value.customers,
    events: overview.value.events,
    range: reportRangeFor(reportPeriod.value, new Date(), lastResetAt.value),
    now: new Date(),
  })
)

const periodOptions: { key: ReportPeriodKey; label: string }[] = [
  { key: 'today', label: 'Hoy' },
  { key: 'week', label: 'Esta semana' },
  { key: 'month', label: 'Este mes' },
  { key: 'sinceReset', label: 'Desde el último reinicio' },
  { key: 'all', label: 'Todo' },
]

function money(value: number): string {
  return `$${Math.round(value).toLocaleString('es-MX')}`
}

function resetSummaryText(summary: Record<string, unknown>): string {
  const revenue = Number(summary.revenue ?? 0)
  const completed = Number(summary.completedCount ?? 0)
  const label = String(summary.periodLabel ?? 'Periodo cerrado')
  return `${label}: ${money(revenue)} cobrados · ${completed} citas completadas`
}

function isAuthorizedSession(s: Session | null): boolean {
  if (!s?.user?.email) return false
  return s.user.email.trim().toLowerCase() === ADMIN_EMAIL
}

function updateSyncClock() {
  lastSyncLabel.value = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'America/Mexico_City',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(new Date())
}

async function loadOverview(silent = false, preserveMessages = false) {
  if (!isAuthorizedSession(session.value)) return
  if (!silent) loadingData.value = true
  if (!preserveMessages) errorMsg.value = ''
  try {
    overview.value = await fetchAdminOverview()
    updateSyncClock()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'Error al cargar los datos.'
  } finally {
    if (!silent) loadingData.value = false
  }
}

async function handleSignIn() {
  authError.value = ''
  signingIn.value = true
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value,
    })
    if (error) {
      authError.value = error.message
      return
    }
    if (!isAuthorizedSession(data.session)) {
      await supabase.auth.signOut()
      session.value = null
      authError.value =
        'Acceso denegado: esta cuenta no está autorizada como administrador.'
      return
    }
    session.value = data.session
    await loadOverview()
  } catch (err) {
    authError.value =
      err instanceof Error ? err.message : 'No se pudo iniciar sesión.'
  } finally {
    signingIn.value = false
  }
}

async function handleSignOut() {
  await supabase.auth.signOut()
  session.value = null
}

async function handleComplete(appt: Appointment) {
  actionLoadingId.value = appt.id
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    const res = await completeAppointmentAndAddStamp(appt)
    if (res.unlockedFreeCut) {
      feedbackMsg.value = `Corte completado para ${appt.customer?.full_name ?? 'cliente'}: completó su tarjeta (lleva ${res.completedCards} completada(s)), desbloqueó CORTE GRATIS y su nueva tarjeta inició en 0/10.`
    } else if (res.unlockedFacial) {
      feedbackMsg.value = `Corte completado para ${appt.customer?.full_name ?? 'cliente'}: llegó a 5 visitas y desbloqueó FACIAL GRATIS.`
    } else {
      feedbackMsg.value = `Corte completado para ${appt.customer?.full_name ?? 'cliente'}. Sellos actuales: ${res.newVisitsCount}/10.`
    }
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo completar la cita.'
  } finally {
    actionLoadingId.value = null
  }
}

async function handleCancel(appt: Appointment) {
  actionLoadingId.value = appt.id
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await cancelAppointment(appt.id)
    feedbackMsg.value = `Cita de ${appt.customer?.full_name ?? 'cliente'} cancelada. El espacio quedó libre nuevamente.`
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo cancelar la cita.'
  } finally {
    actionLoadingId.value = null
  }
}

async function handleRedeem(customerId: string, type: 'facial' | 'cut') {
  actionLoadingId.value = `${customerId}-${type}`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await redeemReward(customerId, type)
    feedbackMsg.value =
      type === 'facial'
        ? 'Facial gratis marcado como canjeado.'
        : 'Corte gratis marcado como canjeado.'
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo canjear el premio.'
  } finally {
    actionLoadingId.value = null
  }
}

async function issueQrForCustomer(
  cust: CustomerWithLoyalty
): Promise<{ link: string; qrDataUrl: string }> {
  const token = await issueLoyaltyCardToken(cust.id)
  const link = `${window.location.origin}/tarjeta?t=${token}`
  const qrDataUrl = await QRCode.toDataURL(link, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
  })
  issuedQr.value = {
    customerId: cust.id,
    customerName: cust.full_name,
    customerPhone: cust.phone,
    link,
    qrDataUrl,
    stamps: cust.loyalty?.visits_count ?? 0,
    completedCards: completedCardsOf(cust),
  }
  return { link, qrDataUrl }
}

async function handleIssueQr(cust: CustomerWithLoyalty) {
  if (cust.loyaltyCardIssuedAt) {
    const { confirmed } = await askConfirm({
      title: 'Regenerar código QR',
      message:
        `Regenerar el QR de ${cust.full_name} invalidará de inmediato ` +
        'su enlace/QR anterior. El cliente deberá usar el nuevo enlace ' +
        'para ver su tarjeta de fidelidad con sus sellos. ¿Continuar?',
      confirmLabel: 'Sí, regenerar QR',
      danger: true,
    })
    if (!confirmed) return
  }
  actionLoadingId.value = `${cust.id}-qr`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await issueQrForCustomer(cust)
    await loadOverview(true, true)
    feedbackMsg.value = `QR privado generado para ${cust.full_name}. Ya puedes enviárselo por WhatsApp: el mensaje incluye el enlace a su tarjeta visual con sellos.`
    setCustomerActionMsg(cust.id, true, 'QR generado. Revisa la tarjeta y envíala por WhatsApp.')
    await scrollToIssuedQr()
  } catch (err) {
    const text =
      err instanceof Error ? err.message : 'No se pudo generar el QR.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

/**
 * Botón principal de tarjeta: nunca envía un WhatsApp sin enlace privado.
 * Reutiliza el QR recién emitido en memoria; si ya existía uno no
 * recuperable pide confirmación para regenerarlo; si no había, lo genera.
 */
async function handleSendCardWhatsApp(cust: CustomerWithLoyalty) {
  feedbackMsg.value = ''
  errorMsg.value = ''
  if (issuedQr.value?.customerId === cust.id) {
    window.open(issuedQrWhatsAppHref.value, '_blank', 'noopener')
    setCustomerActionMsg(cust.id, true, 'WhatsApp abierto con el enlace privado de su tarjeta.')
    return
  }
  if (cust.loyaltyCardIssuedAt) {
    const { confirmed } = await askConfirm({
      title: 'Enviar tarjeta por WhatsApp',
      message:
        `${cust.full_name} ya tiene un QR, pero por seguridad el enlace ` +
        'anterior no se puede volver a mostrar. Para enviarle su tarjeta ' +
        'hay que regenerar el QR: el enlace anterior dejará de funcionar. ' +
        '¿Regenerar y enviar el nuevo por WhatsApp?',
      confirmLabel: 'Regenerar y enviar',
      danger: true,
    })
    if (!confirmed) return
  }
  // Abrir la ventana dentro del gesto del usuario evita el bloqueo de
  // popups en móvil tras la llamada asíncrona a Supabase.
  const waWindow = window.open('', '_blank')
  actionLoadingId.value = `${cust.id}-wa-card`
  try {
    await issueQrForCustomer(cust)
    await loadOverview(true, true)
    const href = issuedQrWhatsAppHref.value
    if (waWindow && !waWindow.closed) {
      waWindow.location.href = href
    } else {
      feedbackMsg.value =
        'Tarjeta generada. Toca “Enviar por WhatsApp” en la tarjeta para abrir el mensaje con su enlace privado.'
    }
    if (waWindow && !waWindow.closed) {
      feedbackMsg.value = `WhatsApp abierto para ${cust.full_name} con el enlace privado a su tarjeta visual con sellos.`
    }
    setCustomerActionMsg(cust.id, true, 'Tarjeta lista: el mensaje incluye su enlace privado con sellos.')
    await scrollToIssuedQr()
  } catch (err) {
    waWindow?.close()
    const text =
      err instanceof Error
        ? err.message
        : 'No se pudo generar la tarjeta para enviar por WhatsApp.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

async function handleRevokeQr(cust: CustomerWithLoyalty) {
  const { confirmed } = await askConfirm({
    title: 'Revocar código QR',
    message:
      `Revocar el QR de ${cust.full_name} hará que su enlace/QR actual ` +
      'deje de funcionar de inmediato. Podrás generar uno nuevo cuando ' +
      'quieras. ¿Continuar?',
    confirmLabel: 'Sí, revocar QR',
    danger: true,
  })
  if (!confirmed) return
  actionLoadingId.value = `${cust.id}-qr-revoke`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await revokeLoyaltyCardToken(cust.id)
    if (issuedQr.value?.customerId === cust.id) issuedQr.value = null
    await loadOverview(true, true)
    const stillIssued = overview.value.customers.find(
      (c) => c.id === cust.id
    )?.loyaltyCardIssuedAt
    if (stillIssued) {
      throw new Error(
        'Supabase no confirmó la revocación: el QR sigue activo. ' +
          'Ejecuta supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql y vuelve a intentarlo.'
      )
    }
    feedbackMsg.value = `QR de ${cust.full_name} revocado. Su enlace anterior ya no funciona.`
    setCustomerActionMsg(cust.id, true, 'QR revocado correctamente.')
  } catch (err) {
    const text =
      err instanceof Error ? err.message : 'No se pudo revocar el QR.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

async function copyIssuedQrLink() {
  if (!issuedQr.value) return
  try {
    await navigator.clipboard.writeText(issuedQr.value.link)
    feedbackMsg.value = 'Enlace privado copiado.'
  } catch {
    errorMsg.value = 'No se pudo copiar; selecciona el enlace y cópialo manualmente.'
  }
}

const issuedQrWhatsAppHref = computed(() => {
  if (!issuedQr.value) return ''
  const text = buildLoyaltyQrWhatsAppText({
    customerName: issuedQr.value.customerName,
    link: issuedQr.value.link,
    stamps: issuedQr.value.stamps,
    completedCards: issuedQr.value.completedCards,
  })
  return buildWhatsAppUrl(issuedQr.value.customerPhone, text)
})

function downloadIssuedQr() {
  if (!issuedQr.value) return
  const a = document.createElement('a')
  a.href = issuedQr.value.qrDataUrl
  a.download = `tarjeta-fidelidad-${issuedQr.value.customerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñ]+/gi, '-')}.png`
  a.click()
  feedbackMsg.value =
    'QR descargado como imagen PNG. Puedes adjuntarlo manualmente en WhatsApp.'
}

/* ---------- Archivo de clientes y reinicio de contadores ---------- */

async function handleArchiveCustomer(cust: CustomerWithLoyalty) {
  const future = futureConfirmedOf(cust.id)
  const first = await askConfirm({
    title: 'Eliminar contacto',
    message:
      `¿Eliminar el contacto de ${cust.full_name}? Se archivará: dejará ` +
      'de aparecer en clientes activos, su QR se revocará y ese teléfono ' +
      'ya no podrá agendar en línea. Sus citas e ingresos históricos se ' +
      'conservan para los reportes y podrás restaurarlo cuando quieras.' +
      (future > 0
        ? ` Tiene ${future} cita(s) futura(s) confirmada(s), que se cancelarán si continúas.`
        : ''),
    confirmLabel: future > 0 ? 'Eliminar y cancelar citas' : 'Sí, eliminar contacto',
    danger: true,
    showReason: true,
  })
  if (!first.confirmed) return
  actionLoadingId.value = `${cust.id}-archive`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    const res = await archiveCustomer(cust.id, future > 0, first.reason)
    if (issuedQr.value?.customerId === cust.id) issuedQr.value = null
    await loadOverview(true, true)
    const after = overview.value.customers.find((c) => c.id === cust.id)
    if (after && !after.archived_at) {
      throw new Error(
        'Supabase no confirmó el archivo: el contacto sigue activo. ' +
          'Ejecuta supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql y vuelve a intentarlo.'
      )
    }
    feedbackMsg.value =
      `Contacto de ${cust.full_name} eliminado de clientes activos (archivado).` +
      (res.futureCancelled > 0
        ? ` Se cancelaron ${res.futureCancelled} cita(s) futura(s).`
        : '') +
      ' Puedes restaurarlo en Archivados.'
  } catch (err) {
    const text =
      err instanceof Error ? err.message : 'No se pudo eliminar el contacto.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

async function handleRestoreCustomer(cust: CustomerWithLoyalty) {
  actionLoadingId.value = `${cust.id}-restore`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await restoreCustomer(cust.id)
    await loadOverview(true, true)
    feedbackMsg.value =
      `${cust.full_name} volvió a clientes activos. Si necesita tarjeta, genera un QR nuevo.`
    setCustomerActionMsg(cust.id, true, 'Contacto restaurado.')
  } catch (err) {
    const text =
      err instanceof Error ? err.message : 'No se pudo restaurar el contacto.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

async function handleDeleteCustomer(cust: CustomerWithLoyalty) {
  const { confirmed } = await askConfirm({
    title: 'Eliminar definitivamente',
    message:
      `¿Eliminar definitivamente a ${cust.full_name}? Solo es posible ` +
      'porque no tiene citas ni historial. Esta acción no se puede deshacer.',
    confirmLabel: 'Sí, eliminar definitivamente',
    danger: true,
  })
  if (!confirmed) return
  actionLoadingId.value = `${cust.id}-delete`
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await deleteCustomerIfNoHistory(cust.id)
    await loadOverview(true, true)
    feedbackMsg.value = `Contacto de ${cust.full_name} eliminado definitivamente.`
  } catch (err) {
    const text =
      err instanceof Error ? err.message : 'No se pudo eliminar el contacto.'
    errorMsg.value = text
    setCustomerActionMsg(cust.id, false, text)
  } finally {
    actionLoadingId.value = null
  }
}

function handleExportCsv() {
  const now = new Date()
  const csv = buildReportCsv(report.value, now)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = reportCsvFilename(report.value, now)
  a.click()
  URL.revokeObjectURL(url)
  feedbackMsg.value = `Reporte de ${report.value.range.label.toLowerCase()} exportado en CSV para Excel.`
}

async function handleResetCounters() {
  if (!overview.value.adminReportsReady) {
    errorMsg.value =
      'Falta ejecutar supabase/SQL_ADMIN_CLIENTES_REPORTES.sql en Supabase (SQL Editor) para reiniciar contadores con corte guardado.'
    return
  }
  const r = report.value
  const { confirmed: ok } = await askConfirm({
    title: 'Reiniciar contadores',
    message:
      `Se guardará un corte con el resumen actual (${r.range.label}: ` +
      `${money(r.revenue)} cobrados, ${r.completedCount} citas completadas, ` +
      `${r.newCustomers} clientes nuevos) y desde este momento el periodo ` +
      '"Desde el último reinicio" contará ingresos, citas y clientes nuevos desde cero. ' +
      'No se borra ninguna cita, cliente ni ingreso histórico: los reportes ' +
      'por mes y el historial completo seguirán disponibles.',
    confirmLabel: 'Sí, reiniciar contadores',
    danger: true,
  })
  if (!ok) return
  actionLoadingId.value = 'dashboard-reset'
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await createDashboardReset({
      periodStartIso: lastResetAt.value,
      summary: {
        periodLabel: r.range.label,
        revenue: r.revenue,
        completedCount: r.completedCount,
        cancelledCount: r.cancelledCount,
        attendedCustomers: r.attendedCustomers,
        newCustomers: r.newCustomers,
        recurrentCustomers: r.recurrentCustomers,
      },
      createdBy: session.value?.user?.email ?? null,
    })
    reportPeriod.value = 'sinceReset'
    feedbackMsg.value =
      'Contadores reiniciados con corte guardado. El historial no se borró.'
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo reiniciar los contadores.'
  } finally {
    actionLoadingId.value = null
  }
}

async function handlePublishPromo() {
  if (!promoTitle.value.trim() || !promoMessage.value.trim()) return
  publishingPromo.value = true
  feedbackMsg.value = ''
  errorMsg.value = ''
  try {
    await createPromotion({
      title: promoTitle.value,
      message: promoMessage.value,
      promoDate: promoDate.value,
      promoPrice: promoPrice.value ? Number(promoPrice.value) : null,
    })
    promoTitle.value = ''
    promoMessage.value = ''
    promoPrice.value = ''
    feedbackMsg.value =
      'Promoción publicada. Ya aparece como alerta en la web de clientes y puedes enviarla por WhatsApp.'
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo publicar la promoción.'
  } finally {
    publishingPromo.value = false
  }
}

async function handleTogglePromo(promo: PromotionItem) {
  try {
    await togglePromotionActive(promo.id, !promo.active)
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'Error al actualizar promoción.'
  }
}

async function handleDeletePromo(promo: PromotionItem) {
  try {
    await deletePromotion(promo.id)
    await loadOverview()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'Error al eliminar promoción.'
  }
}

async function copySqlSnippet() {
  await navigator.clipboard.writeText(PRODUCTION_SECURITY_SQL)
  copiedNotice.value = 'SQL copiado al portapapeles.'
  setTimeout(() => {
    copiedNotice.value = ''
  }, 3000)
}

async function copyPromoBroadcast(promo: PromotionItem) {
  const promoLink = `${bookingPublicUrl.value}?promo=${encodeURIComponent(promo.id)}`
  const datePart = promo.promo_date
    ? ` Válida el ${formatDateLong(promo.promo_date)}.`
    : ''
  const pricePart =
    promo.promo_price !== null ? ` Precio especial: $${promo.promo_price}.` : ''
  const msg = `🔥 *${promo.title}* en The Barber Cats 🐱💈\n${promo.message}${pricePart}${datePart}\nAgenda aquí: ${promoLink}`
  await navigator.clipboard.writeText(msg)
  feedbackMsg.value =
    'Mensaje de difusión con enlace promocional copiado para pegar en WhatsApp.'
}

function statusText(status: string): string {
  if (status === 'confirmed') return 'Confirmada'
  if (status === 'completed') return 'Completada'
  if (status === 'cancelled') return 'Cancelada'
  return status
}

function handleWindowFocus() {
  if (isAuthorizedSession(session.value)) {
    void loadOverview(true)
  }
}

onMounted(async () => {
  const { data } = await supabase.auth.getSession()
  if (isAuthorizedSession(data.session)) {
    session.value = data.session
  } else if (data.session) {
    await supabase.auth.signOut()
    session.value = null
  }
  authLoading.value = false

  if (session.value) {
    await loadOverview()
  }

  unsubscribeRealtime = subscribeToAllBusinessChanges(() => {
    if (isAuthorizedSession(session.value)) {
      void loadOverview(true)
    }
  })

  window.addEventListener('focus', handleWindowFocus)
  window.addEventListener('keydown', handleMenuKeydown)
  pollingTimer = setInterval(() => {
    if (isAuthorizedSession(session.value) && document.visibilityState === 'visible') {
      void loadOverview(true)
    }
  }, 30_000)
})

onUnmounted(() => {
  unsubscribeRealtime?.()
  window.removeEventListener('focus', handleWindowFocus)
  window.removeEventListener('keydown', handleMenuKeydown)
  document.body.style.overflow = ''
  if (pollingTimer) clearInterval(pollingTimer)
})
</script>

<template>
  <section class="admin-page">
    <div v-if="authLoading" class="panel-center">
      Verificando sesión de administración...
    </div>

    <!-- LOGIN PRIVADO DE ADMINISTRACIÓN -->
    <div v-else-if="!session" class="login-wrap">
      <form class="login-card" @submit.prevent="handleSignIn">
        <div class="login-head">
          <img
            src="/barber-cats-logo.png"
            alt="Logo The Barber Cats"
            class="login-logo"
          />
          <div>
            <span class="eyebrow">ACCESO RESTRINGIDO</span>
            <h1>Panel de Administración</h1>
            <p>Inicia sesión con tu cuenta autorizada de Supabase Auth.</p>
          </div>
        </div>

        <label class="field">
          <span>Correo electrónico administrador</span>
          <input
            v-model="email"
            type="email"
            autocomplete="username"
            required
          />
        </label>

        <label class="field">
          <span>Contraseña</span>
          <input
            v-model="password"
            type="password"
            autocomplete="current-password"
            required
          />
        </label>

        <div v-if="authError" class="error-box">{{ authError }}</div>

        <button type="submit" class="btn-primary full-width" :disabled="signingIn">
          {{ signingIn ? 'Ingresando...' : 'Entrar al dashboard' }}
        </button>

        <div class="auth-tip">
          <strong>Seguridad activa:</strong> Solo la cuenta administradora
          autorizada puede acceder a este panel y modificar citas, ingresos y
          promociones.
        </div>
      </form>
    </div>

    <!-- DASHBOARD EJECUTIVO COMPLETO -->
    <template v-else>
      <header class="admin-topbar">
        <button
          ref="menuButtonRef"
          type="button"
          class="menu-toggle"
          aria-label="Abrir menú de administración"
          aria-controls="admin-drawer"
          :aria-expanded="menuOpen"
          @click="openMenu"
        >
          <span aria-hidden="true">☰</span>
        </button>
        <div class="topbar-brand">
          <img src="/barber-cats-logo.png" alt="" class="topbar-logo" />
          <div class="topbar-titles">
            <strong>The Barber Cats</strong>
            <span>{{ currentSectionLabel }}</span>
          </div>
        </div>
        <span class="live-badge" :title="lastSyncLabel ? `Actualizado ${lastSyncLabel}` : 'En vivo'">
          <span class="live-dot" />
          <span class="live-text">En vivo</span>
        </span>
      </header>

      <div
        v-if="menuOpen"
        class="drawer-overlay"
        aria-hidden="true"
        @click="closeMenu()"
      />
      <aside
        id="admin-drawer"
        class="admin-drawer"
        :class="{ open: menuOpen }"
        role="dialog"
        aria-modal="true"
        aria-label="Menú de administración"
        :aria-hidden="!menuOpen"
        :inert="!menuOpen"
      >
        <div class="drawer-head">
          <img src="/barber-cats-logo.png" alt="" class="drawer-logo" />
          <div>
            <strong>The Barber Cats</strong>
            <span>Panel de administración</span>
          </div>
          <button
            ref="menuCloseRef"
            type="button"
            class="drawer-close"
            aria-label="Cerrar menú"
            @click="closeMenu()"
          >
            ✕
          </button>
        </div>
        <nav class="drawer-nav" aria-label="Secciones">
          <button type="button" class="drawer-item" :class="{ active: activeTab === 'dashboard' }" @click="goToSection('dashboard')">
            <span aria-hidden="true">📊</span> Dashboard
          </button>
          <button type="button" class="drawer-item" :class="{ active: activeTab === 'appointments' }" @click="goToSection('appointments')">
            <span aria-hidden="true">📅</span> Citas
            <span class="drawer-count">{{ filteredAppointments.length }}</span>
          </button>
          <button type="button" class="drawer-item" :class="{ active: activeTab === 'customers' }" @click="goToSection('customers')">
            <span aria-hidden="true">👥</span> Clientes
            <span class="drawer-count">{{ activeCustomersList.length }}</span>
          </button>
          <button type="button" class="drawer-item" :class="{ active: activeTab === 'promos' }" @click="goToSection('promos')">
            <span aria-hidden="true">📲</span> Promociones
            <span class="drawer-count">{{ activePromosList.length }}</span>
          </button>
          <button type="button" class="drawer-item" :class="{ active: activeTab === 'events' }" @click="goToSection('events')">
            <span aria-hidden="true">🗄️</span> Eventos
            <span class="drawer-count">{{ overview.events.length }}</span>
          </button>
        </nav>
        <div class="drawer-separator" />
        <div class="drawer-nav" aria-label="Acciones">
          <button type="button" class="drawer-item" :disabled="loadingData" @click="closeMenu(false); loadOverview()">
            <span aria-hidden="true">↻</span> {{ loadingData ? 'Actualizando…' : 'Actualizar datos' }}
          </button>
          <button type="button" class="drawer-item" @click="closeMenu(false); handleExportCsv()">
            <span aria-hidden="true">⬇</span> Exportar reporte CSV
          </button>
          <button
            type="button"
            class="drawer-item danger"
            :disabled="actionLoadingId === 'dashboard-reset'"
            @click="closeMenu(false); handleResetCounters()"
          >
            <span aria-hidden="true">⟲</span>
            {{ actionLoadingId === 'dashboard-reset' ? 'Guardando corte…' : 'Reiniciar contadores' }}
          </button>
          <a class="drawer-item" href="/reservar" @click="closeMenu(false)">
            <span aria-hidden="true">💈</span> Ver apartado de cliente
          </a>
          <button type="button" class="drawer-item danger" @click="closeMenu(false); handleSignOut()">
            <span aria-hidden="true">⏻</span> Cerrar sesión
          </button>
        </div>
      </aside>

      <!-- Alerta de seguridad SQL si faltan RPCs o tabla promotions -->
      <div
        v-if="overview.promotionsTableMissing || !overview.securityRpcReady"
        class="security-banner"
      >
        <div>
          <strong>⚠️ Activa el blindaje de producción en Supabase (1 paso):</strong>
          <span>
            Ejecuta el archivo <code>supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql</code>
            en tu Supabase SQL Editor para blindar los teléfonos de clientes (RLS),
            activar bloqueo atómico de horarios y habilitar promociones.
          </span>
        </div>
        <div class="toolbar-actions">
          <button type="button" class="btn-secondary" @click="copySqlSnippet">
            Copiar SQL rápido
          </button>
          <button type="button" class="btn-primary" @click="loadOverview()">
            Verificar ahora
          </button>
          <span v-if="copiedNotice" class="copied-tag">{{ copiedNotice }}</span>
        </div>
      </div>

      <div class="admin-toasts" aria-live="polite">
        <div v-if="feedbackMsg" class="success-box admin-toast" role="status">
          <span>{{ feedbackMsg }}</span>
          <button type="button" aria-label="Cerrar aviso" @click="feedbackMsg = ''">✕</button>
        </div>
        <div v-if="errorMsg" class="error-box admin-toast" role="alert">
          <span>{{ errorMsg }}</span>
          <button type="button" aria-label="Cerrar aviso" @click="errorMsg = ''">✕</button>
        </div>
      </div>

      <div
        v-if="confirmDialog"
        class="confirm-overlay"
        @click.self="settleConfirm(false)"
      >
        <div
          class="confirm-card"
          role="alertdialog"
          aria-modal="true"
          :aria-label="confirmDialog.title"
        >
          <h3>{{ confirmDialog.title }}</h3>
          <p>{{ confirmDialog.message }}</p>
          <label v-if="confirmDialog.showReason" class="field">
            <span>Motivo (opcional)</span>
            <input
              v-model="confirmDialog.reason"
              type="text"
              placeholder="Ej. ya no viene, número equivocado…"
            />
          </label>
          <div class="confirm-actions">
            <button type="button" class="btn-secondary" @click="settleConfirm(false)">
              Cancelar
            </button>
            <button
              type="button"
              :class="confirmDialog.danger ? 'btn-danger-solid' : 'btn-primary'"
              @click="settleConfirm(true)"
            >
              {{ confirmDialog.confirmLabel }}
            </button>
          </div>
        </div>
      </div>


      <!-- TAB 0: RESUMEN EJECUTIVO DEL NEGOCIO -->
      <section v-if="activeTab === 'dashboard'" class="tab-panel">
        <div class="dashboard-head">
          <h2>Dashboard del Negocio</h2>
          <span class="muted">Datos útiles del periodo, sin adornos.</span>
        </div>
      <!-- Periodo del reporte: todos los indicadores siguen esta selección -->
      <div class="report-toolbar">
        <div class="period-segmented" role="group" aria-label="Periodo del reporte">
          <button
            v-for="opt in periodOptions"
            :key="opt.key"
            type="button"
            class="filter-chip"
            :class="{ active: reportPeriod === opt.key }"
            @click="reportPeriod = opt.key"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>
      <p v-if="!overview.adminReportsReady" class="report-note">
        Para archivar clientes y reiniciar contadores con corte guardado, ejecuta
        <code>supabase/SQL_ADMIN_CLIENTES_REPORTES.sql</code> en Supabase
        (SQL Editor). Los indicadores y el CSV ya funcionan sin ese paso.
      </p>
      <p v-else-if="lastResetAt" class="report-note">
        Último corte de contadores: {{ formatDateTimeShort(lastResetAt) }}.
        Reiniciar no borra historial; solo empieza a contar desde cero en
        “Desde el último reinicio”.
      </p>

      <!-- KPIs útiles para operar y reportar el mes, sin datos de adorno -->
      <div class="kpi-grid">
        <div class="kpi-card highlight">
          <span>Ingresos cobrados · {{ report.range.label }}</span>
          <strong>{{ money(report.revenue) }}</strong>
          <small>
            Solo citas completadas y cobradas.
            <template v-if="report.revenueChangePct !== null">
              {{ report.revenueChangePct >= 0 ? '▲' : '▼' }}
              {{ Math.abs(report.revenueChangePct) }}% vs periodo anterior
              ({{ money(report.previousRevenue ?? 0) }}).
            </template>
          </small>
        </div>

        <div class="kpi-card">
          <span>Citas completadas · {{ report.range.label }}</span>
          <strong>{{ report.completedCount }}</strong>
          <small>
            Próximas confirmadas: {{ report.upcomingConfirmed }}
            ({{ money(report.upcomingRevenue) }} por cobrar).
          </small>
        </div>

        <div class="kpi-card">
          <span>Cancelaciones · {{ report.range.label }}</span>
          <strong>{{ report.cancelledCount }} · {{ report.cancellationRatePct }}%</strong>
          <small>Canceladas entre citas completadas + canceladas del periodo.</small>
        </div>

        <div class="kpi-card">
          <span>Clientes atendidos · {{ report.range.label }}</span>
          <strong>{{ report.attendedCustomers }}</strong>
          <small>
            Nuevos registrados: {{ report.newCustomers }} · Recurrentes:
            {{ report.recurrentCustomers }} ({{ report.recurrenceRatePct }}%).
          </small>
        </div>

        <div class="kpi-card">
          <span>Servicio que más ingresos genera</span>
          <strong class="kpi-text">{{ report.topRevenueService?.name ?? '—' }}</strong>
          <small>
            {{ money(report.topRevenueService?.revenue ?? 0) }} cobrados ·
            Más solicitado: {{ report.topRequestedService?.name ?? '—' }}
            ({{ report.topRequestedService?.requested ?? 0 }} citas).
          </small>
        </div>

        <div class="kpi-card">
          <span>Día y hora con más citas</span>
          <strong class="kpi-text">{{ report.peakDayLabel ?? '—' }}</strong>
          <small>
            Hora pico: {{ report.peakHourLabel ?? '—' }}. Útil para horarios
            y promociones.
          </small>
        </div>

        <div class="kpi-card">
          <span>Recompensas de fidelidad</span>
          <strong>{{ report.rewardsPending }} por canjear</strong>
          <small>
            Canjeadas en el periodo: {{ report.rewardsRedeemed }} · Tarjetas
            completadas: {{ report.cardsCompleted }}.
          </small>
        </div>

        <div class="kpi-card">
          <span>Clientes activos</span>
          <strong>{{ report.activeCustomers }}</strong>
          <small>
            Archivados: {{ report.archivedCustomers }} · En riesgo de no
            volver (30+ días): {{ report.atRisk.length }}.
          </small>
        </div>
      </div>

        <!-- Agenda de Hoy (se actualiza en vivo) -->
        <article class="analytics-card">
          <div class="section-row">
            <h3>Agenda de Hoy ({{ formatDateLong(todayStr) }})</h3>
            <span class="stamps-pill">
              {{ todayAppointmentsList.length }} registradas hoy
            </span>
          </div>

          <p v-if="todayAppointmentsList.length === 0" class="empty-state">
            No hay citas agendadas para hoy ({{ formatDateLong(todayStr) }}).
            Revisa abajo las próximas citas agendadas para otros días.
          </p>

          <div v-else class="appointments-list">
            <article
              v-for="appt in todayAppointmentsList"
              :key="appt.id"
              class="appt-row"
            >
              <div class="appt-main">
                <div class="appt-top">
                  <strong>{{ appt.customer?.full_name ?? 'Cliente' }}</strong>
                  <span class="status-pill" :class="appt.status">
                    {{ statusText(appt.status) }}
                  </span>
                </div>
                <div class="appt-meta">
                  <span>✂️ {{ appt.service?.name ?? 'Servicio' }} · ${{ appt.final_price }}</span>
                  <span>
                    🕒 {{ formatTimeFromIso(appt.start_at) }} –
                    {{ formatTimeFromIso(appt.end_at) }}
                  </span>
                  <span v-if="appt.customer?.phone">
                    📱 {{ formatPhoneDisplay(appt.customer.phone) }}
                  </span>
                </div>
              </div>

              <div class="appt-actions">
                <a
                  v-if="appt.customer?.phone"
                  :href="buildWhatsAppAppointmentLink(appt, loyaltyPublicUrl)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="wa-btn"
                >
                  📲 WhatsApp
                </a>
                <button
                  v-if="appt.status === 'confirmed'"
                  type="button"
                  class="btn-primary"
                  :disabled="actionLoadingId === appt.id"
                  @click="handleComplete(appt)"
                >
                  ✓ Cobrar y dar sello
                </button>
                <button
                  v-if="appt.status === 'confirmed'"
                  type="button"
                  class="btn-danger-outline"
                  :disabled="actionLoadingId === appt.id"
                  @click="handleCancel(appt)"
                >
                  Cancelar
                </button>
              </div>
            </article>
          </div>
        </article>

        <!-- Próximas citas por atender (hoy y días siguientes) -->
        <article class="analytics-card">
          <div class="section-row">
            <h3>Próximas citas confirmadas por atender ({{ upcomingConfirmedList.length }})</h3>
            <button
              type="button"
              class="btn-secondary"
              @click="
                dateFilter = 'all';
                activeTab = 'appointments';
              "
            >
              Ver todas las citas
            </button>
          </div>

          <p v-if="upcomingConfirmedList.length === 0" class="empty-state">
            No hay citas pendientes por atender en este momento.
          </p>

          <div v-else class="appointments-list">
            <article
              v-for="appt in upcomingConfirmedList.slice(0, 6)"
              :key="appt.id"
              class="appt-row"
            >
              <div class="appt-main">
                <div class="appt-top">
                  <strong>{{ appt.customer?.full_name ?? 'Cliente' }}</strong>
                  <span class="status-pill confirmed">Confirmada</span>
                </div>
                <div class="appt-meta">
                  <span>✂️ {{ appt.service?.name ?? 'Servicio' }} · ${{ appt.final_price }}</span>
                  <span>
                    🕒 {{ formatDateTimeShort(appt.start_at) }} –
                    {{ formatTimeFromIso(appt.end_at) }}
                  </span>
                  <span v-if="appt.customer?.phone">
                    📱 {{ formatPhoneDisplay(appt.customer.phone) }}
                  </span>
                </div>
              </div>
              <div class="appt-actions">
                <a
                  v-if="appt.customer?.phone"
                  :href="buildWhatsAppAppointmentLink(appt, loyaltyPublicUrl)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="wa-btn"
                >
                  📲 WhatsApp
                </a>
                <button
                  type="button"
                  class="btn-primary"
                  :disabled="actionLoadingId === appt.id"
                  @click="handleComplete(appt)"
                >
                  ✓ Completar corte (+1 sello)
                </button>
                <button
                  type="button"
                  class="btn-danger-outline"
                  :disabled="actionLoadingId === appt.id"
                  @click="handleCancel(appt)"
                >
                  Cancelar
                </button>
              </div>
            </article>
          </div>
        </article>

        <!-- Analítica accionable del periodo seleccionado -->
        <div class="analytics-grid">
          <article class="analytics-card">
            <h3>Ingresos por servicio · {{ report.range.label }}</h3>
            <p v-if="report.serviceBreakdown.length === 0" class="empty-state">
              Aún no hay citas en este periodo. Los datos aparecerán conforme
              los clientes reserven y se completen citas.
            </p>
            <div v-else class="bars-list">
              <div
                v-for="item in report.serviceBreakdown"
                :key="item.name"
                class="bar-item"
              >
                <div class="bar-top">
                  <strong>{{ item.name }}</strong>
                  <span>
                    {{ item.requested }} solicitadas · {{ item.completed }}
                    completadas · {{ money(item.revenue) }} cobrado
                  </span>
                </div>
                <div class="bar-track">
                  <div
                    class="bar-fill"
                    :style="{
                      width: `${report.revenue > 0 ? Math.round((item.revenue / report.revenue) * 100) : 0}%`,
                    }"
                  />
                </div>
              </div>
            </div>
          </article>

          <article class="analytics-card">
            <h3>Clientes en riesgo de no volver</h3>
            <p class="muted">
              Activos con al menos una visita, 30+ días sin venir y sin cita
              futura. Escríbeles para recuperarlos.
            </p>
            <p v-if="report.atRisk.length === 0" class="empty-state">
              Ningún cliente en riesgo por ahora. Buen trabajo de retención.
            </p>
            <div v-else class="appointments-list">
              <article
                v-for="cust in report.atRisk.slice(0, 8)"
                :key="cust.id"
                class="appt-row"
              >
                <div class="appt-main">
                  <div class="appt-top">
                    <strong>{{ cust.fullName }}</strong>
                    <span class="status-pill cancelled">
                      {{ cust.daysSince }} días sin visita
                    </span>
                  </div>
                  <div class="appt-meta">
                    <span>Última visita: {{ cust.lastVisitDate }}</span>
                    <span>{{ cust.completedVisits }} visita(s) completada(s)</span>
                  </div>
                </div>
                <div class="appt-actions">
                  <a
                    :href="
                      buildWhatsAppUrl(
                        cust.phone,
                        `¡Hola ${cust.fullName}! 🐱💈 Te extrañamos en *The Barber Cats*. Agenda tu próximo corte aquí: ${bookingPublicUrl}`
                      )
                    "
                    target="_blank"
                    rel="noopener noreferrer"
                    class="wa-btn"
                  >
                    📲 WhatsApp
                  </a>
                </div>
              </article>
            </div>
          </article>
        </div>

        <article v-if="overview.dashboardResets.length > 0" class="analytics-card">
          <h3>Cortes de contadores guardados</h3>
          <p class="muted">
            Cada reinicio guarda el resumen del periodo cerrado. Nada se borra:
            el historial completo sigue en “Todo” y en los reportes mensuales.
          </p>
          <div class="appointments-list">
            <article
              v-for="reset in overview.dashboardResets"
              :key="reset.id"
              class="appt-row"
            >
              <div class="appt-main">
                <div class="appt-top">
                  <strong>Corte del {{ formatDateTimeShort(reset.reset_at) }}</strong>
                </div>
                <div class="appt-meta">
                  <span>{{ resetSummaryText(reset.summary) }}</span>
                </div>
              </div>
            </article>
          </div>
        </article>
      </section>

      <!-- TAB 1: CITAS -->
      <section v-else-if="activeTab === 'appointments'" class="tab-panel">
        <div class="filters-row">
          <div class="filter-group">
            <button
              type="button"
              class="filter-chip"
              :class="{ active: dateFilter === 'today' }"
              @click="dateFilter = 'today'"
            >
              Hoy
            </button>
            <button
              type="button"
              class="filter-chip"
              :class="{ active: dateFilter === 'all' }"
              @click="dateFilter = 'all'"
            >
              Todas las fechas
            </button>
            <label class="custom-date-filter">
              <input
                v-model="customFilterDate"
                type="date"
                @change="dateFilter = 'custom'"
              />
            </label>
          </div>

          <select v-model="statusFilter" class="status-select">
            <option value="all">Todos los estados</option>
            <option value="confirmed">Confirmadas</option>
            <option value="completed">Completadas</option>
            <option value="cancelled">Canceladas</option>
          </select>
        </div>

        <p v-if="filteredAppointments.length === 0" class="empty-state">
          No hay citas que coincidan con este filtro.
        </p>

        <div v-else class="appointments-list">
          <article
            v-for="appt in filteredAppointments"
            :key="appt.id"
            class="appt-row"
          >
            <div class="appt-main">
              <div class="appt-top">
                <strong>{{ appt.customer?.full_name ?? 'Cliente' }}</strong>
                <span class="status-pill" :class="appt.status">
                  {{ statusText(appt.status) }}
                </span>
              </div>
              <div class="appt-meta">
                <span>✂️ {{ appt.service?.name ?? 'Servicio' }} · ${{ appt.final_price }}</span>
                <span>
                  🕒 {{ formatDateTimeShort(appt.start_at) }} –
                  {{ formatTimeFromIso(appt.end_at) }}
                </span>
                <span v-if="appt.customer?.phone">
                  📱 {{ formatPhoneDisplay(appt.customer.phone) }}
                </span>
              </div>
            </div>

            <div class="appt-actions">
              <a
                v-if="appt.customer?.phone"
                :href="buildWhatsAppAppointmentLink(appt, loyaltyPublicUrl)"
                target="_blank"
                rel="noopener noreferrer"
                class="wa-btn"
              >
                📲 WhatsApp
              </a>
              <button
                v-if="appt.status === 'confirmed'"
                type="button"
                class="btn-primary"
                :disabled="actionLoadingId === appt.id"
                @click="handleComplete(appt)"
              >
                {{
                  actionLoadingId === appt.id
                    ? 'Procesando...'
                    : '✓ Completar corte (+1 sello)'
                }}
              </button>
              <button
                v-if="appt.status === 'confirmed'"
                type="button"
                class="btn-danger-outline"
                :disabled="actionLoadingId === appt.id"
                @click="handleCancel(appt)"
              >
                No llegó / Cancelar
              </button>
            </div>
          </article>
        </div>
      </section>

      <!-- TAB 2: WHATSAPP Y PROMOCIONES -->
      <section v-else-if="activeTab === 'promos'" class="tab-panel">
        <!-- Herramienta de envío directo / demo a cualquier número -->
        <div class="demo-wa-box">
          <div class="section-row">
            <div>
              <h3>📲 Enviar WhatsApp a cualquier número (Clientes / Demo)</h3>
              <p class="muted">
                Escribe cualquier número a 10 dígitos (ej. el tuyo
                <code>{{ ADMIN_DEMO_PHONE }}</code> o el de un cliente durante tu
                demostración) y envía confirmación, promoción o estado de sellos.
              </p>
            </div>
          </div>

          <div class="demo-wa-grid">
            <label class="field">
              <span>Número WhatsApp destino (10 dígitos)</span>
              <input
                v-model="demoTargetPhone"
                type="tel"
                placeholder="Ej. 7441089706"
              />
            </label>

            <label class="field">
              <span>Nombre del destinatario</span>
              <input
                v-model="demoTargetName"
                type="text"
                placeholder="Ej. Joseph"
              />
            </label>

            <label class="field">
              <span>Tipo de mensaje</span>
              <select v-model="demoPreset" class="status-select">
                <option value="confirm">Confirmación de cita / bienvenida</option>
                <option value="loyalty">Aviso de Tarjeta de Fidelidad</option>
                <option value="promo">Promoción activa del día</option>
                <option value="custom">Mensaje personalizado libre</option>
              </select>
            </label>
          </div>

          <label v-if="demoPreset === 'custom'" class="field">
            <span>Escribe tu mensaje personalizado</span>
            <input
              v-model="demoCustomMessage"
              type="text"
              placeholder="Hola, te esperamos en The Barber Cats..."
            />
          </label>

          <div class="preview-wa-msg">
            <small>Vista previa del mensaje:</small>
            <p>{{ demoPreviewMessage }}</p>
          </div>

          <div class="toolbar-actions">
            <a
              v-if="demoWhatsAppHref"
              :href="demoWhatsAppHref"
              target="_blank"
              rel="noopener noreferrer"
              class="btn-primary"
            >
              📲 Abrir y Enviar en WhatsApp
            </a>
            <span v-else class="error-inline">
              Ingresa un número válido de 10 dígitos.
            </span>
          </div>
        </div>

        <div v-if="overview.promotionsTableMissing" class="sql-setup-box">
          <h3>Activa la tabla de Promociones en Supabase</h3>
          <p>
            Ejecuta el script <code>supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql</code>
            en Supabase (<strong>SQL Editor → New Query</strong>) para publicar
            alertas de promociones del día.
          </p>
          <div class="toolbar-actions">
            <button type="button" class="btn-primary" @click="copySqlSnippet">
              Copiar SQL
            </button>
            <button type="button" class="btn-secondary" @click="loadOverview()">
              Ya lo ejecuté · Verificar
            </button>
            <span v-if="copiedNotice" class="copied-tag">{{ copiedNotice }}</span>
          </div>
        </div>

        <template v-else>
          <div class="promo-grid">
            <form class="promo-form" @submit.prevent="handlePublishPromo">
              <h3>Publicar promoción o alerta del día</h3>
              <p class="muted">
                Al publicarla, se muestra como banner en la web de clientes y
                habilita botones de difusión por WhatsApp.
              </p>

              <label class="field">
                <span>Título de la promoción</span>
                <input
                  v-model="promoTitle"
                  type="text"
                  placeholder="Ej. Martes 2x1 en Corte Clásico"
                  required
                />
              </label>

              <label class="field">
                <span>Mensaje para tus clientes</span>
                <input
                  v-model="promoMessage"
                  type="text"
                  placeholder="Ej. Solo hoy agenda tu corte y llévate limpieza de contorno."
                  required
                />
              </label>

              <div class="two-fields">
                <label class="field">
                  <span>Válida para la fecha</span>
                  <input v-model="promoDate" type="date" />
                </label>

                <label class="field">
                  <span>Precio especial opcional ($)</span>
                  <input
                    v-model="promoPrice"
                    type="number"
                    min="0"
                    step="10"
                    placeholder="Ej. 120"
                  />
                </label>
              </div>

              <button
                type="submit"
                class="btn-primary"
                :disabled="publishingPromo"
              >
                {{ publishingPromo ? 'Publicando...' : 'Publicar alerta de promoción' }}
              </button>
            </form>

            <div class="promo-contacts">
              <h3>
                Contactos registrados ({{ optedInContacts.length }})
              </h3>
              <p v-if="optedInContacts.length === 0" class="empty-state">
                Aún no hay contactos registrados con autorización de alertas.
              </p>
              <ul v-else class="contacts-list">
                <li v-for="cust in optedInContacts" :key="cust.id">
                  <div>
                    <strong>{{ cust.full_name }}</strong>
                    <span>{{ formatPhoneDisplay(cust.phone) }}</span>
                  </div>
                  <a
                    :href="
                      activePromosList[0]
                        ? buildWhatsAppPromoLink(
                            cust.phone,
                            cust.full_name,
                            activePromosList[0],
                            bookingPublicUrl
                          )
                        : buildWhatsAppLoyaltyLink(cust, bookingPublicUrl)
                    "
                    target="_blank"
                    rel="noopener noreferrer"
                    class="wa-btn"
                  >
                    {{ activePromosList[0] ? '📲 Enviar Promo' : '📲 WhatsApp' }}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div class="promos-history">
            <h3>Promociones publicadas</h3>
            <p v-if="overview.promotions.length === 0" class="empty-state">
              No has creado promociones todavía.
            </p>
            <div v-else class="appointments-list">
              <article
                v-for="p in overview.promotions"
                :key="p.id"
                class="appt-row"
              >
                <div class="appt-main">
                  <div class="appt-top">
                    <strong>{{ p.title }}</strong>
                    <span class="status-pill" :class="p.active ? 'completed' : 'cancelled'">
                      {{ p.active ? 'Activa' : 'Pausada' }}
                    </span>
                  </div>
                  <div class="appt-meta">
                    <span>{{ p.message }}</span>
                    <span v-if="p.promo_price !== null">💲 ${{ p.promo_price }}</span>
                    <span v-if="p.promo_date">📅 {{ formatDateLong(p.promo_date) }}</span>
                  </div>
                </div>
                <div class="appt-actions">
                  <button
                    type="button"
                    class="btn-secondary"
                    @click="copyPromoBroadcast(p)"
                  >
                    Copiar mensaje
                  </button>
                  <button
                    type="button"
                    class="btn-secondary"
                    @click="handleTogglePromo(p)"
                  >
                    {{ p.active ? 'Pausar' : 'Activar' }}
                  </button>
                  <button
                    type="button"
                    class="btn-danger-outline"
                    @click="handleDeletePromo(p)"
                  >
                    Eliminar
                  </button>
                </div>
              </article>
            </div>
          </div>
        </template>
      </section>

      <!-- TAB 3: CLIENTES Y TARJETAS -->
      <section v-else-if="activeTab === 'customers'" class="tab-panel">
        <div class="filters-row">
          <div class="filter-group" role="group" aria-label="Filtro de clientes">
            <button
              type="button"
              class="filter-chip"
              :class="{ active: customerFilter === 'active' }"
              @click="customerFilter = 'active'"
            >
              Activos ({{ activeCustomersList.length }})
            </button>
            <button
              type="button"
              class="filter-chip"
              :class="{ active: customerFilter === 'archived' }"
              @click="customerFilter = 'archived'"
            >
              Archivados ({{ archivedCustomersList.length }})
            </button>
            <button
              type="button"
              class="filter-chip"
              :class="{ active: customerFilter === 'all' }"
              @click="customerFilter = 'all'"
            >
              Todos
            </button>
          </div>
          <input
            v-model="customerSearch"
            type="search"
            class="search-input"
            placeholder="Buscar cliente por nombre o teléfono..."
          />
        </div>
        <p class="muted">
          “Eliminar contacto” archiva al cliente: sale de activos, su QR se
          revoca y ese teléfono ya no agenda en línea, pero su historial e
          ingresos se conservan para reportes. Puedes restaurarlo en
          Archivados. Solo quien no tiene historial puede eliminarse
          definitivamente.
        </p>

        <p v-if="!overview.loyaltyQrReady" class="empty-state">
          No se pudo verificar la tabla de QR al cargar. Aun así puedes
          intentar generar: si Supabase lo rechaza, verás el error aquí y
          deberás ejecutar <code>supabase/SQL_CORRECCION_ACCIONES_ADMIN.sql</code>.
        </p>

        <div v-if="issuedQr" ref="issuedQrBoxRef" class="qr-issued-box">
          <img
            :src="issuedQr.qrDataUrl"
            :alt="`Código QR de la tarjeta privada de ${issuedQr.customerName}`"
            class="qr-issued-img"
          />
          <div class="qr-issued-detail">
            <strong>Tarjeta privada de {{ issuedQr.customerName }}</strong>
            <p>
              Muestra este QR al cliente para que lo escanee, cópiale el
              enlace o envíaselo por WhatsApp. Por seguridad, el enlace no
              se puede volver a mostrar: si se pierde, regenera el QR.
            </p>
            <input
              :value="issuedQr.link"
              readonly
              class="qr-link-input"
              @focus="($event.target as HTMLInputElement).select()"
            />
            <div class="rewards-actions">
              <button type="button" class="reward-btn teal" @click="copyIssuedQrLink">
                Copiar enlace
              </button>
              <a
                :href="issuedQrWhatsAppHref"
                target="_blank"
                rel="noopener noreferrer"
                class="wa-btn"
              >
                📲 Enviar por WhatsApp
              </a>
              <button type="button" class="reward-btn teal" @click="downloadIssuedQr">
                ⬇ Descargar QR
              </button>
              <button type="button" class="reward-btn" @click="issuedQr = null">
                Ocultar
              </button>
            </div>
          </div>
        </div>

        <p v-if="filteredCustomers.length === 0" class="empty-state">
          {{
            customerFilter === 'archived'
              ? 'No hay clientes archivados.'
              : 'Aún no hay clientes registrados.'
          }}
        </p>

        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Teléfono</th>
                <th>Sellos</th>
                <th>Citas</th>
                <th>Recompensas y contacto</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="cust in filteredCustomers" :key="cust.id">
                <td>
                  <strong>{{ cust.full_name }}</strong>
                  <span v-if="cust.archived_at" class="status-pill cancelled">
                    Archivado
                  </span>
                  <div v-if="cust.archived_reason" class="muted">
                    {{ cust.archived_reason }}
                  </div>
                </td>
                <td>{{ formatPhoneDisplay(cust.phone) }}</td>
                <td>
                  <span class="stamps-pill">
                    Tarjeta actual: {{ cust.loyalty?.visits_count ?? 0 }} / 10
                  </span>
                  <div class="muted">
                    ★ Tarjetas completadas: {{ completedCardsOf(cust) }}
                  </div>
                </td>
                <td>{{ cust.appointmentsCount }}</td>
                <td>
                  <div class="rewards-actions">
                    <button
                      v-if="!cust.archived_at"
                      type="button"
                      class="wa-btn"
                      :disabled="actionLoadingId === `${cust.id}-wa-card`"
                      @click="handleSendCardWhatsApp(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-wa-card`
                          ? 'Generando tarjeta…'
                          : '📲 Enviar tarjeta por WhatsApp'
                      }}
                    </button>
                    <button
                      v-if="!cust.archived_at && cust.loyalty?.facial_reward_available"
                      type="button"
                      class="reward-btn teal"
                      :disabled="actionLoadingId === `${cust.id}-facial`"
                      @click="handleRedeem(cust.id, 'facial')"
                    >
                      Canjear Facial Gratis
                    </button>
                    <button
                      v-if="!cust.archived_at && cust.loyalty?.free_cut_reward_available"
                      type="button"
                      class="reward-btn red"
                      :disabled="actionLoadingId === `${cust.id}-cut`"
                      @click="handleRedeem(cust.id, 'cut')"
                    >
                      Canjear Corte Gratis
                    </button>
                    <button
                      v-if="!cust.archived_at"
                      type="button"
                      class="reward-btn teal"
                      :disabled="actionLoadingId === `${cust.id}-qr`"
                      @click="handleIssueQr(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-qr`
                          ? 'Generando…'
                          : cust.loyaltyCardIssuedAt
                            ? 'Regenerar QR'
                            : 'Generar QR'
                      }}
                    </button>
                    <button
                      v-if="!cust.archived_at && cust.loyaltyCardIssuedAt"
                      type="button"
                      class="reward-btn red"
                      :disabled="actionLoadingId === `${cust.id}-qr-revoke`"
                      @click="handleRevokeQr(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-qr-revoke`
                          ? 'Revocando…'
                          : 'Revocar QR'
                      }}
                    </button>
                    <span
                      v-if="
                        !cust.archived_at &&
                        !cust.loyalty?.facial_reward_available &&
                        !cust.loyalty?.free_cut_reward_available
                      "
                      class="muted"
                    >
                      Sin premios pendientes
                    </span>
                    <button
                      v-if="!cust.archived_at"
                      type="button"
                      class="reward-btn red"
                      :disabled="actionLoadingId === `${cust.id}-archive`"
                      @click="handleArchiveCustomer(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-archive`
                          ? 'Eliminando…'
                          : 'Eliminar contacto'
                      }}
                    </button>
                    <button
                      v-if="cust.archived_at"
                      type="button"
                      class="reward-btn teal"
                      :disabled="actionLoadingId === `${cust.id}-restore`"
                      @click="handleRestoreCustomer(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-restore`
                          ? 'Restaurando…'
                          : 'Restaurar'
                      }}
                    </button>
                    <button
                      v-if="cust.appointmentsCount === 0"
                      type="button"
                      class="reward-btn red"
                      :disabled="actionLoadingId === `${cust.id}-delete`"
                      @click="handleDeleteCustomer(cust)"
                    >
                      {{
                        actionLoadingId === `${cust.id}-delete`
                          ? 'Eliminando…'
                          : 'Eliminar definitivamente'
                      }}
                    </button>
                  </div>
                  <p
                    v-if="customerActionMsg[cust.id]"
                    class="customer-action-msg"
                    :class="{ error: !customerActionMsg[cust.id].ok }"
                    role="status"
                  >
                    {{ customerActionMsg[cust.id].text }}
                  </p>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- TAB 4: BITÁCORA Y ALMACENAMIENTO -->
      <section v-else class="tab-panel">
        <div class="storage-info">
          <h3>¿Dónde se guardan todos los datos?</h3>
          <p>
            Toda la información vive en tiempo real en tu base de datos
            <strong>PostgreSQL en Supabase</strong> en las tablas
            <code>services</code>, <code>customers</code>,
            <code>appointments</code>, <code>loyalty_accounts</code>,
            <code>loyalty_events</code> y <code>promotions</code>, protegida con
            <strong>Row Level Security (RLS)</strong>.
          </p>
        </div>

        <p v-if="overview.events.length === 0" class="empty-state">
          Aún no hay movimientos de sellos ni canjes registrados.
        </p>

        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Movimiento</th>
                <th>Detalle</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ev in overview.events" :key="ev.id">
                <td>{{ formatDateTimeShort(ev.created_at) }}</td>
                <td>
                  <strong>{{ ev.customer?.full_name ?? 'Cliente' }}</strong>
                  <div v-if="ev.customer?.phone" class="muted">
                    {{ formatPhoneDisplay(ev.customer.phone) }}
                  </div>
                </td>
                <td>
                  <span class="stamps-pill">{{ ev.event_type }}</span>
                </td>
                <td>{{ ev.notes ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 1.4rem;
}

.panel-center {
  padding: 3rem;
  text-align: center;
  color: var(--cream);
}

.login-wrap {
  display: flex;
  justify-content: center;
  padding: 1.5rem 0;
}

.login-card {
  width: min(460px, 100%);
  background: var(--surface-1);
  border: 1px solid var(--border-strong);
  border-radius: 22px;
  padding: 1.75rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  box-shadow: 0 24px 55px rgba(0, 0, 0, 0.55);
}

.login-head {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.login-logo {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  border: 2px solid var(--cream);
  flex-shrink: 0;
}

.eyebrow {
  display: block;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: var(--cream);
}

.login-head h1,
.admin-toolbar h1 {
  margin: 0.15rem 0 0;
  font-size: 1.5rem;
}

.login-head p {
  margin: 0.25rem 0 0;
  font-size: 0.86rem;
  color: var(--text-muted);
}

.title-live-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.live-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.22rem 0.65rem;
  border-radius: 999px;
  background: rgba(74, 222, 128, 0.14);
  border: 1px solid rgba(74, 222, 128, 0.4);
  color: #c8f9d8;
  font-size: 0.74rem;
  font-weight: 700;
}

.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.86rem;
  color: var(--text-muted);
}

.field input,
.search-input,
.status-select,
.custom-date-filter input {
  padding: 0.72rem 0.88rem;
  border-radius: 11px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  font-size: 0.92rem;
}

.full-width {
  width: 100%;
}

.auth-tip {
  font-size: 0.8rem;
  color: var(--text-muted);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 0.75rem;
  line-height: 1.45;
}

.auth-tip code,
.security-banner code,
.demo-wa-box code {
  color: var(--cream);
}

.security-banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 0.95rem 1.15rem;
  border-radius: 14px;
  border: 1px solid rgba(230, 186, 108, 0.55);
  background: rgba(230, 186, 108, 0.1);
  font-size: 0.86rem;
}

.security-banner div:first-child {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  max-width: 68ch;
}

.security-banner strong {
  color: var(--cream);
}

.security-banner span {
  color: var(--text-muted);
}

.admin-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}

.btn-danger-outline {
  padding: 0.68rem 1.05rem;
  border-radius: 12px;
  border: 1px solid rgba(217, 56, 41, 0.55);
  background: var(--red-soft);
  color: #ffc5bf;
  font-weight: 700;
  cursor: pointer;
}

.report-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
}

.report-note {
  margin: 0;
  color: var(--muted, #c9b896);
  font-size: 0.92rem;
}

.kpi-card strong.kpi-text {
  font-size: 1.25rem;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(175px, 100%), 1fr));
  gap: 0.85rem;
}

.kpi-card {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 1rem 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.kpi-card.highlight {
  border-color: var(--teal);
  background: var(--teal-soft);
}

.kpi-card span {
  font-size: 0.74rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
}

.kpi-card strong {
  font-size: 1.65rem;
  color: var(--cream);
}

.kpi-card small {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.success-box {
  padding: 0.85rem 1rem;
  border-radius: 12px;
  border: 1px solid rgba(74, 222, 128, 0.45);
  background: rgba(74, 222, 128, 0.14);
  color: #c8f9d8;
  font-size: 0.9rem;
}

.error-box {
  padding: 0.85rem 1rem;
  border-radius: 12px;
  border: 1px solid rgba(217, 56, 41, 0.55);
  background: var(--red-soft);
  color: #ffc5bf;
  font-size: 0.9rem;
}

.error-inline {
  color: #ffb4ad;
  font-size: 0.84rem;
  font-weight: 600;
}

.tabs-bar {
  display: flex;
  gap: 0.55rem;
  flex-wrap: wrap;
}

.tab-btn {
  padding: 0.72rem 1.05rem;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface-1);
  color: var(--text-muted);
  font-weight: 700;
  cursor: pointer;
}

.tab-btn.active {
  background: linear-gradient(135deg, var(--cream), var(--gold));
  color: #111216;
  border-color: var(--cream);
}

.tab-panel {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
}

.analytics-grid,
.promo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(290px, 100%), 1fr));
  gap: 1rem;
}

.analytics-card,
.promo-form,
.promo-contacts,
.demo-wa-box {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 1.15rem;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.demo-wa-box {
  border-color: rgba(74, 222, 128, 0.35);
}

.demo-wa-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  gap: 0.75rem;
}

.preview-wa-msg {
  padding: 0.75rem 0.9rem;
  border-radius: 12px;
  background: var(--surface-1);
  border: 1px dashed var(--border-strong);
}

.preview-wa-msg small {
  display: block;
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--cream);
  margin-bottom: 0.25rem;
}

.preview-wa-msg p {
  margin: 0;
  font-size: 0.84rem;
  color: var(--text-muted);
  white-space: pre-line;
}

.analytics-card h3,
.promo-form h3,
.promo-contacts h3,
.promos-history h3,
.demo-wa-box h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--cream);
}

.section-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.bars-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.bar-item {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.bar-top {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.85rem;
}

.bar-top span {
  color: var(--text-muted);
}

.bar-track {
  height: 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--cream), var(--gold));
}

.bar-fill.teal {
  background: linear-gradient(90deg, var(--teal), #64c2dc);
}

.two-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
  gap: 0.75rem;
}

.contacts-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  max-height: 300px;
  overflow-y: auto;
}

.contacts-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem 0.8rem;
  border-radius: 12px;
  background: var(--surface-1);
  border: 1px solid var(--border);
}

.contacts-list li div {
  display: flex;
  flex-direction: column;
}

.contacts-list li span {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.wa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.45rem 0.78rem;
  border-radius: 9px;
  background: rgba(74, 222, 128, 0.16);
  border: 1px solid rgba(74, 222, 128, 0.5);
  color: #c8f9d8;
  font-size: 0.78rem;
  font-weight: 700;
  transition: background-color 0.15s, transform 0.15s;
}

.wa-btn:hover {
  background: rgba(74, 222, 128, 0.28);
  transform: translateY(-1px);
}

.sql-setup-box {
  background: var(--surface-2);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  padding: 1.2rem;
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.sql-setup-box h3,
.sql-setup-box p {
  margin: 0;
}

.copied-tag {
  color: var(--success);
  font-weight: 700;
  font-size: 0.85rem;
}

.filters-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.filter-group {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.filter-chip {
  padding: 0.5rem 0.9rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-muted);
  font-weight: 700;
  cursor: pointer;
}

.filter-chip.active {
  border-color: var(--cream);
  color: var(--cream);
  background: rgba(243, 213, 165, 0.12);
}

.search-input {
  width: min(420px, 100%);
}

.appointments-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.appt-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 1rem;
  border-radius: 14px;
  background: var(--surface-2);
  border: 1px solid var(--border);
}

.appt-main {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.appt-top {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.appt-meta {
  display: flex;
  gap: 0.9rem;
  flex-wrap: wrap;
  font-size: 0.84rem;
  color: var(--text-muted);
}

.status-pill {
  padding: 0.16rem 0.55rem;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
  background: rgba(243, 213, 165, 0.14);
  color: var(--cream);
}

.status-pill.completed {
  background: rgba(74, 222, 128, 0.16);
  color: var(--success);
}

.status-pill.cancelled {
  background: var(--red-soft);
  color: #ffb4ad;
}

.appt-actions {
  display: flex;
  gap: 0.55rem;
  flex-wrap: wrap;
  align-items: center;
}

.table-wrap {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}

.data-table th,
.data-table td {
  text-align: left;
  padding: 0.75rem 0.65rem;
  border-bottom: 1px solid var(--border);
}

.data-table th {
  font-size: 0.74rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--cream);
}

.stamps-pill {
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  background: rgba(243, 213, 165, 0.14);
  color: var(--cream);
  font-weight: 700;
  font-size: 0.78rem;
}

.rewards-actions {
  display: flex;
  gap: 0.45rem;
  flex-wrap: wrap;
  align-items: center;
}

.reward-btn {
  padding: 0.4rem 0.72rem;
  border-radius: 9px;
  border: 1px solid transparent;
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
}

.reward-btn.teal {
  background: var(--teal-soft);
  border-color: var(--teal);
  color: #a9ebfc;
}

.reward-btn.red {
  background: var(--red-soft);
  border-color: var(--red);
  color: #ffc5bf;
}

.muted,
.empty-state {
  color: var(--text-muted);
  font-size: 0.86rem;
  margin: 0;
}

.storage-info {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 1rem;
}

.storage-info h3 {
  margin: 0 0 0.35rem;
  color: var(--cream);
  font-size: 1rem;
}

.storage-info p {
  margin: 0;
  font-size: 0.88rem;
  color: var(--text-muted);
}

.storage-info code {
  color: var(--cream);
}

.qr-issued-box {
  display: flex;
  gap: 1.1rem;
  flex-wrap: wrap;
  align-items: flex-start;
  background: var(--surface-1);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  padding: 1rem;
  margin-bottom: 1rem;
}

.qr-issued-img {
  width: 200px;
  height: 200px;
  border-radius: 12px;
  background: #fff;
}

.qr-issued-detail {
  flex: 1 1 280px;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.qr-issued-detail p {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.88rem;
}

.qr-link-input {
  width: 100%;
  padding: 0.6rem 0.8rem;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  font-size: 0.82rem;
}

@media (max-width: 640px) {
  .admin-page {
    gap: 1rem;
  }

  .panel-center {
    padding: 2rem 1rem;
  }

  .login-wrap {
    padding: 0.5rem 0;
  }

  .login-card {
    padding: 1.15rem;
    border-radius: 18px;
  }

  .login-head {
    gap: 0.75rem;
  }

  .login-logo {
    width: 52px;
    height: 52px;
  }

  .login-head h1,
  .admin-toolbar h1 {
    font-size: 1.3rem;
  }

  .field input,
  .search-input,
  .status-select,
  .custom-date-filter input,
  .qr-link-input {
    width: 100%;
    min-height: 48px;
    font-size: 16px;
  }

  .admin-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .toolbar-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .toolbar-actions > * {
    min-height: 44px;
    justify-content: center;
  }

  .security-banner {
    padding: 0.9rem 1rem;
  }

  .security-banner > *,
  .section-row > * {
    min-height: 44px;
  }

  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.65rem;
  }

  .kpi-card {
    padding: 0.85rem;
  }

  .kpi-card strong {
    font-size: 1.4rem;
  }

  .tabs-bar {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .tab-btn {
    min-height: 48px;
    padding: 0.65rem 0.5rem;
  }

  .tab-panel {
    padding: 1rem;
    border-radius: 16px;
  }

  .analytics-grid,
  .promo-grid,
  .demo-wa-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .analytics-card,
  .promo-form,
  .promo-contacts,
  .demo-wa-box,
  .sql-setup-box {
    padding: 1rem;
  }

  .two-fields {
    grid-template-columns: minmax(0, 1fr);
  }

  .filters-row {
    flex-direction: column;
    align-items: stretch;
  }

  .filter-group {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .filter-chip {
    min-height: 44px;
  }

  .search-input {
    width: 100%;
  }

  .appt-row {
    flex-direction: column;
    align-items: stretch;
    padding: 0.9rem;
  }

  .appt-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .appt-actions > *,
  .rewards-actions > *,
  .contacts-list .wa-btn {
    min-height: 44px;
    justify-content: center;
  }

  .table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    border: 1px solid var(--border);
    border-radius: 12px;
  }

  .data-table {
    min-width: 640px;
  }

  .data-table th,
  .data-table td {
    padding: 0.7rem 0.65rem;
    vertical-align: middle;
  }

  .wa-btn,
  .reward-btn,
  .btn-danger-outline {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
  }

  .contacts-list li {
    flex-wrap: wrap;
  }

  .qr-issued-box {
    padding: 0.9rem;
  }

  .qr-issued-img {
    width: min(200px, 100%);
    height: auto;
    aspect-ratio: 1;
  }

  .qr-issued-detail {
    flex-basis: 100%;
    min-width: 0;
  }
}

@media (max-width: 380px) {
  .kpi-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* Barra superior limpia + menú lateral deslizable */
.admin-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.55rem 0.7rem;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: color-mix(in srgb, var(--surface-1) 92%, transparent);
  backdrop-filter: blur(10px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
}
.menu-toggle,
.drawer-close {
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--cream);
  font-size: 1.25rem;
  cursor: pointer;
}
.menu-toggle:focus-visible,
.drawer-close:focus-visible,
.drawer-item:focus-visible {
  outline: 2px solid var(--cream);
  outline-offset: 2px;
}
.topbar-brand {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
  flex: 1;
}
.topbar-logo,
.drawer-logo {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1.5px solid var(--cream);
  object-fit: cover;
  flex-shrink: 0;
}
.topbar-titles {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.15;
}
.topbar-titles strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.topbar-titles span {
  color: var(--cream);
  font-size: 0.8rem;
  font-weight: 700;
}
.admin-topbar .live-badge { flex-shrink: 0; }
.drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.62);
}
.admin-drawer {
  position: fixed;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 60;
  width: min(320px, 88vw);
  padding: 1rem;
  overflow-y: auto;
  background: var(--surface-1);
  border-right: 1px solid var(--border-strong);
  box-shadow: 24px 0 55px rgba(0, 0, 0, 0.55);
  transform: translateX(-105%);
  transition: transform 0.28s ease;
  visibility: hidden;
}
.admin-drawer.open {
  transform: translateX(0);
  visibility: visible;
}
.drawer-head {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding-bottom: 0.9rem;
  border-bottom: 1px solid var(--border);
}
.drawer-head > div { flex: 1; display: flex; flex-direction: column; line-height: 1.2; }
.drawer-head span { color: var(--text-muted); font-size: 0.8rem; }
.drawer-nav { display: flex; flex-direction: column; gap: 0.3rem; padding-top: 0.9rem; }
.drawer-item {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  min-height: 48px;
  padding: 0.65rem 0.8rem;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  color: var(--text-strong);
  font: inherit;
  font-weight: 650;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.drawer-item:hover { background: var(--surface-2); }
.drawer-item.active {
  background: rgba(230, 186, 108, 0.14);
  border-color: rgba(230, 186, 108, 0.55);
  color: var(--cream);
}
.drawer-item.danger { color: #ffc5bf; }
.drawer-item:disabled { opacity: 0.55; cursor: wait; }
.drawer-count {
  margin-left: auto;
  min-width: 1.7rem;
  text-align: center;
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  font-size: 0.78rem;
}
.drawer-separator { height: 1px; background: var(--border); margin-top: 0.9rem; }
.dashboard-head { display: flex; flex-direction: column; gap: 0.15rem; }
.dashboard-head h2 { margin: 0; font-size: 1.35rem; }
.period-segmented {
  display: flex;
  gap: 0.35rem;
  overflow-x: auto;
  padding: 0.35rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-1);
  scrollbar-width: none;
}
.period-segmented::-webkit-scrollbar { display: none; }
.period-segmented .filter-chip {
  flex: 1 0 auto;
  min-height: 44px;
  border-radius: 999px;
  white-space: nowrap;
}
@media (max-width: 480px) {
  .live-text { display: none; }
  .admin-topbar .live-badge { padding: 0.35rem; }
  /* Clientes como tarjetas: acciones agrupadas sin tabla saturada */
  .table-wrap { overflow: visible; }
  .data-table { min-width: 0; table-layout: fixed; }
  .data-table tr, .data-table td { box-sizing: border-box; max-width: 100%; }
  .data-table thead { display: none; }
  .data-table, .data-table tbody, .data-table tr, .data-table td { display: block; width: 100%; }
  .data-table tr {
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 0.7rem;
    margin-bottom: 0.7rem;
    background: var(--surface-1);
  }
  .data-table td { border: 0 !important; padding: 0.3rem 0.2rem !important; }
  .rewards-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 0.45rem; }
  .rewards-actions > * { min-height: 44px; justify-content: center; text-align: center; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-drawer { transition: none; }
}


/* Avisos siempre visibles + confirmación dentro de la app */
.admin-toasts {
  position: fixed;
  left: 50%;
  bottom: calc(1rem + env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 90;
  width: min(560px, calc(100vw - 1.5rem));
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.admin-toast {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(6px);
}
.admin-toast button {
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  font-size: 1rem;
  cursor: pointer;
}
.confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0, 0, 0, 0.68);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}
.confirm-card {
  width: min(460px, 100%);
  background: var(--surface-1);
  border: 1px solid var(--border-strong);
  border-radius: 18px;
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  box-shadow: 0 24px 55px rgba(0, 0, 0, 0.6);
}
.confirm-card h3 { margin: 0; color: var(--cream); }
.confirm-card p { margin: 0; color: var(--text-muted); line-height: 1.5; }
.confirm-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.6rem;
}
.confirm-actions > * { min-height: 48px; }
.btn-danger-solid {
  padding: 0.72rem 1.05rem;
  border-radius: 12px;
  border: 1px solid rgba(217, 56, 41, 0.7);
  background: #b3261e;
  color: #fff;
  font-weight: 800;
  cursor: pointer;
}
.customer-action-msg {
  margin: 0.55rem 0 0;
  font-size: 0.84rem;
  font-weight: 700;
  color: #c8f9d8;
}
.customer-action-msg.error { color: #ffb4ad; }
.wa-btn { border: 0; cursor: pointer; font: inherit; }
.wa-btn:disabled, .reward-btn:disabled { opacity: 0.65; cursor: wait; }
@media (prefers-reduced-motion: reduce) {
  .admin-toasts { transition: none; }
}
</style>
