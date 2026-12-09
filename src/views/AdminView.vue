<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import TurnstileCaptcha from '../components/TurnstileCaptcha.vue'
import {
  addNotificationRecipient,
  buildWhatsAppAppointmentLink,
  buildWhatsAppLoyaltyLink,
  buildWhatsAppPromoLink,
  buildWhatsAppUrl,
  cancelAppointment,
  completeAppointmentAndAddStamp,
  createPromotion,
  DAILY_TOTAL_SLOTS,
  deletePromotion,
  deleteNotificationRecipient,
  fetchAdminOverview,
  fetchNotificationRecipients,
  formatDateLong,
  formatDateTimeShort,
  formatPhoneDisplay,
  formatTimeFromIso,
  getMexicoHour,
  isValidPhone,
  redeemReward,
  updateNotificationRecipient,
  subscribeToAllBusinessChanges,
  togglePromotionActive,
  toMexicoDateStr,
  type AdminOverviewData,
  type Appointment,
  type PromotionItem,
  type NotificationRecipient,
} from '../services/barberService'

const session = ref<Session | null>(null)
const authLoading = ref(true)
const email = ref('')
const password = ref('')
const authError = ref('')
const adminCaptchaToken = ref('')
const signingIn = ref(false)

const activeTab = ref<'dashboard' | 'appointments' | 'promos' | 'recipients' | 'customers' | 'events'>('dashboard')
const loadingData = ref(false)
const lastSyncLabel = ref('')
const actionLoadingId = ref<string | null>(null)
const feedbackMsg = ref('')
const errorMsg = ref('')

const dateFilter = ref<'today' | 'all' | 'custom'>('today')
const customFilterDate = ref(toMexicoDateStr(new Date()))
const statusFilter = ref<'all' | 'confirmed' | 'completed' | 'cancelled'>('all')
const customerSearch = ref('')

// Formulario de promociones del día
const promoTitle = ref('')
const promoMessage = ref('')
const promoDate = ref(toMexicoDateStr(new Date()))
const promoPrice = ref<string>('')
const publishingPromo = ref(false)

// Herramienta de envío directo / demo a cualquier número de WhatsApp
const demoTargetPhone = ref('')
const demoTargetName = ref('Cliente Demo')
const demoPreset = ref<'promo' | 'confirm' | 'loyalty' | 'custom'>('confirm')
const demoCustomMessage = ref('')

// Administración de números que recibirán avisos operativos de nuevas citas.
const notificationRecipients = ref<NotificationRecipient[]>([])
const recipientLabel = ref('')
const recipientPhone = ref('')
const recipientConsentConfirmed = ref(false)
const recipientSaving = ref(false)
const recipientActionId = ref<string | null>(null)
const recipientError = ref('')
const recipientNotice = ref('')

const overview = ref<AdminOverviewData>({
  appointments: [],
  customers: [],
  events: [],
  services: [],
  promotions: [],
  promotionsTableMissing: false,
  securityRpcReady: false,
})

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
    .filter((a) => a.status === 'confirmed')
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
)

const filteredCustomers = computed(() => {
  const q = customerSearch.value.trim().toLowerCase()
  if (!q) return overview.value.customers
  return overview.value.customers.filter(
    (c) =>
      c.full_name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q)
  )
})

const optedInContacts = computed(() =>
  overview.value.customers.filter((c) => c.marketing_opt_in)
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

const businessStats = computed(() => {
  const today = todayStr.value
  const [yStr, mStr, dStr] = today.split('-')
  const baseUtc = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 12, 0, 0)
  const weekAgoStr = toMexicoDateStr(new Date(baseUtc - 7 * 86400_000))
  const monthPrefix = `${yStr}-${mStr}`

  const appts = overview.value.appointments
  const todayAppts = appts.filter((a) => toMexicoDateStr(a.start_at) === today)
  const todayActive = todayAppts.filter((a) => a.status !== 'cancelled')
  const todayCompleted = todayAppts.filter((a) => a.status === 'completed')
  const todayConfirmed = todayAppts.filter((a) => a.status === 'confirmed')

  const todayRevenue = todayCompleted.reduce(
    (sum, a) => sum + Number(a.final_price || 0),
    0
  )
  const todayPendingRevenue = todayConfirmed.reduce(
    (sum, a) => sum + Number(a.final_price || 0),
    0
  )
  const todayOccupancyPct = Math.min(
    100,
    Math.round((todayActive.length / DAILY_TOTAL_SLOTS) * 100)
  )

  const completedAll = appts.filter((a) => a.status === 'completed')
  const cancelledAll = appts.filter((a) => a.status === 'cancelled')

  const weekRevenue = appts
    .filter((a) => {
      const d = toMexicoDateStr(a.start_at)
      return a.status !== 'cancelled' && d >= weekAgoStr && d <= today
    })
    .reduce((sum, a) => sum + Number(a.final_price || 0), 0)

  const monthRevenue = appts
    .filter((a) => a.status !== 'cancelled' && toMexicoDateStr(a.start_at).startsWith(monthPrefix))
    .reduce((sum, a) => sum + Number(a.final_price || 0), 0)

  const totalRevenue = completedAll.reduce(
    (sum, a) => sum + Number(a.final_price || 0),
    0
  )
  const avgTicket =
    completedAll.length > 0 ? Math.round(totalRevenue / completedAll.length) : 0

  const resolvedCount = completedAll.length + cancelledAll.length
  const attendanceRate =
    resolvedCount > 0
      ? Math.round((completedAll.length / resolvedCount) * 100)
      : 100

  // Desglose por servicio
  const srvMap = new Map<string, { name: string; count: number; revenue: number }>()
  for (const a of appts) {
    if (a.status === 'cancelled') continue
    const name = a.service?.name ?? 'Servicio'
    const row = srvMap.get(name) ?? { name, count: 0, revenue: 0 }
    row.count += 1
    if (a.status === 'completed') row.revenue += Number(a.final_price || 0)
    srvMap.set(name, row)
  }
  const serviceBreakdown = Array.from(srvMap.values()).sort(
    (a, b) => b.count - a.count
  )
  const maxSrvCount = serviceBreakdown[0]?.count ?? 1

  // Horarios pico en hora local México (Mañana / Tarde / Noche)
  const periods = { Mañana: 0, Tarde: 0, Noche: 0 }
  for (const a of appts) {
    if (a.status === 'cancelled') continue
    const h = getMexicoHour(a.start_at)
    if (h < 12) periods.Mañana += 1
    else if (h < 18) periods.Tarde += 1
    else periods.Noche += 1
  }
  const totalNonCancelled = periods.Mañana + periods.Tarde + periods.Noche

  const returningCustomers = overview.value.customers.filter(
    (c) => c.appointmentsCount > 1
  ).length

  const activeRewards = overview.value.customers.reduce((acc, c) => {
    let n = acc
    if (c.loyalty?.facial_reward_available) n++
    if (c.loyalty?.free_cut_reward_available) n++
    return n
  }, 0)

  return {
    todayCount: todayActive.length,
    todayCompletedCount: todayCompleted.length,
    todayConfirmedCount: todayConfirmed.length,
    todayOccupancyPct,
    todayRevenue,
    todayPendingRevenue,
    weekRevenue,
    monthRevenue,
    totalRevenue,
    avgTicket,
    attendanceRate,
    pendingConfirmed: appts.filter((a) => a.status === 'confirmed').length,
    completedCount: completedAll.length,
    cancelledCount: cancelledAll.length,
    totalCustomers: overview.value.customers.length,
    returningCustomers,
    activeRewards,
    serviceBreakdown,
    maxSrvCount,
    periods,
    totalNonCancelled,
  }
})

function isAuthorizedSession(s: Session | null): boolean {
  // La sesión identifica al usuario; el permiso administrativo se valida en Supabase,
  // no mediante una variable VITE que termina expuesta en el navegador.
  return Boolean(s?.user?.id)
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

async function loadOverview(silent = false) {
  if (!isAuthorizedSession(session.value)) return
  if (!silent) loadingData.value = true
  errorMsg.value = ''
  try {
    overview.value = await fetchAdminOverview()
    await loadNotificationRecipients()
    updateSyncClock()
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'Error al cargar los datos.'
  } finally {
    if (!silent) loadingData.value = false
  }
}

async function loadNotificationRecipients() {
  try {
    notificationRecipients.value = await fetchNotificationRecipients()
    recipientError.value = ''
  } catch (err) {
    notificationRecipients.value = []
    recipientError.value = err instanceof Error ? err.message : 'No se pudieron cargar los números.'
  }
}

async function handleAddRecipient() {
  recipientError.value = ''
  recipientNotice.value = ''
  recipientSaving.value = true
  try {
    await addNotificationRecipient(recipientLabel.value, recipientPhone.value, recipientConsentConfirmed.value)
    recipientLabel.value = ''
    recipientPhone.value = ''
    recipientConsentConfirmed.value = false
    recipientNotice.value = 'Número agregado. Recibirá avisos cuando esté activo y desbloqueado.'
    await loadNotificationRecipients()
  } catch (err) {
    recipientError.value = err instanceof Error ? err.message : 'No se pudo agregar el número.'
  } finally {
    recipientSaving.value = false
  }
}

async function handleConfirmRecipientConsent(recipient: NotificationRecipient) {
  recipientActionId.value = recipient.id
  recipientError.value = ''
  recipientNotice.value = ''
  try {
    await updateNotificationRecipient(recipient.id, { consent_confirmed_at: new Date().toISOString() })
    recipientNotice.value = 'Consentimiento operativo registrado para este destinatario.'
    await loadNotificationRecipients()
  } catch (err) {
    recipientError.value = err instanceof Error ? err.message : 'No se pudo registrar el consentimiento.'
  } finally {
    recipientActionId.value = null
  }
}

async function handleToggleRecipientBlocked(recipient: NotificationRecipient) {
  recipientActionId.value = recipient.id
  recipientError.value = ''
  recipientNotice.value = ''
  try {
    await updateNotificationRecipient(recipient.id, { is_blocked: !recipient.is_blocked })
    recipientNotice.value = recipient.is_blocked ? 'Número desbloqueado.' : 'Número bloqueado; no recibirá nuevos avisos.'
    await loadNotificationRecipients()
  } catch (err) {
    recipientError.value = err instanceof Error ? err.message : 'No se pudo cambiar el bloqueo.'
  } finally {
    recipientActionId.value = null
  }
}

async function handleToggleRecipientActive(recipient: NotificationRecipient) {
  recipientActionId.value = recipient.id
  recipientError.value = ''
  recipientNotice.value = ''
  try {
    await updateNotificationRecipient(recipient.id, { is_active: !recipient.is_active })
    recipientNotice.value = recipient.is_active ? 'Número desactivado.' : 'Número activado.'
    await loadNotificationRecipients()
  } catch (err) {
    recipientError.value = err instanceof Error ? err.message : 'No se pudo cambiar el estado.'
  } finally {
    recipientActionId.value = null
  }
}

async function handleRemoveRecipient(recipient: NotificationRecipient) {
  if (!window.confirm(`¿Eliminar ${recipient.label} (${formatPhoneDisplay(recipient.phone)}) de los destinatarios? Se conservará una baja lógica para la bitácora.`)) return
  recipientActionId.value = recipient.id
  recipientError.value = ''
  recipientNotice.value = ''
  try {
    await deleteNotificationRecipient(recipient.id)
    recipientNotice.value = 'Número eliminado de los destinatarios activos.'
    await loadNotificationRecipients()
  } catch (err) {
    recipientError.value = err instanceof Error ? err.message : 'No se pudo eliminar el número.'
  } finally {
    recipientActionId.value = null
  }
}

async function confirmDatabaseAdminRole(): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_business_admin')
  return !error && data === true
}

async function handleSignIn() {
  authError.value = ''
  if (!adminCaptchaToken.value) {
    authError.value = 'Completa la verificación de seguridad antes de iniciar sesión.'
    return
  }
  signingIn.value = true
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value,
      options: { captchaToken: adminCaptchaToken.value },
    })
    if (error) {
      authError.value = error.message
      adminCaptchaToken.value = ''
      return
    }
    if (!data.session || !(await confirmDatabaseAdminRole())) {
      await supabase.auth.signOut()
      session.value = null
      authError.value =
        'Acceso denegado: esta cuenta no tiene un rol administrativo activo en la base de datos.'
      return
    }
    session.value = data.session
    adminCaptchaToken.value = ''
    await loadOverview()
  } catch (err) {
    authError.value =
      err instanceof Error ? err.message : 'No se pudo iniciar sesión.'
  } finally {
    signingIn.value = false
    // Evitar reutilizar un token CAPTCHA después de un intento de login.
    adminCaptchaToken.value = ''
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
      feedbackMsg.value = `Corte completado para ${appt.customer?.full_name ?? 'cliente'}: llegó a 10 visitas, desbloqueó CORTE GRATIS y su tarjeta inició nuevo ciclo.`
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
  if (isAuthorizedSession(data.session) && await confirmDatabaseAdminRole()) {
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
  pollingTimer = setInterval(() => {
    if (isAuthorizedSession(session.value) && document.visibilityState === 'visible') {
      void loadOverview(true)
    }
  }, 30_000)
})

onUnmounted(() => {
  unsubscribeRealtime?.()
  window.removeEventListener('focus', handleWindowFocus)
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

        <TurnstileCaptcha v-model="adminCaptchaToken" action="barber_admin_login" />
        <div v-if="authError" class="error-box">{{ authError }}</div>

        <button type="submit" class="btn-primary full-width" :disabled="signingIn">
          {{ signingIn ? 'Ingresando...' : 'Entrar al dashboard' }}
        </button>

        <div class="auth-tip">
          <strong>Acceso protegido:</strong> sólo las cuentas habilitadas en
          el registro administrativo de Supabase pueden consultar y modificar el negocio.
        </div>
      </form>
    </div>

    <!-- DASHBOARD EJECUTIVO COMPLETO -->
    <template v-else>
      <header class="admin-toolbar">
        <div>
          <span class="eyebrow">THE BARBER CATS · PANEL DE CONTROL</span>
          <div class="title-live-row">
            <h1>Dashboard del Negocio</h1>
            <span class="live-badge">
              <span class="live-dot" />
              En vivo {{ lastSyncLabel ? `· ${lastSyncLabel}` : '' }}
            </span>
          </div>
        </div>
        <div class="toolbar-actions">
          <button
            type="button"
            class="btn-secondary"
            :disabled="loadingData"
            @click="loadOverview()"
          >
            {{ loadingData ? 'Actualizando...' : '↻ Actualizar datos' }}
          </button>
          <button type="button" class="btn-danger-outline" @click="handleSignOut">
            Cerrar sesión
          </button>
        </div>
      </header>

      <!-- Alerta de seguridad SQL si faltan RPCs o tabla promotions -->
      <div
        v-if="overview.promotionsTableMissing || !overview.securityRpcReady"
        class="security-banner"
      >
        <div>
          <strong>⚠️ Activa el blindaje de producción en Supabase (1 paso):</strong>
          <span>
            Ejecuta primero <code>supabase/SQL_PRODUCCION_Y_SEGURIDAD.sql</code> y después
            <code>supabase/SQL_HARDENING_AND_RECIPIENTS.sql</code> en Supabase SQL Editor.
            El segundo instala el acceso OTP, los permisos administrativos y la gestión de destinatarios.
          </span>
        </div>
        <div class="toolbar-actions">
          <button type="button" class="btn-primary" @click="loadOverview()">
            Verificar ahora
          </button>
        </div>
      </div>

      <!-- 6 KPIs claros, accionables y sincronizados en tiempo real -->
      <div class="kpi-grid">
        <div class="kpi-card highlight">
          <span>Ingresos de citas hoy</span>
          <strong>${{ businessStats.todayRevenue + businessStats.todayPendingRevenue }}</strong>
          <small>
            Cobrados: ${{ businessStats.todayRevenue }} · Pendientes:
            {{ businessStats.todayConfirmedCount }} (${{ businessStats.todayPendingRevenue }})
          </small>
        </div>

        <div class="kpi-card">
          <span>Ingresos agendados últimos 7 días</span>
          <strong>${{ businessStats.weekRevenue }}</strong>
          <small>Agendado en el mes: ${{ businessStats.monthRevenue }}</small>
        </div>

        <div class="kpi-card">
          <span>Citas de hoy</span>
          <strong>{{ businessStats.todayCount }}</strong>
          <small>
            {{ businessStats.todayCompletedCount }} completadas ·
            {{ businessStats.todayConfirmedCount }} pendientes
          </small>
        </div>

        <div class="kpi-card">
          <span>Ocupación de hoy</span>
          <strong>{{ businessStats.todayOccupancyPct }}%</strong>
          <small>
            {{ businessStats.todayCount }} de {{ DAILY_TOTAL_SLOTS }} turnos
            agendados hoy
          </small>
        </div>

        <div class="kpi-card">
          <span>Ticket promedio</span>
          <strong>${{ businessStats.avgTicket }}</strong>
          <small>
            Asistencia: {{ businessStats.attendanceRate }}% ({{
              businessStats.completedCount
            }}
            citas)
          </small>
        </div>

        <div class="kpi-card">
          <span>Clientes y lealtad</span>
          <strong>{{ businessStats.totalCustomers }}</strong>
          <small>
            Recurrentes: {{ businessStats.returningCustomers }} · Premios por
            canjear: {{ businessStats.activeRewards }}
          </small>
        </div>
      </div>

      <div v-if="feedbackMsg" class="success-box">{{ feedbackMsg }}</div>
      <div v-if="errorMsg" class="error-box">{{ errorMsg }}</div>

      <!-- Pestañas del Dashboard -->
      <div class="tabs-bar">
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'dashboard' }"
          @click="activeTab = 'dashboard'"
        >
          📊 Resumen del Negocio
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'appointments' }"
          @click="activeTab = 'appointments'"
        >
          📅 Agenda y Citas ({{ filteredAppointments.length }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'promos' }"
          @click="activeTab = 'promos'"
        >
          📲 WhatsApp y Promos ({{ activePromosList.length }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'recipients' }"
          @click="activeTab = 'recipients'; loadNotificationRecipients()"
        >
          📱 Destinatarios WhatsApp ({{ notificationRecipients.length }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'customers' }"
          @click="activeTab = 'customers'"
        >
          👥 Clientes y Tarjetas ({{ overview.customers.length }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'events' }"
          @click="activeTab = 'events'"
        >
          🗄️ Bitácora ({{ overview.events.length }})
        </button>
      </div>

      <!-- TAB 0: RESUMEN EJECUTIVO DEL NEGOCIO -->
      <section v-if="activeTab === 'dashboard'" class="tab-panel">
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

        <!-- Analítica de servicios y horarios -->
        <div class="analytics-grid">
          <article class="analytics-card">
            <h3>Servicios más solicitados</h3>
            <p v-if="businessStats.serviceBreakdown.length === 0" class="empty-state">
              Aún no hay citas registradas. Los datos aparecerán conforme los
              clientes reserven.
            </p>
            <div v-else class="bars-list">
              <div
                v-for="item in businessStats.serviceBreakdown"
                :key="item.name"
                class="bar-item"
              >
                <div class="bar-top">
                  <strong>{{ item.name }}</strong>
                  <span>{{ item.count }} citas · ${{ item.revenue }} cobrado</span>
                </div>
                <div class="bar-track">
                  <div
                    class="bar-fill"
                    :style="{
                      width: `${Math.round((item.count / businessStats.maxSrvCount) * 100)}%`,
                    }"
                  />
                </div>
              </div>
            </div>
          </article>

          <article class="analytics-card">
            <h3>Distribución de horarios</h3>
            <p v-if="businessStats.totalNonCancelled === 0" class="empty-state">
              Sin movimientos todavía. Aquí verás si tus clientes prefieren
              Mañana, Tarde o Noche.
            </p>
            <div v-else class="bars-list">
              <div
                v-for="(count, period) in businessStats.periods"
                :key="period"
                class="bar-item"
              >
                <div class="bar-top">
                  <strong>{{ period }}</strong>
                  <span>{{ count }} citas</span>
                </div>
                <div class="bar-track">
                  <div
                    class="bar-fill teal"
                    :style="{
                      width: `${
                        businessStats.totalNonCancelled > 0
                          ? Math.round((count / businessStats.totalNonCancelled) * 100)
                          : 0
                      }%`,
                    }"
                  />
                </div>
              </div>
            </div>
          </article>
        </div>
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
                Escribe el número que recibirá el mensaje de prueba. Para avisos
                automáticos de nuevas citas, administra los destinatarios en la pestaña correspondiente.
              </p>
            </div>
          </div>

          <div class="demo-wa-grid">
            <label class="field">
              <span>Número WhatsApp destino (10 dígitos)</span>
              <input
                v-model="demoTargetPhone"
                type="tel"
                placeholder="Ej. 5512345678"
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
            <button type="button" class="btn-secondary" @click="loadOverview()">
              Ya ejecuté el script · Verificar
            </button>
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

      <section v-else-if="activeTab === 'recipients'" class="tab-panel">
        <div class="section-row">
          <div>
            <h2>Números que reciben avisos de nuevas citas</h2>
            <p class="muted">Agrega teléfonos de Karen, barberos o encargados. Sólo se enviarán avisos a números con consentimiento registrado, activos y desbloqueados.</p>
          </div>
          <button type="button" class="btn-secondary" @click="loadNotificationRecipients">↻ Actualizar</button>
        </div>

        <form class="recipient-form" @submit.prevent="handleAddRecipient">
          <label class="field">
            <span>Nombre para identificar el número</span>
            <input v-model="recipientLabel" type="text" maxlength="60" placeholder="Ej. Karen · Administración" required />
          </label>
          <label class="field">
            <span>Número de WhatsApp</span>
            <input v-model="recipientPhone" type="tel" inputmode="tel" placeholder="Ej. 2311234567 o +522311234567" required />
          </label>
          <label class="checkbox-field">
            <input v-model="recipientConsentConfirmed" type="checkbox" />
            <span>Confirmo que esta persona aceptó recibir avisos operativos de citas por WhatsApp.</span>
          </label>
          <button type="submit" class="btn-primary" :disabled="recipientSaving || !recipientConsentConfirmed">
            {{ recipientSaving ? 'Guardando...' : '+ Agregar número' }}
          </button>
        </form>

        <div v-if="recipientNotice" class="success-box">{{ recipientNotice }}</div>
        <div v-if="recipientError" class="error-box">
          {{ recipientError }}
          <span v-if="recipientError.toLowerCase().includes('notification_recipients')"> Ejecuta <code>supabase/SQL_HARDENING_AND_RECIPIENTS.sql</code> en Supabase y vuelve a cargar.</span>
        </div>

        <div v-if="notificationRecipients.length === 0 && !recipientError" class="empty-state">
          Todavía no hay números registrados. Agrega el primer destinatario para recibir avisos de citas.
        </div>

        <div v-else class="recipient-list">
          <article v-for="recipient in notificationRecipients" :key="recipient.id" class="recipient-row">
            <div class="recipient-main">
              <strong>{{ recipient.label }}</strong>
              <span>{{ formatPhoneDisplay(recipient.phone) }}</span>
              <span v-if="!recipient.consent_confirmed_at" class="status-chip blocked">Sin consentimiento</span>
              <span v-else class="status-chip active">Consentimiento registrado</span>
              <div class="recipient-statuses">
                <span class="status-chip" :class="recipient.is_blocked ? 'blocked' : recipient.is_active ? 'active' : 'inactive'">
                  {{ recipient.is_blocked ? 'Bloqueado' : recipient.is_active ? 'Activo' : 'Desactivado' }}
                </span>
                <span v-if="recipient.is_active && !recipient.is_blocked && recipient.consent_confirmed_at" class="muted">Recibe avisos</span>
                <span v-else class="muted">No recibirá avisos</span>
              </div>
            </div>
            <div class="recipient-actions">
              <button
                v-if="!recipient.consent_confirmed_at"
                type="button"
                class="btn-secondary"
                :disabled="recipientActionId === recipient.id"
                @click="handleConfirmRecipientConsent(recipient)"
              >
                Confirmar consentimiento
              </button>
              <button type="button" class="btn-secondary" :disabled="recipientActionId === recipient.id" @click="handleToggleRecipientBlocked(recipient)">
                {{ recipient.is_blocked ? 'Desbloquear' : 'Bloquear' }}
              </button>
              <button type="button" class="btn-secondary" :disabled="recipientActionId === recipient.id" @click="handleToggleRecipientActive(recipient)">
                {{ recipient.is_active ? 'Desactivar' : 'Activar' }}
              </button>
              <button type="button" class="btn-danger-outline" :disabled="recipientActionId === recipient.id" @click="handleRemoveRecipient(recipient)">
                Eliminar
              </button>
            </div>
          </article>
        </div>
        <p class="privacy-note">Eliminar realiza una baja lógica: el número deja de recibir mensajes, pero se conserva su registro histórico. Si se vuelve a agregar, se creará un registro nuevo.</p>
      </section>

      <!-- TAB 3: CLIENTES Y TARJETAS -->
      <section v-else-if="activeTab === 'customers'" class="tab-panel">
        <div class="filters-row">
          <input
            v-model="customerSearch"
            type="search"
            class="search-input"
            placeholder="Buscar cliente por nombre o teléfono..."
          />
        </div>

        <p v-if="filteredCustomers.length === 0" class="empty-state">
          Aún no hay clientes registrados.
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
                </td>
                <td>{{ formatPhoneDisplay(cust.phone) }}</td>
                <td>
                  <span class="stamps-pill">
                    {{ cust.loyalty?.visits_count ?? 0 }} / 10
                  </span>
                </td>
                <td>{{ cust.appointmentsCount }}</td>
                <td>
                  <div class="rewards-actions">
                    <a
                      :href="buildWhatsAppLoyaltyLink(cust, bookingPublicUrl)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="wa-btn"
                    >
                      📲 WhatsApp
                    </a>
                    <button
                      v-if="cust.loyalty?.facial_reward_available"
                      type="button"
                      class="reward-btn teal"
                      :disabled="actionLoadingId === `${cust.id}-facial`"
                      @click="handleRedeem(cust.id, 'facial')"
                    >
                      Canjear Facial Gratis
                    </button>
                    <button
                      v-if="cust.loyalty?.free_cut_reward_available"
                      type="button"
                      class="reward-btn red"
                      :disabled="actionLoadingId === `${cust.id}-cut`"
                      @click="handleRedeem(cust.id, 'cut')"
                    >
                      Canjear Corte Gratis
                    </button>
                    <span
                      v-if="
                        !cust.loyalty?.facial_reward_available &&
                        !cust.loyalty?.free_cut_reward_available
                      "
                      class="muted"
                    >
                      Sin premios pendientes
                    </span>
                  </div>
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

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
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
  grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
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

.recipient-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 0.8rem;
  align-items: end;
  padding: 1rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
}

.recipient-list {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.recipient-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  padding: 1rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
}

.recipient-main {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.recipient-main > span {
  color: var(--text-muted);
  font-size: 0.88rem;
}

.recipient-statuses,
.recipient-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.status-chip {
  display: inline-flex;
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 800;
}

.status-chip.active { background: rgba(74, 222, 128, 0.15); color: #9ff0bd; }
.status-chip.blocked { background: rgba(217, 56, 41, 0.16); color: #ffc5bf; }
.status-chip.inactive { background: rgba(170, 170, 170, 0.15); color: var(--text-muted); }

@media (max-width: 640px) {
  .recipient-actions { width: 100%; }
  .recipient-actions button { flex: 1 1 auto; }
}

.demo-wa-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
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
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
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
</style>