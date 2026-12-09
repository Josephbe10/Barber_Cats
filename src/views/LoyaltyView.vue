<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import LoyaltyCard from '../components/LoyaltyCard.vue'
import TurnstileCaptcha from '../components/TurnstileCaptcha.vue'
import { supabase } from '../lib/supabase'
import {
  cancelCustomerAppointment,
  fetchCustomerLoyaltyForCurrentUser,
  formatDateTimeShort,
  normalizePhone,
  updateMyMarketingConsent,
  SHOP_ADDRESS,
  type CustomerLoyaltyBundle,
} from '../services/barberService'

const route = useRoute()
const phoneQuery = ref(typeof route.query.tel === 'string' ? route.query.tel : '')
const otpCode = ref('')
const otpCaptchaToken = ref('')
const otpSent = ref(false)
const loading = ref(false)
const cancellingId = ref<string | null>(null)
const errorMsg = ref('')
const actionNotice = ref('')
const marketingOptIn = ref(false)
const savingMarketing = ref(false)
const hasSearched = ref(false)
const authenticated = ref(false)
const bundle = ref<CustomerLoyaltyBundle>({
  customer: null,
  loyalty: null,
  events: [],
  upcomingAppointments: [],
})

const normalizedE164Phone = computed(() => {
  const digits = normalizePhone(phoneQuery.value)
  if (digits.length === 10) return `+52${digits}`
  if (digits.length === 12 && digits.startsWith('52')) return `+${digits}`
  if (digits.length === 13 && digits.startsWith('521')) return `+52${digits.slice(3)}`
  return ''
})

async function sendVerificationCode() {
  errorMsg.value = ''
  actionNotice.value = ''
  if (!normalizedE164Phone.value) {
    errorMsg.value = 'Ingresa un número mexicano válido de 10 dígitos.'
    return
  }

  if (!otpCaptchaToken.value) {
    errorMsg.value = 'Completa la verificación de seguridad antes de solicitar el código.'
    return
  }
  loading.value = true
  try {
    const { error } = await supabase.auth.signInWithOtp({
      phone: normalizedE164Phone.value,
      options: { captchaToken: otpCaptchaToken.value },
    })
    if (error) throw error
    otpSent.value = true
    otpCaptchaToken.value = ''
    actionNotice.value = 'Enviamos un código de verificación por SMS. Escríbelo para consultar tu tarjeta.'
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : 'No se pudo enviar el código.'
  } finally {
    loading.value = false
    // El desafío de OTP también consume un token Turnstile de un solo uso.
    otpCaptchaToken.value = ''
  }
}

async function verifyCode() {
  errorMsg.value = ''
  actionNotice.value = ''
  if (!normalizedE164Phone.value || !/^\d{6}$/.test(otpCode.value.trim())) {
    errorMsg.value = 'Ingresa el código de seis dígitos que recibiste.'
    return
  }

  loading.value = true
  try {
    const { error } = await supabase.auth.verifyOtp({
      phone: normalizedE164Phone.value,
      token: otpCode.value.trim(),
      type: 'sms',
    })
    if (error) throw error
    authenticated.value = true
    await loadCard()
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : 'El código no es válido o expiró.'
  } finally {
    loading.value = false
  }
}

async function loadCard() {
  bundle.value = await fetchCustomerLoyaltyForCurrentUser()
  marketingOptIn.value = bundle.value.customer?.marketing_opt_in ?? false
  hasSearched.value = true
}

async function saveMarketingPreference() {
  errorMsg.value = ''
  actionNotice.value = ''
  savingMarketing.value = true
  try {
    await updateMyMarketingConsent(marketingOptIn.value)
    actionNotice.value = marketingOptIn.value
      ? 'Tu consentimiento para recibir promociones quedó registrado.'
      : 'Tu preferencia se actualizó: ya no recibirás promociones comerciales.'
    await loadCard()
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : 'No se pudo guardar tu preferencia.'
    marketingOptIn.value = bundle.value.customer?.marketing_opt_in ?? false
  } finally {
    savingMarketing.value = false
  }
}

async function handleSelfCancel(appointmentId: string) {
  if (!window.confirm('¿Seguro que deseas cancelar esta cita? El horario volverá a quedar libre para otros clientes.')) return
  errorMsg.value = ''
  actionNotice.value = ''
  cancellingId.value = appointmentId
  try {
    await cancelCustomerAppointment(appointmentId)
    actionNotice.value = 'Tu cita fue cancelada y ese horario quedó libre nuevamente.'
    await loadCard()
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : 'No se pudo cancelar tu cita.'
  } finally {
    cancellingId.value = null
  }
}

async function signOutCustomer() {
  await supabase.auth.signOut()
  authenticated.value = false
  otpSent.value = false
  otpCode.value = ''
  hasSearched.value = false
  marketingOptIn.value = false
  bundle.value = { customer: null, loyalty: null, events: [], upcomingAppointments: [] }
}

function eventLabel(type: string): string {
  if (type === 'visit_added') return '+1 Sello acreditado'
  if (type === 'facial_redeemed') return 'Facial gratis canjeado'
  if (type === 'cut_redeemed') return 'Corte gratis canjeado'
  return type
}

onMounted(async () => {
  const { data } = await supabase.auth.getSession()
  if (data.session?.user?.phone && data.session.user.phone_confirmed_at) {
    authenticated.value = true
    phoneQuery.value = data.session.user.phone
    try {
      await loadCard()
    } catch (error) {
      errorMsg.value = error instanceof Error ? error.message : 'No se pudo cargar tu tarjeta.'
    }
  }
})
</script>

<template>
  <section class="loyalty-page">
    <header class="page-header">
      <span class="eyebrow">PROGRAMA DE LEALTAD · THE BARBER CATS</span>
      <h1>Tu Tarjeta de Fidelidad Digital</h1>
      <p>
        Consulta tus sellos y citas de forma segura. Verificamos que eres titular
        del teléfono mediante un código de un solo uso. En la <strong>5.ª visita</strong>
        recibes un <strong>facial gratis</strong> y en la <strong>10.ª visita</strong>
        tu <strong>corte es gratis</strong>.
      </p>
    </header>

    <form v-if="!authenticated && !otpSent" class="lookup-bar" @submit.prevent="sendVerificationCode">
      <input
        v-model="phoneQuery"
        type="tel"
        autocomplete="tel"
        inputmode="tel"
        maxlength="18"
        placeholder="Tu teléfono (10 dígitos)"
        required
      />
      <TurnstileCaptcha v-model="otpCaptchaToken" action="barber_otp" />
      <button type="submit" class="btn-primary" :disabled="loading || !otpCaptchaToken">
        {{ loading ? 'Enviando...' : 'Enviar código de verificación' }}
      </button>
    </form>

    <form v-else-if="!authenticated && otpSent" class="lookup-bar" @submit.prevent="verifyCode">
      <input
        v-model="otpCode"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder="Código de 6 dígitos"
        required
      />
      <button type="submit" class="btn-primary" :disabled="loading">
        {{ loading ? 'Verificando...' : 'Verificar y consultar' }}
      </button>
      <button type="button" class="btn-secondary" :disabled="loading" @click="otpSent = false">
        Cambiar teléfono
      </button>
    </form>

    <div v-if="errorMsg" class="error-box">{{ errorMsg }}</div>
    <div v-if="actionNotice" class="success-box">{{ actionNotice }}</div>

    <template v-if="authenticated && hasSearched && bundle.customer">
      <div class="welcome-banner">
        <strong>¡Gracias por regresar, {{ bundle.customer.full_name }}! 🐱💈</strong>
        <span>Consulta tus sellos, citas y recompensas de manera privada.</span>
      </div>
      <LoyaltyCard
        :customer-name="bundle.customer.full_name"
        :customer-phone="bundle.customer.phone"
        :visits-count="bundle.loyalty?.visits_count ?? 0"
        :facial-available="bundle.loyalty?.facial_reward_available ?? false"
        :free-cut-available="bundle.loyalty?.free_cut_reward_available ?? false"
      />
      <section class="detail-panel marketing-preferences">
        <div>
          <h3>Preferencias de comunicación</h3>
          <p class="empty-note">Este consentimiento para promociones es independiente del recordatorio operativo opcional que puedes aceptar al reservar. Puedes cambiar tu preferencia comercial cuando quieras.</p>
        </div>
        <label class="consent-toggle">
          <input v-model="marketingOptIn" type="checkbox" :disabled="savingMarketing" />
          <span>Acepto recibir promociones y novedades de Barber Cats por WhatsApp.</span>
        </label>
        <button type="button" class="btn-secondary" :disabled="savingMarketing || marketingOptIn === bundle.customer.marketing_opt_in" @click="saveMarketingPreference">
          {{ savingMarketing ? 'Guardando...' : 'Guardar preferencia' }}
        </button>
      </section>
      <div class="details-grid">
        <article class="detail-panel">
          <h3>Tus próximas citas</h3>
          <p v-if="bundle.upcomingAppointments.length === 0" class="empty-note">No tienes citas próximas registradas.</p>
          <ul v-else class="detail-list">
            <li v-for="appt in bundle.upcomingAppointments" :key="appt.id">
              <div>
                <strong>{{ appt.service?.name ?? 'Servicio' }}</strong>
                <span>{{ formatDateTimeShort(appt.start_at) }}</span>
              </div>
              <div class="appt-right">
                <span class="badge" :class="appt.status">{{ appt.status === 'confirmed' ? 'Confirmada' : appt.status }}</span>
                <button
                  v-if="appt.status === 'confirmed'"
                  type="button"
                  class="cancel-link"
                  :disabled="cancellingId === appt.id"
                  @click="handleSelfCancel(appt.id)"
                >
                  {{ cancellingId === appt.id ? 'Cancelando...' : 'Cancelar cita' }}
                </button>
              </div>
            </li>
          </ul>
          <router-link to="/reservar" class="btn-secondary">Agendar nueva cita</router-link>
        </article>
        <article class="detail-panel">
          <h3>Historial de sellos y canjes</h3>
          <p v-if="bundle.events.length === 0" class="empty-note">
            Aún no tienes movimientos registrados. Tu primer sello se suma al completar tu primera visita.
          </p>
          <ul v-else class="detail-list">
            <li v-for="ev in bundle.events" :key="ev.id">
              <div>
                <strong>{{ eventLabel(ev.event_type) }}</strong>
                <span v-if="ev.notes">{{ ev.notes }}</span>
              </div>
              <small>{{ formatDateTimeShort(ev.created_at) }}</small>
            </li>
          </ul>
        </article>
      </div>
      <button type="button" class="btn-secondary" @click="signOutCustomer">Cerrar sesión</button>
    </template>

    <template v-else-if="authenticated && hasSearched && !bundle.customer">
      <div class="not-found-box">
        <h3>Aún no encontramos una tarjeta con ese número</h3>
        <p>Si es tu primera visita a <strong>The Barber Cats</strong>, agenda tu primera cita con ese teléfono. Tu tarjeta se activará automáticamente.</p>
        <router-link to="/reservar" class="btn-primary">Agendar mi primera cita</router-link>
      </div>
    </template>
    <template v-else-if="!authenticated">
      <LoyaltyCard :visits-count="0" :is-empty-state="true" />
      <p class="privacy-note">Tu número no basta para consultar datos: necesitas verificarlo con el código SMS. Esto protege tus citas y recompensas.</p>
    </template>

    <section class="location-mini">
      <span>📍 <strong>{{ SHOP_ADDRESS.label }}:</strong> {{ SHOP_ADDRESS.addressLine }}</span>
    </section>
  </section>
</template>

<style scoped>
.loyalty-page {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.page-header {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.eyebrow {
  font-size: 0.74rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: var(--cream);
}

.page-header h1 {
  margin: 0;
  font-size: clamp(1.65rem, 3vw, 2.2rem);
}

.page-header p {
  margin: 0;
  color: var(--text-muted);
  max-width: 64ch;
}

.page-header strong {
  color: var(--cream);
}

.lookup-bar {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 0.85rem;
}

.lookup-bar input {
  flex: 1 1 260px;
  padding: 0.78rem 1rem;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  font-size: 0.96rem;
}

.lookup-bar input:focus {
  outline: none;
  border-color: var(--cream);
}

.welcome-banner {
  padding: 1rem 1.2rem;
  border-radius: 16px;
  border: 1px solid rgba(74, 222, 128, 0.4);
  background: rgba(74, 222, 128, 0.1);
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.welcome-banner strong {
  color: #c8f9d8;
  font-size: 1.02rem;
}

.welcome-banner span {
  color: var(--text-strong);
  font-size: 0.88rem;
}

.error-box {
  padding: 0.8rem 1rem;
  border-radius: 12px;
  border: 1px solid rgba(217, 56, 41, 0.55);
  background: var(--red-soft);
  color: #ffc5bf;
  font-size: 0.88rem;
}

.success-box {
  padding: 0.8rem 1rem;
  border-radius: 12px;
  border: 1px solid rgba(74, 222, 128, 0.45);
  background: rgba(74, 222, 128, 0.14);
  color: #c8f9d8;
  font-size: 0.88rem;
}

.marketing-preferences {
  gap: 0.8rem;
}

.consent-toggle {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  color: var(--text-strong);
  font-size: 0.9rem;
}

.consent-toggle input {
  margin-top: 0.2rem;
  accent-color: var(--cream);
}

.details-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
  gap: 1.25rem;
}

.detail-panel,
.not-found-box {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 1.35rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.detail-panel h3,
.not-found-box h3 {
  margin: 0;
  color: var(--cream);
  font-size: 1.05rem;
}

.not-found-box p,
.empty-note {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.detail-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.detail-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 0.9rem;
  border-radius: 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
}

.detail-list li div {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.detail-list li span,
.detail-list li small {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.appt-right {
  align-items: flex-end;
  gap: 0.35rem !important;
}

.badge {
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  background: rgba(243, 213, 165, 0.14);
  color: var(--cream);
}

.badge.completed {
  background: rgba(74, 222, 128, 0.15);
  color: var(--success);
}

.cancel-link {
  background: none;
  border: none;
  color: #ff9c92;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
  padding: 0;
  text-decoration: underline;
}

.cancel-link:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.location-mini {
  padding: 0.9rem 1.15rem;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--surface-1);
  font-size: 0.86rem;
  color: var(--text-muted);
}

.location-mini strong {
  color: var(--cream);
}
</style>