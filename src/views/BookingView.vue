<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BookingChatbot from '../components/BookingChatbot.vue'
import {
  clearRememberedCustomer,
  loadRememberedCustomer,
  maskedPhone,
  rememberedFirstName,
  saveRememberedCustomer,
  type RememberedCustomer,
} from '../lib/rememberedCustomer'
import {
  createBooking,
  formatTimeFromIso,
  fetchActivePromotions,
  fetchAppointmentsByDate,
  fetchServices,
  formatDateLong,
  generateDaySlots,
  getAvailableDates,
  isDateThursday,
  isThursdayService,
  isValidPhone,
  normalizePhone,
  SHOP_ADDRESS,
  subscribeToAppointmentsChanges,
  type BookingResult,
  type DateOption,
  type PromotionItem,
  type ServiceItem,
  type TimeSlot,
} from '../services/barberService'

const route = useRoute()
const router = useRouter()

const activeMode = ref<'visual' | 'chatbot'>('visual')
const services = ref<ServiceItem[]>([])
const selectedServiceId = ref<string>('')
const dateOptions = ref<DateOption[]>(getAvailableDates(21))
const selectedDate = ref<string>(dateOptions.value[0]?.dateStr ?? '')
const customDate = ref<string>('')
const dateRuleWarning = ref<string>('')

const dayAppointments = ref<
  Array<Pick<BookingResult['appointment'], 'start_at' | 'end_at' | 'status'>>
>([])
const loadingSlots = ref(false)
const slotsError = ref('')
const selectedTimeValue = ref<string>('')

const fullName = ref('')
const phone = ref('')
const rememberedCustomer = ref<RememberedCustomer | null>(null)
const editingRemembered = ref(false)
const marketingOptIn = ref(false)

const activePromos = ref<PromotionItem[]>([])
const appliedPromoId = ref<string>('')

const submitting = ref(false)
const submitError = ref('')
const confirmedBooking = ref<BookingResult | null>(null)

let unsubscribeRealtime: (() => void) | null = null

const selectedService = computed(
  () =>
    services.value.find((s) => s.id === selectedServiceId.value) ??
    services.value[0] ??
    null
)

const isPromoThursdaySelected = computed(() =>
  isThursdayService(selectedService.value)
)

const selectedDateIsThursday = computed(() =>
  isDateThursday(selectedDate.value)
)

const visibleDateOptions = computed(() => {
  if (isPromoThursdaySelected.value) {
    return dateOptions.value.filter((d) => d.isThursday)
  }
  return dateOptions.value.slice(0, 14)
})

const timeSlots = computed<TimeSlot[]>(() =>
  generateDaySlots(
    selectedDate.value,
    dayAppointments.value,
    selectedService.value?.duration_minutes ?? 30
  )
)

const groupedSlots = computed(() => {
  const groups: Array<{ label: TimeSlot['period']; items: TimeSlot[] }> = [
    { label: 'Mañana', items: [] },
    { label: 'Tarde', items: [] },
    { label: 'Noche', items: [] },
  ]
  for (const slot of timeSlots.value) {
    const group = groups.find((g) => g.label === slot.period)
    if (group) group.items.push(slot)
  }
  return groups
})

const availableCount = computed(
  () => timeSlots.value.filter((s) => s.available).length
)

const selectedSlotObj = computed(
  () => timeSlots.value.find((s) => s.value === selectedTimeValue.value) ?? null
)

const appliedPromo = computed(() => {
  if (!appliedPromoId.value) return null
  const promo = activePromos.value.find((p) => p.id === appliedPromoId.value) ?? null
  if (!promo) return null
  if (promo.promo_date && promo.promo_date !== selectedDate.value) return null
  return promo
})

const effectivePrice = computed(() => {
  if (
    appliedPromo.value &&
    typeof appliedPromo.value.promo_price === 'number' &&
    appliedPromo.value.promo_price >= 0
  ) {
    return appliedPromo.value.promo_price
  }
  return selectedService.value?.price ?? 0
})

const rememberedMatchesForm = computed(
  () =>
    rememberedCustomer.value !== null &&
    fullName.value.trim() === rememberedCustomer.value.fullName &&
    normalizePhone(phone.value) === rememberedCustomer.value.phone
)

const showRememberedSummary = computed(
  () => rememberedCustomer.value !== null && !editingRemembered.value
)
const showIdentityFields = computed(
  () => rememberedCustomer.value === null || editingRemembered.value
)

const canSubmit = computed(() => {
  const thursdayOk =
    !isPromoThursdaySelected.value || selectedDateIsThursday.value
  return (
    Boolean(selectedService.value) &&
    Boolean(selectedDate.value) &&
    thursdayOk &&
    Boolean(selectedSlotObj.value?.available) &&
    fullName.value.trim().length >= 2 &&
    isValidPhone(phone.value) &&
    !submitting.value
  )
})

async function loadDayAvailability(dateStr: string) {
  if (!dateStr) return
  loadingSlots.value = true
  slotsError.value = ''
  try {
    dayAppointments.value = await fetchAppointmentsByDate(dateStr)
    if (
      selectedTimeValue.value &&
      !timeSlots.value.find(
        (s) => s.value === selectedTimeValue.value && s.available
      )
    ) {
      selectedTimeValue.value = ''
    }
  } catch (err) {
    slotsError.value =
      err instanceof Error ? err.message : 'Error al consultar disponibilidad.'
    dayAppointments.value = []
  } finally {
    loadingSlots.value = false
  }
}

function selectService(srv: ServiceItem) {
  selectedServiceId.value = srv.id
  dateRuleWarning.value = ''
  if (isThursdayService(srv) && !isDateThursday(selectedDate.value)) {
    const nextThursday = dateOptions.value.find((d) => d.isThursday)
    if (nextThursday) {
      selectedDate.value = nextThursday.dateStr
      selectedTimeValue.value = ''
      dateRuleWarning.value =
        'La Promo Jueves Estudiantes es exclusiva de los jueves. Cambiamos la fecha al próximo jueves disponible.'
    }
  }
}

function selectDate(dateStr: string) {
  dateRuleWarning.value = ''
  if (isPromoThursdaySelected.value && !isDateThursday(dateStr)) {
    dateRuleWarning.value =
      'La Promo Jueves Estudiantes solo aplica en jueves. Elige un jueves o selecciona Corte de caballero.'
    return
  }
  selectedDate.value = dateStr
  customDate.value = ''
  selectedTimeValue.value = ''
  confirmedBooking.value = null
}

function applyCustomDate() {
  if (!customDate.value) return
  if (isPromoThursdaySelected.value && !isDateThursday(customDate.value)) {
    dateRuleWarning.value =
      'Esa fecha no es jueves. Para agendar la Promo Jueves Estudiantes debes elegir un jueves.'
    customDate.value = ''
    return
  }
  dateRuleWarning.value = ''
  selectedDate.value = customDate.value
  selectedTimeValue.value = ''
  confirmedBooking.value = null
}

function applyRememberedCustomer() {
  const profile = loadRememberedCustomer()
  rememberedCustomer.value = profile
  editingRemembered.value = false
  if (!profile) return
  fullName.value = profile.fullName
  phone.value = profile.phone
}

function forgetRememberedCustomer() {
  clearRememberedCustomer()
  rememberedCustomer.value = null
  editingRemembered.value = false
  fullName.value = ''
  phone.value = ''
}

async function handleSubmitBooking() {
  if (!selectedService.value || !selectedSlotObj.value) return
  submitError.value = ''
  submitting.value = true
  try {
    const result = await createBooking({
      fullName: fullName.value,
      phone: phone.value,
      service: selectedService.value,
      dateStr: selectedDate.value,
      timeValue: selectedSlotObj.value.value,
      marketingOptIn: marketingOptIn.value,
      promoId: appliedPromo.value?.id ?? null,
      promoPriceOverride:
        appliedPromo.value && typeof appliedPromo.value.promo_price === 'number'
          ? appliedPromo.value.promo_price
          : null,
    })
    confirmedBooking.value = result
    editingRemembered.value = false
    rememberedCustomer.value = saveRememberedCustomer({
      fullName: result.customer.full_name,
      phone: result.customer.phone,
    })
    selectedTimeValue.value = ''
    await loadDayAvailability(selectedDate.value)
  } catch (err) {
    submitError.value =
      err instanceof Error ? err.message : 'No se pudo completar la cita.'
    await loadDayAvailability(selectedDate.value)
  } finally {
    submitting.value = false
  }
}

function handleBotBooked(result: BookingResult) {
  rememberedCustomer.value = loadRememberedCustomer()
  editingRemembered.value = false
  fullName.value = result.customer.full_name
  phone.value = result.customer.phone
  void loadDayAvailability(selectedDate.value)
}

function handleBotProfileForgotten() {
  rememberedCustomer.value = null
  editingRemembered.value = false
  fullName.value = ''
  phone.value = ''
}

function resetForNewBooking() {
  confirmedBooking.value = null
  submitError.value = ''
  selectedTimeValue.value = ''
}

function goToLoyalty() {
  void router.push({ path: '/tarjeta' })
}

watch(selectedDate, (newDate) => {
  void loadDayAvailability(newDate)
})

function applyPromoFromQuery() {
  const queryPromo = typeof route.query.promo === 'string' ? route.query.promo : ''
  if (!queryPromo) return
  const found = activePromos.value.find((p) => p.id === queryPromo)
  if (!found) return
  appliedPromoId.value = found.id
  if (found.promo_date) {
    if (isPromoThursdaySelected.value && !isDateThursday(found.promo_date)) {
      const regularCut = services.value.find((s) => !isThursdayService(s))
      if (regularCut) selectedServiceId.value = regularCut.id
    }
    selectedDate.value = found.promo_date
    selectedTimeValue.value = ''
  }
}

watch(
  () => route.query.promo,
  () => {
    applyPromoFromQuery()
  }
)

onMounted(async () => {
  applyRememberedCustomer()
  const [loadedServices, promoRes] = await Promise.all([
    fetchServices(),
    fetchActivePromotions(),
  ])
  services.value = loadedServices
  activePromos.value = promoRes.promotions
  if (services.value[0]) {
    selectedServiceId.value = services.value[0].id
  }
  applyPromoFromQuery()
  await loadDayAvailability(selectedDate.value)

  unsubscribeRealtime = subscribeToAppointmentsChanges(() => {
    void loadDayAvailability(selectedDate.value)
  })
})

onUnmounted(() => {
  unsubscribeRealtime?.()
})
</script>

<template>
  <section class="booking-page">
    <!-- Hero con identidad oficial The Barber Cats -->
    <header
      class="hero-banner"
      :class="{ 'hero-returning': rememberedCustomer && !confirmedBooking }"
    >
      <div class="hero-left">
        <img
          src="/barber-cats-logo.png"
          alt="Logo The Barber Cats"
          class="hero-logo"
        />
        <div class="hero-copy">
          <span class="hero-kicker">THE BARBER CATS · BARBERÍA CLÁSICA</span>
          <h1 v-if="rememberedCustomer && rememberedMatchesForm && !confirmedBooking">
            Hola de nuevo, {{ rememberedFirstName(rememberedCustomer) }} 👋
          </h1>
          <h1 v-else>Reserva tu corte al instante</h1>
          <p v-if="rememberedCustomer && !confirmedBooking">
            Elige servicio, fecha y hora. Tus datos ya están listos.
          </p>
          <p v-else>
            Horarios disponibles en tiempo real de
            <strong>10:00 AM a 9:00 PM</strong>. Agenda desde la vista visual o
            con nuestro <strong>Chatbot Asistente</strong>.
          </p>
          <p
            v-if="rememberedCustomer && activeMode === 'visual' && !confirmedBooking"
            class="identity-line"
            aria-live="polite"
          >
            <span>Datos listos · Teléfono {{ maskedPhone(rememberedCustomer.phone) }}</span>
            <button type="button" class="identity-change" @click="editingRemembered = true">
              Cambiar
            </button>
          </p>
        </div>
      </div>

      <div class="hero-badges">
        <div class="info-chip">
          <span>Horario diario</span>
          <strong>10:00 AM – 9:00 PM</strong>
        </div>
        <div class="info-chip highlight">
          <span>Club de fidelidad</span>
          <strong>5.ª Facial · 10.ª Corte Gratis</strong>
        </div>
      </div>
    </header>


    <!-- Selector dinámico de modalidad -->
    <div class="mode-switcher" role="tablist" aria-label="Modo de reservación">
      <button
        type="button"
        role="tab"
        :aria-selected="activeMode === 'visual'"
        class="mode-btn"
        :class="{ active: activeMode === 'visual' }"
        @click="activeMode = 'visual'"
      >
        📅 Agenda Interactiva (Día, Fecha y Hora)
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeMode === 'chatbot'"
        class="mode-btn"
        :class="{ active: activeMode === 'chatbot' }"
        @click="activeMode = 'chatbot'"
      >
        💬 Agendar con Chatbot Asistente
      </button>
    </div>

    <!-- MODO 1: CHATBOT INTEGRADO -->
    <div v-if="activeMode === 'chatbot'" class="chatbot-layout">
      <BookingChatbot
        :services="services"
        :embedded="true"
        @booked="handleBotBooked"
        @profile-forgotten="handleBotProfileForgotten"
      />
      <aside class="chatbot-tips">
        <h3>¿Cómo funciona el Chatbot?</h3>
        <ul>
          <li>
            <strong>1. Escribe o toca botones:</strong> Puedes escribir directo
            <em>"Quiero corte mañana a las 4 pm"</em> o elegir con un toque.
          </li>
          <li>
            <strong>2. Regla de jueves:</strong> Si eliges la Promo Jueves
            Estudiantes, el bot solo habilita los días jueves.
          </li>
          <li>
            <strong>3. Reconocimiento en este teléfono:</strong> Si ya agendaste
            desde este navegador, te saludamos por tu nombre sin pedirte otra vez
            tus datos.
          </li>
        </ul>
      </aside>
    </div>

    <!-- MODO 2: AGENDA VISUAL INTERACTIVA -->
    <div v-else class="visual-layout">
      <div v-if="confirmedBooking" class="confirmation-box">
        <div class="barber-pole-bar" />
        <div class="confirmation-body">
          <span class="success-pill">✓ RESERVACIÓN CONFIRMADA Y BLOQUEADA</span>
          <h2>
            {{
              confirmedBooking.isReturningCustomer
                ? `¡Gracias por regresar, ${confirmedBooking.customer.full_name}!`
                : `¡Te esperamos, ${confirmedBooking.customer.full_name}!`
            }}
          </h2>
          <p class="confirm-sub">
            Tu lugar ya quedó apartado exclusivamente para ti en
            <strong>The Barber Cats</strong>. Nadie más puede tomar ese horario a
            menos que tú o administración lo cancele.
          </p>

          <dl class="confirm-details">
            <div>
              <dt>Servicio</dt>
              <dd>{{ selectedService?.name }} (${{ confirmedBooking.appointment.final_price }})</dd>
            </div>
            <div>
              <dt>Fecha</dt>
              <dd class="capitalize">{{ formatDateLong(selectedDate) }}</dd>
            </div>
            <div>
              <dt>Hora</dt>
              <dd>{{ formatTimeFromIso(confirmedBooking.appointment.start_at) }}</dd>
            </div>
            <div>
              <dt>Teléfono</dt>
              <dd>{{ maskedPhone(confirmedBooking.customer.phone) }}</dd>
            </div>
          </dl>

          <div class="confirm-actions">
            <p class="automatic-notice">
              Tu reservación quedó guardada. El aviso al administrador se envía automáticamente cuando la integración de WhatsApp está activa.
            </p>
            <button type="button" class="btn-secondary" @click="goToLoyalty">
              Ver mi Tarjeta de Fidelidad
            </button>
            <button type="button" class="btn-secondary" @click="resetForNewBooking">
              Agendar otra cita
            </button>
          </div>
        </div>
      </div>

      <template v-else>
        <div class="booking-columns">
          <div class="left-flow">
            <!-- Paso 1: Servicio -->
            <section class="card-block">
              <div class="block-title">
                <span class="step-num">1</span>
                <div>
                  <h2>Elige tu servicio</h2>
                  <p>La Promo Jueves Estudiantes aplica únicamente los días jueves</p>
                </div>
              </div>

              <div class="services-grid">
                <button
                  v-for="srv in services"
                  :key="srv.id"
                  type="button"
                  class="service-card"
                  :class="{ active: selectedService?.id === srv.id }"
                  @click="selectService(srv)"
                >
                  <div class="srv-info">
                    <div class="srv-title-row">
                      <strong>{{ srv.name }}</strong>
                      <span v-if="isThursdayService(srv)" class="promo-tag">
                        Solo Jueves
                      </span>
                    </div>
                    <span>Duración: {{ srv.duration_minutes }} min</span>
                  </div>
                  <div class="srv-price">${{ srv.price }}</div>
                </button>
              </div>
            </section>

            <!-- Paso 2: Día y Fecha -->
            <section class="card-block">
              <div class="block-title">
                <span class="step-num">2</span>
                <div>
                  <h2>Elige día y fecha</h2>
                  <p class="capitalize">
                    {{
                      isPromoThursdaySelected
                        ? `Mostrando solo jueves · ${formatDateLong(selectedDate)}`
                        : formatDateLong(selectedDate)
                    }}
                  </p>
                </div>
              </div>

              <div v-if="dateRuleWarning" class="rule-warning">
                {{ dateRuleWarning }}
              </div>

              <div class="days-strip">
                <button
                  v-for="day in visibleDateOptions"
                  :key="day.dateStr"
                  type="button"
                  class="day-pill"
                  :class="{
                    active: selectedDate === day.dateStr,
                    thursday: day.isThursday,
                  }"
                  @click="selectDate(day.dateStr)"
                >
                  <span class="day-name">
                    {{ day.isToday ? 'HOY' : day.dayShort }}
                  </span>
                  <strong class="day-num">{{ day.dayNumber }}</strong>
                  <span class="day-month">{{ day.monthShort }}</span>
                  <span
                    v-if="day.isThursday"
                    class="day-dot"
                    title="Promo Jueves Estudiantes"
                  />
                </button>
              </div>

              <div class="calendar-row">
                <label class="date-input-label">
                  <span>
                    {{
                      isPromoThursdaySelected
                        ? 'Elegir otro jueves del calendario:'
                        : '¿Buscas otra fecha específica?'
                    }}
                  </span>
                  <input
                    v-model="customDate"
                    type="date"
                    :min="dateOptions[0]?.dateStr"
                    @change="applyCustomDate"
                    @input="applyCustomDate"
                  />
                </label>
                <span v-if="selectedDateIsThursday" class="thursday-tip">
                  ★ Día jueves: puedes usar Promo Jueves Estudiantes ($100)
                </span>
              </div>
            </section>

            <!-- Paso 3: Horarios 10:00 AM - 9:00 PM -->
            <section class="card-block">
              <div class="block-title">
                <span class="step-num">3</span>
                <div>
                  <h2>Elige tu hora (10:00 AM – 9:00 PM)</h2>
                  <p>
                    {{
                      loadingSlots
                        ? 'Consultando citas ocupadas...'
                        : `${availableCount} horarios libres`
                    }}
                  </p>
                </div>
              </div>

              <div v-if="slotsError" class="error-box">{{ slotsError }}</div>

              <div v-if="loadingSlots" class="slots-loading">
                Cargando agenda en tiempo real...
              </div>

              <div v-else class="periods-stack">
                <div
                  v-for="group in groupedSlots"
                  :key="group.label"
                  class="period-group"
                >
                  <span class="period-title">{{ group.label }}</span>
                  <div class="slots-matrix">
                    <button
                      v-for="slot in group.items"
                      :key="slot.value"
                      type="button"
                      class="slot-btn"
                      :class="{
                        selected: selectedTimeValue === slot.value,
                        unavailable: !slot.available,
                      }"
                      :disabled="!slot.available"
                      :title="slot.reason ?? 'Disponible'"
                      @click="selectedTimeValue = slot.value"
                    >
                      <span>{{ slot.label }}</span>
                      <small v-if="!slot.available">{{ slot.reason }}</small>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <!-- Columna derecha: Datos del cliente y resumen en vivo -->
          <aside class="right-summary">
            <form class="summary-panel" @submit.prevent="handleSubmitBooking">
              <div class="block-title">
                <span class="step-num">4</span>
                <div>
                  <h2>Tus datos y confirmación</h2>
                  <p>{{ showRememberedSummary ? 'Solo confirma tu horario' : 'Completa tus datos para apartar' }}</p>
                </div>
              </div>

              <div class="live-ticket">
                <div class="ticket-row">
                  <span>Servicio</span>
                  <strong>{{ selectedService?.name ?? '—' }}</strong>
                </div>
                <div class="ticket-row">
                  <span>Fecha</span>
                  <strong class="capitalize">{{ formatDateLong(selectedDate) }}</strong>
                </div>
                <div class="ticket-row">
                  <span>Hora</span>
                  <strong>{{ selectedSlotObj?.label ?? 'Selecciona un horario' }}</strong>
                </div>
                <div v-if="appliedPromo" class="ticket-row promo-applied-row">
                  <span>Promo activa</span>
                  <strong>🔥 {{ appliedPromo.title }}</strong>
                </div>
                <div class="ticket-row total">
                  <span>Total estimado</span>
                  <strong>${{ effectivePrice }} MXN</strong>
                </div>
              </div>

              <div v-if="showRememberedSummary && rememberedCustomer" class="identity-summary">
                <span>✓ Datos listos · Teléfono {{ maskedPhone(rememberedCustomer.phone) }}</span>
                <button type="button" class="identity-change" @click="editingRemembered = true">
                  Cambiar
                </button>
              </div>

              <template v-if="showIdentityFields">
                <label class="field">
                  <span>WhatsApp / Teléfono (10 dígitos)</span>
                  <input
                    v-model="phone"
                    type="tel"
                    autocomplete="tel"
                    placeholder="Ej. 5512345678"
                    required
                  />
                </label>

                <label class="field">
                  <span>Nombre completo</span>
                  <input
                    v-model="fullName"
                    type="text"
                    autocomplete="name"
                    placeholder="Ej. Carlos Mendoza"
                    required
                  />
                </label>

                <div v-if="rememberedCustomer && editingRemembered" class="identity-editor-actions">
                  <button
                    type="button"
                    class="identity-use"
                    :disabled="fullName.trim().length < 2 || !isValidPhone(phone)"
                    @click="editingRemembered = false"
                  >
                    Usar estos datos
                  </button>
                  <button
                    type="button"
                    class="identity-forget"
                    @click="forgetRememberedCustomer"
                  >
                    No soy yo
                  </button>
                </div>
                <p v-if="rememberedCustomer && editingRemembered" class="identity-note">
                  Se recuerda solo en este teléfono. Al confirmar, se actualiza.
                </p>
              </template>

              <label class="checkbox-field">
                <input v-model="marketingOptIn" type="checkbox" />
                <span>Recibir alertas de promociones y recordatorios de cita</span>
              </label>

              <div v-if="submitError" class="error-box">{{ submitError }}</div>

              <button
                type="submit"
                class="btn-primary full-width"
                :disabled="!canSubmit"
              >
                {{ submitting ? 'Bloqueando horario...' : 'Confirmar y apartar horario' }}
              </button>

              <p class="privacy-note">
                El horario se bloquea al confirmar. Para cancelar o cambiar tu
                cita, contacta a la barbería o usa tu enlace privado de fidelidad.
              </p>
            </form>
          </aside>
        </div>
      </template>
    </div>

    <!-- Apartado de ubicación / dirección del local -->
    <section class="location-card">
      <div class="location-left">
        <span class="location-icon" aria-hidden="true">📍</span>
        <div>
          <span class="location-kicker">UBICACIÓN DEL LOCAL</span>
          <h3>{{ SHOP_ADDRESS.label }}</h3>
          <p class="location-main">{{ SHOP_ADDRESS.addressLine }}</p>
          <p class="location-ref">{{ SHOP_ADDRESS.reference }}</p>
          <div class="location-links">
            <a :href="SHOP_ADDRESS.appleMapsUrl" target="_blank" rel="noopener noreferrer">Apple Maps</a>
            <a :href="SHOP_ADDRESS.googleMapsUrl" target="_blank" rel="noopener noreferrer">Google Maps</a>
            <a :href="SHOP_ADDRESS.wazeUrl" target="_blank" rel="noopener noreferrer">Waze</a>
          </div>
          <span class="hours-badge">Horario: Lun – Dom · 10:00 AM a 9:00 PM</span>
        </div>
      </div>
      <div class="location-map">
        <iframe
          :src="SHOP_ADDRESS.googleMapsEmbedUrl"
          title="Mapa de The Barber Cats"
          loading="lazy"
          referrerpolicy="no-referrer-when-downgrade"
          allowfullscreen
        />
      </div>
    </section>
  </section>
</template>

<style scoped>
.booking-page {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.hero-banner {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  flex-wrap: wrap;
  padding: 1.5rem;
  border-radius: 22px;
  border: 1px solid var(--border-strong);
  background:
    radial-gradient(circle at 88% 20%, rgba(217, 56, 41, 0.16), transparent 40%),
    radial-gradient(circle at 12% 85%, rgba(43, 123, 145, 0.18), transparent 42%),
    linear-gradient(135deg, #16171e 0%, #0e0f13 100%);
  box-shadow: 0 22px 48px rgba(0, 0, 0, 0.48);
}

.hero-left {
  display: flex;
  align-items: center;
  gap: 1.2rem;
  flex: 1 1 380px;
}

.hero-logo {
  width: 84px;
  height: 84px;
  border-radius: 50%;
  border: 3px solid var(--cream);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.55);
  flex-shrink: 0;
}

.hero-kicker {
  display: block;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: var(--cream);
  margin-bottom: 0.25rem;
}

.hero-copy h1 {
  margin: 0 0 0.35rem;
  font-size: clamp(1.5rem, 2.8vw, 2.15rem);
  line-height: 1.15;
  color: var(--text-strong);
}

.hero-copy p {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.94rem;
}

.hero-copy strong {
  color: var(--cream);
}

.hero-badges {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.info-chip {
  padding: 0.7rem 1rem;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: rgba(11, 11, 14, 0.72);
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.info-chip.highlight {
  border-color: rgba(43, 123, 145, 0.65);
  background: var(--teal-soft);
}

.info-chip span {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
}

.info-chip strong {
  font-size: 0.9rem;
  color: var(--cream);
}

.identity-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.15rem 0.45rem;
  margin-top: 0.45rem !important;
  font-size: 0.88rem !important;
}

.identity-change {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 0.35rem;
  border: 0;
  background: transparent;
  color: var(--cream);
  font: inherit;
  font-weight: 800;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.identity-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-height: 48px;
  padding: 0.15rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-muted);
  font-size: 0.9rem;
}

.identity-editor-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.identity-use {
  min-height: 44px;
  padding: 0.55rem 0.85rem;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-strong);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.identity-use:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.identity-forget {
  min-height: 44px;
  padding: 0 0.35rem;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.88rem;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.identity-note {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.82rem;
}

.mode-switcher {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
  gap: 0.65rem;
  padding: 0.45rem;
  border-radius: 16px;
  background: var(--surface-1);
  border: 1px solid var(--border);
}

.mode-btn {
  padding: 0.85rem 1rem;
  border-radius: 12px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-weight: 700;
  font-size: 0.94rem;
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s, border-color 0.2s;
}

.mode-btn:hover {
  color: var(--text-strong);
  background: var(--surface-2);
}

.mode-btn.active {
  background: linear-gradient(135deg, var(--cream), var(--gold));
  color: #111216;
  border-color: var(--cream);
}

.chatbot-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.65fr) minmax(260px, 0.85fr);
  gap: 1.25rem;
  align-items: start;
}

@media (max-width: 860px) {
  .chatbot-layout {
    grid-template-columns: 1fr;
  }
}

.chatbot-tips {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 1.25rem;
}

.chatbot-tips h3 {
  margin: 0 0 0.85rem;
  color: var(--cream);
  font-size: 1.02rem;
}

.chatbot-tips ul {
  margin: 0;
  padding-left: 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.chatbot-tips strong {
  color: var(--text-strong);
}

.booking-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(min(290px, 100%), 0.9fr);
  gap: 1.25rem;
  align-items: start;
}

@media (max-width: 920px) {
  .booking-columns {
    grid-template-columns: 1fr;
  }
}

.left-flow {
  display: flex;
  flex-direction: column;
  gap: 1.2rem;
}

.card-block,
.summary-panel {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 1.3rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.right-summary {
  position: sticky;
  top: 5.2rem;
}

.block-title {
  display: flex;
  align-items: center;
  gap: 0.85rem;
}

.step-num {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: rgba(243, 213, 165, 0.14);
  border: 1px solid var(--cream);
  color: var(--cream);
  font-weight: 800;
  flex-shrink: 0;
}

.block-title h2 {
  margin: 0;
  font-size: 1.05rem;
  color: var(--text-strong);
}

.block-title p {
  margin: 0.1rem 0 0;
  font-size: 0.84rem;
  color: var(--text-muted);
}

.capitalize {
  text-transform: capitalize;
}

.services-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 0.75rem;
}

.service-card {
  padding: 0.95rem 1rem;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-strong);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.85rem;
  text-align: left;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.2s, background-color 0.2s;
}

.service-card:hover {
  transform: translateY(-1px);
  border-color: var(--border-strong);
}

.service-card.active {
  border-color: var(--cream);
  background: rgba(243, 213, 165, 0.11);
  box-shadow: 0 0 0 1px rgba(243, 213, 165, 0.35);
}

.srv-info {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.srv-title-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.srv-info span {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.promo-tag {
  font-size: 0.68rem;
  font-weight: 800;
  text-transform: uppercase;
  padding: 0.12rem 0.45rem;
  border-radius: 999px;
  background: var(--teal-soft);
  color: #8ee0f6;
}

.srv-price {
  font-size: 1.15rem;
  font-weight: 800;
  color: var(--cream);
}

.rule-warning {
  padding: 0.72rem 0.95rem;
  border-radius: 12px;
  background: var(--teal-soft);
  border: 1px solid rgba(43, 123, 145, 0.65);
  color: #bceeff;
  font-size: 0.85rem;
}

.days-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(74px, 1fr));
  gap: 0.55rem;
}

.day-pill {
  position: relative;
  padding: 0.65rem 0.4rem;
  border-radius: 13px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-strong);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.12rem;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.2s, background-color 0.2s;
}

.day-pill:hover {
  transform: translateY(-1px);
  border-color: var(--border-strong);
}

.day-pill.thursday {
  border-color: rgba(43, 123, 145, 0.55);
}

.day-pill.active {
  background: linear-gradient(135deg, var(--cream), var(--gold));
  border-color: var(--cream);
  color: #111216;
}

.day-name {
  font-size: 0.68rem;
  font-weight: 800;
  text-transform: uppercase;
  opacity: 0.82;
}

.day-num {
  font-size: 1.15rem;
  line-height: 1.1;
}

.day-month {
  font-size: 0.7rem;
  opacity: 0.8;
}

.day-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--teal);
}

.calendar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.date-input-label {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  font-size: 0.84rem;
  color: var(--text-muted);
}

.date-input-label input {
  background: var(--surface-2);
  color: var(--text-strong);
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  padding: 0.35rem 0.6rem;
}

.thursday-tip {
  font-size: 0.8rem;
  font-weight: 700;
  color: #8ee0f6;
}

.periods-stack {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.period-group {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.period-title {
  font-size: 0.75rem;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--cream);
}

.slots-matrix {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(105px, 1fr));
  gap: 0.5rem;
}

.slot-btn {
  padding: 0.65rem 0.45rem;
  border-radius: 11px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  font-weight: 700;
  font-size: 0.85rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.1rem;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.2s, background-color 0.2s;
}

.slot-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: var(--cream);
}

.slot-btn.selected {
  background: linear-gradient(135deg, var(--cream), var(--gold));
  border-color: var(--cream);
  color: #111216;
}

.slot-btn.unavailable {
  opacity: 0.42;
  border-style: dashed;
  cursor: not-allowed;
  text-decoration: line-through;
}

.slot-btn small {
  font-size: 0.66rem;
  font-weight: 600;
  text-decoration: none;
}

.slots-loading {
  color: var(--cream);
  font-size: 0.9rem;
}

.live-ticket {
  border-radius: 14px;
  border: 1px dashed var(--border-strong);
  background: var(--surface-2);
  padding: 0.95rem;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.ticket-row {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.88rem;
}

.ticket-row span {
  color: var(--text-muted);
}

.ticket-row strong {
  text-align: right;
  color: var(--text-strong);
}

.ticket-row.total {
  margin-top: 0.25rem;
  padding-top: 0.55rem;
  border-top: 1px solid var(--border);
}

.ticket-row.promo-applied-row strong {
  color: var(--success);
}

.ticket-row.total strong {
  color: var(--cream);
  font-size: 1rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.86rem;
  color: var(--text-muted);
}

.field input {
  padding: 0.72rem 0.85rem;
  border-radius: 11px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  font-size: 0.94rem;
}

.field input:focus {
  outline: none;
  border-color: var(--cream);
}

.recognition-note {
  font-size: 0.8rem;
  color: var(--cream);
}

.recognition-box {
  padding: 0.75rem 0.9rem;
  border-radius: 12px;
  border: 1px solid rgba(74, 222, 128, 0.45);
  background: rgba(74, 222, 128, 0.12);
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.84rem;
}

.recognition-box strong {
  color: #c8f9d8;
}

.recognition-box span {
  color: var(--text-strong);
}

.checkbox-field {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  font-size: 0.82rem;
  color: var(--text-muted);
  cursor: pointer;
}

.checkbox-field input {
  margin-top: 0.18rem;
  accent-color: var(--gold);
}

.full-width {
  width: 100%;
}

.privacy-note {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-muted);
  text-align: center;
}

.error-box {
  padding: 0.75rem 0.9rem;
  border-radius: 11px;
  border: 1px solid rgba(217, 56, 41, 0.55);
  background: var(--red-soft);
  color: #ffc5bf;
  font-size: 0.86rem;
}

.confirmation-box {
  border-radius: 20px;
  overflow: hidden;
  border: 1px solid var(--cream);
  background: var(--surface-1);
  box-shadow: 0 22px 50px rgba(0, 0, 0, 0.5);
}

.confirmation-body {
  padding: 1.75rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.success-pill {
  align-self: flex-start;
  padding: 0.25rem 0.75rem;
  border-radius: 999px;
  background: rgba(74, 222, 128, 0.15);
  border: 1px solid rgba(74, 222, 128, 0.45);
  color: var(--success);
  font-size: 0.78rem;
  font-weight: 800;
}

.confirmation-body h2 {
  margin: 0;
  font-size: 1.65rem;
}

.confirm-sub {
  margin: 0;
  color: var(--text-muted);
}

.confirm-details {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr));
  gap: 0.85rem;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 1rem;
}

.confirm-details dt {
  font-size: 0.75rem;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.confirm-details dd {
  margin: 0.15rem 0 0;
  font-weight: 700;
  color: var(--cream);
}

.confirm-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
}

.automatic-notice {
  flex-basis: 100%;
  margin: 0;
  color: var(--text-muted);
  font-size: 0.88rem;
}

.automatic-notice.warning {
  color: #f0bf74;
}

.location-card {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(min(280px, 100%), 1.1fr);
  align-items: stretch;
  gap: 1rem;
  padding: 1.25rem 1.4rem;
  border-radius: 18px;
  border: 1px solid var(--border);
  background: var(--surface-1);
}

.location-left {
  display: flex;
  align-items: flex-start;
  gap: 0.9rem;
  min-width: 0;
}

.location-icon {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: rgba(243, 213, 165, 0.12);
  border: 1px solid var(--border-strong);
  font-size: 1.2rem;
  flex-shrink: 0;
}

.location-kicker {
  display: block;
  font-size: 0.7rem;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: var(--cream);
}

.location-left h3 {
  margin: 0.1rem 0 0.25rem;
  font-size: 1.05rem;
}

.location-main {
  margin: 0;
  font-weight: 600;
  color: var(--text-strong);
  font-size: 0.92rem;
}

.location-ref {
  margin: 0.15rem 0 0;
  color: var(--text-muted);
  font-size: 0.84rem;
}

.location-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  margin: 0.8rem 0;
}

.location-links a {
  color: var(--cream);
  font-size: 0.85rem;
  font-weight: 700;
  text-decoration: none;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  padding: 0.45rem 0.65rem;
}

.location-map {
  min-height: 230px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 12px;
}

.location-map iframe {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 230px;
  border: 0;
}

.hours-badge {
  display: inline-block;
  padding: 0.55rem 0.95rem;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--cream);
  font-size: 0.84rem;
  font-weight: 700;
}

@media (max-width: 760px) {
  .location-card {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .booking-page {
    gap: 1rem;
  }

  .hero-banner {
    flex-direction: column;
    align-items: stretch;
    gap: 1rem;
    padding: 1rem;
    border-radius: 18px;
  }

  .hero-left {
    flex: none;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.65rem;
    min-width: 0;
  }

  .hero-logo {
    width: 52px;
    height: 52px;
  }

  .hero-copy {
    min-width: 0;
  }

  .hero-copy h1 {
    font-size: 1.42rem;
  }

  .hero-copy p {
    font-size: 0.9rem;
  }

  .hero-badges {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.55rem;
  }

  .hero-returning {
    gap: 0;
    padding: 0.9rem 1rem;
  }

  .hero-returning .hero-left {
    flex-direction: row;
    align-items: center;
    gap: 0.8rem;
  }

  .hero-returning .hero-logo {
    display: none;
  }

  .hero-returning .hero-kicker {
    display: none;
  }

  .hero-returning .hero-copy h1 {
    font-size: 1.3rem;
  }

  .hero-returning .hero-badges {
    display: none;
  }

  .identity-line {
    margin-top: 0.1rem !important;
    font-size: 0.82rem !important;
  }

  @media (min-width: 361px) {
    .identity-line {
      flex-wrap: nowrap;
      white-space: nowrap;
    }
  }

  .info-chip {
    padding: 0.6rem 0.7rem;
  }

  .mode-switcher {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;
    padding: 0.4rem;
  }

  .mode-btn {
    min-height: 48px;
    padding: 0.6rem 0.4rem;
    font-size: 0.86rem;
    line-height: 1.25;
  }

  .card-block,
  .summary-panel,
  .chatbot-tips {
    padding: 1rem;
    border-radius: 16px;
  }

  .right-summary {
    position: static;
  }

  .services-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .service-card {
    min-height: 64px;
  }

  .days-strip {
    grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  }

  .day-pill {
    min-height: 64px;
  }

  .calendar-row {
    flex-direction: column;
    align-items: stretch;
  }

  .date-input-label {
    justify-content: space-between;
    min-height: 44px;
  }

  .date-input-label input {
    min-height: 44px;
    font-size: 16px;
  }

  .slots-matrix {
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  }

  .slot-btn {
    min-height: 48px;
  }

  .field input {
    min-height: 48px;
    font-size: 16px;
  }

  .checkbox-field {
    align-items: center;
    min-height: 44px;
    padding-block: 0.35rem;
  }

  .checkbox-field input {
    width: 22px;
    height: 22px;
    flex-shrink: 0;
    margin: 0;
  }

  .confirmation-body {
    padding: 1.1rem;
  }

  .confirm-details {
    grid-template-columns: minmax(0, 1fr);
  }

  .confirm-actions > * {
    min-height: 44px;
  }

  .location-card {
    padding: 1rem;
  }

  .location-links a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }

  .location-map,
  .location-map iframe {
    min-height: 200px;
  }

  .hours-badge {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
}

</style>
