<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import LoyaltyCard from '../components/LoyaltyCard.vue'
import {
  cancelCustomerAppointment,
  fetchCustomerLoyaltyByPhone,
  formatDateTimeShort,
  isValidPhone,
  SHOP_ADDRESS,
  type CustomerLoyaltyBundle,
} from '../services/barberService'

const route = useRoute()

const phoneQuery = ref('')
const loading = ref(false)
const cancellingId = ref<string | null>(null)
const errorMsg = ref('')
const actionNotice = ref('')
const hasSearched = ref(false)
const bundle = ref<CustomerLoyaltyBundle>({
  customer: null,
  loyalty: null,
  events: [],
  upcomingAppointments: [],
})

async function searchCard() {
  errorMsg.value = ''
  actionNotice.value = ''
  if (!isValidPhone(phoneQuery.value)) {
    errorMsg.value =
      'Ingresa tu número de teléfono a 10 dígitos para consultar tus sellos.'
    return
  }

  loading.value = true
  try {
    bundle.value = await fetchCustomerLoyaltyByPhone(phoneQuery.value)
    hasSearched.value = true
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo consultar tu tarjeta.'
  } finally {
    loading.value = false
  }
}

async function handleSelfCancel(appointmentId: string) {
  if (!window.confirm('¿Seguro que deseas cancelar esta cita? El horario volverá a quedar libre para otros clientes.')) {
    return
  }
  errorMsg.value = ''
  actionNotice.value = ''
  cancellingId.value = appointmentId
  try {
    await cancelCustomerAppointment(appointmentId, phoneQuery.value)
    actionNotice.value =
      'Tu cita fue cancelada y ese horario quedó libre nuevamente.'
    bundle.value = await fetchCustomerLoyaltyByPhone(phoneQuery.value)
  } catch (err) {
    errorMsg.value =
      err instanceof Error ? err.message : 'No se pudo cancelar tu cita.'
  } finally {
    cancellingId.value = null
  }
}

function eventLabel(type: string): string {
  if (type === 'visit_added') return '+1 Sello acreditado'
  if (type === 'facial_redeemed') return 'Facial gratis canjeado'
  if (type === 'cut_redeemed') return 'Corte gratis canjeado'
  return type
}

onMounted(() => {
  const queryTel = typeof route.query.tel === 'string' ? route.query.tel : ''
  if (queryTel) {
    phoneQuery.value = queryTel
    void searchCard()
  }
})
</script>

<template>
  <section class="loyalty-page">
    <header class="page-header">
      <span class="eyebrow">PROGRAMA DE LEALTAD · THE BARBER CATS</span>
      <h1>Tu Tarjeta de Fidelidad Digital</h1>
      <p>
        Consulta tus sellos y citas activas con tu número de teléfono. Al llegar
        a la <strong>5.ª visita</strong> recibes un <strong>facial gratis</strong> y
        en la <strong>10.ª visita</strong> tu <strong>corte es gratis</strong>.
      </p>
    </header>

    <form class="lookup-bar" @submit.prevent="searchCard">
      <input
        v-model="phoneQuery"
        type="tel"
        placeholder="Ingresa tu teléfono de 10 dígitos (ej. 5512345678)"
      />
      <button type="submit" class="btn-primary" :disabled="loading">
        {{ loading ? 'Buscando...' : 'Consultar mis sellos' }}
      </button>
    </form>

    <div v-if="errorMsg" class="error-box">{{ errorMsg }}</div>
    <div v-if="actionNotice" class="success-box">{{ actionNotice }}</div>

    <!-- Cliente reconocido -->
    <template v-if="hasSearched && bundle.customer">
      <div class="welcome-banner">
        <strong>
          ¡Gracias por regresar, {{ bundle.customer.full_name }}! 🐱💈
        </strong>
        <span>
          Nos da mucho gusto tenerte de vuelta en The Barber Cats. Aquí puedes
          ver tus sellos, gestionar tus citas y revisar tus recompensas.
        </span>
      </div>

      <LoyaltyCard
        :customer-name="bundle.customer.full_name"
        :customer-phone="bundle.customer.phone"
        :visits-count="bundle.loyalty?.visits_count ?? 0"
        :facial-available="bundle.loyalty?.facial_reward_available ?? false"
        :free-cut-available="bundle.loyalty?.free_cut_reward_available ?? false"
      />

      <div class="details-grid">
        <article class="detail-panel">
          <h3>Tus próximas citas</h3>
          <p v-if="bundle.upcomingAppointments.length === 0" class="empty-note">
            No tienes citas próximas registradas.
          </p>
          <ul v-else class="detail-list">
            <li v-for="appt in bundle.upcomingAppointments" :key="appt.id">
              <div>
                <strong>{{ appt.service?.name ?? 'Servicio' }}</strong>
                <span>{{ formatDateTimeShort(appt.start_at) }}</span>
              </div>
              <div class="appt-right">
                <span class="badge" :class="appt.status">
                  {{ appt.status === 'confirmed' ? 'Confirmada' : appt.status }}
                </span>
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
          <router-link to="/reservar" class="btn-secondary">
            Agendar nueva cita
          </router-link>
        </article>

        <article class="detail-panel">
          <h3>Historial de sellos y canjes</h3>
          <p v-if="bundle.events.length === 0" class="empty-note">
            Aún no tienes movimientos registrados. Tu primer sello se suma al
            completar tu primera visita.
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
    </template>

    <!-- Teléfono aún no registrado -->
    <template v-else-if="hasSearched && !bundle.customer">
      <div class="not-found-box">
        <h3>Aún no encontramos una tarjeta con ese número</h3>
        <p>
          Si es tu primera vez en <strong>The Barber Cats</strong>, agenda tu
          primera cita con ese número y tu tarjeta se activará automáticamente.
        </p>
        <router-link to="/reservar" class="btn-primary">
          Agendar mi primera cita
        </router-link>
      </div>
    </template>

    <!-- Estado inicial limpio sin datos inventados -->
    <template v-else>
      <LoyaltyCard :visits-count="0" :is-empty-state="true" />
    </template>

    <!-- Ubicación del local -->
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
