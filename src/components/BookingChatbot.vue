<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  createBooking,
  fetchAppointmentsByDate,
  fetchServices,
  formatDateLong,
  formatPhoneDisplay,
  generateDaySlots,
  getAvailableDates,
  isDateThursday,
  isThursdayService,
  isValidPhone,
  normalizePhone,
  subscribeToAppointmentsChanges,
  type BookingResult,
  type DateOption,
  type ServiceItem,
  type TimeSlot,
} from '../services/barberService'
import {
  clearRememberedCustomer,
  loadRememberedCustomer,
  rememberedFirstName,
  saveRememberedCustomer,
  type RememberedCustomer,
} from '../lib/rememberedCustomer'

type ChatStep =
  | 'service'
  | 'date'
  | 'time'
  | 'identity'
  | 'phone'
  | 'name'
  | 'confirm'
  | 'done'

interface ChatMessage {
  id: number
  sender: 'bot' | 'user'
  text: string
  time: string
}

const props = withDefaults(
  defineProps<{
    services?: ServiceItem[]
    embedded?: boolean
  }>(),
  {
    services: () => [],
    embedded: true,
  }
)

const emit = defineEmits<{
  booked: [result: BookingResult]
  'profile-forgotten': []
  close: []
}>()

const router = useRouter()

const internalServices = ref<ServiceItem[]>([])
const activeServices = computed(() =>
  props.services.length > 0 ? props.services : internalServices.value
)

const dateOptions = ref<DateOption[]>(getAvailableDates(28))
const selectedService = ref<ServiceItem | null>(null)
const selectedDate = ref<string>('')
const selectedSlot = ref<TimeSlot | null>(null)
const customerName = ref('')
const customerPhone = ref('')
const rememberedCustomer = ref<RememberedCustomer | null>(null)

const daySlots = ref<TimeSlot[]>([])
const loadingSlots = ref(false)
const submitting = ref(false)
const isTyping = ref(false)
const step = ref<ChatStep>('service')
const bookingResult = ref<BookingResult | null>(null)
const userInput = ref('')
const customDateInput = ref('')
const messagesContainer = ref<HTMLElement | null>(null)

const messages = ref<ChatMessage[]>([])
let nextMsgId = 1
let unsubscribeRealtime: (() => void) | null = null

const isPromoThursday = computed(() => isThursdayService(selectedService.value))

const visibleDateOptions = computed(() => {
  if (isPromoThursday.value) {
    return dateOptions.value.filter((d) => d.isThursday).slice(0, 4)
  }
  return dateOptions.value.slice(0, 7)
})

const availableSlots = computed(() =>
  daySlots.value.filter((s) => s.available)
)

const groupedAvailableSlots = computed(() => {
  const groups: Array<{ label: TimeSlot['period']; items: TimeSlot[] }> = [
    { label: 'Mañana', items: [] },
    { label: 'Tarde', items: [] },
    { label: 'Noche', items: [] },
  ]
  for (const s of availableSlots.value) {
    const grp = groups.find((g) => g.label === s.period)
    if (grp) grp.items.push(s)
  }
  return groups.filter((g) => g.items.length > 0)
})

function nowClock(): string {
  return new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date())
}

async function scrollToBottom() {
  await nextTick()
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
  }
}

function pushUserMessage(text: string) {
  messages.value.push({
    id: nextMsgId++,
    sender: 'user',
    text,
    time: nowClock(),
  })
  void scrollToBottom()
}

async function pushBotMessage(text: string, delay = 200) {
  isTyping.value = true
  await scrollToBottom()
  await new Promise((resolve) => setTimeout(resolve, delay))
  isTyping.value = false
  messages.value.push({
    id: nextMsgId++,
    sender: 'bot',
    text,
    time: nowClock(),
  })
  await scrollToBottom()
}

async function initChat() {
  messages.value = []
  selectedService.value = null
  selectedDate.value = ''
  selectedSlot.value = null
  customerName.value = ''
  customerPhone.value = ''
  rememberedCustomer.value = loadRememberedCustomer()
  daySlots.value = []
  bookingResult.value = null
  step.value = 'service'
  dateOptions.value = getAvailableDates(28)

  if (activeServices.value.length === 0) {
    internalServices.value = await fetchServices()
  }

  await pushBotMessage(
    rememberedCustomer.value
      ? `¡Qué bueno verte de nuevo, ${rememberedFirstName(rememberedCustomer.value)}! 🐱💈 Te ayudo a agendar tu próxima cita. ¿Qué servicio te gustaría?`
      : '¡Hola! Soy el asistente de The Barber Cats 🐱💈 Te ayudo a agendar tu cita (10:00 AM a 9:00 PM). ¿Qué servicio te gustaría?',
    120
  )
}

async function loadSlotsForDate(dateStr: string) {
  loadingSlots.value = true
  try {
    const booked = await fetchAppointmentsByDate(dateStr)
    const duration = selectedService.value?.duration_minutes ?? 30
    daySlots.value = generateDaySlots(dateStr, booked, duration)
  } catch (err) {
    daySlots.value = generateDaySlots(
      dateStr,
      [],
      selectedService.value?.duration_minutes ?? 30
    )
    const msg =
      err instanceof Error ? err.message : 'No pude consultar los horarios.'
    await pushBotMessage(`Aviso: ${msg}`)
  } finally {
    loadingSlots.value = false
    await scrollToBottom()
  }
}

async function chooseService(service: ServiceItem) {
  selectedService.value = service
  pushUserMessage(`${service.name} ($${service.price})`)
  step.value = 'date'

  if (isThursdayService(service)) {
    await pushBotMessage(
      `Elegiste ${service.name} ($${service.price}). Esta promoción aplica exclusivamente los días jueves. Elige uno de los próximos jueves:`
    )
    return
  }

  await pushBotMessage(
    `Excelente elección: ${service.name} ($${service.price} · ${service.duration_minutes} min). ¿Para qué día quieres tu cita?`
  )
}

async function chooseDate(dateStr: string, displayLabel?: string) {
  const label = displayLabel ?? formatDateLong(dateStr)
  pushUserMessage(label)

  // Regla estricta: si es Promo Jueves, bloquear días que no sean jueves
  if (isPromoThursday.value && !isDateThursday(dateStr)) {
    await pushBotMessage(
      `La Promo Jueves Estudiantes aplica únicamente en jueves (${formatDateLong(dateStr)} no es jueves). Por favor elige uno de los jueves disponibles:`
    )
    step.value = 'date'
    return
  }

  selectedDate.value = dateStr
  selectedSlot.value = null
  step.value = 'time'
  await loadSlotsForDate(dateStr)

  if (availableSlots.value.length === 0) {
    await pushBotMessage(
      `Uy, ya no quedan horarios libres para ${formatDateLong(dateStr)}. Elige otro día por favor.`
    )
    step.value = 'date'
  } else {
    await pushBotMessage(
      `Tengo ${availableSlots.value.length} horarios disponibles para ${formatDateLong(dateStr)}. Elige la hora que mejor te quede:`
    )
  }
}

async function handleCustomDateChange() {
  if (!customDateInput.value) return
  const chosen = customDateInput.value
  customDateInput.value = ''
  await chooseDate(chosen)
}

async function askRememberedIdentity(slotLabel: string) {
  if (!rememberedCustomer.value) return false
  step.value = 'identity'
  await pushBotMessage(
    `Aparté provisionalmente las ${slotLabel}. ¿Continuamos con tus datos guardados en este teléfono, ${rememberedFirstName(rememberedCustomer.value)}?`
  )
  return true
}

async function useRememberedCustomer() {
  if (!rememberedCustomer.value) return
  customerName.value = rememberedCustomer.value.fullName
  customerPhone.value = rememberedCustomer.value.phone
  pushUserMessage(`Sí, soy ${rememberedFirstName(rememberedCustomer.value)}`)
  step.value = 'confirm'
  await pushBotMessage(
    'Perfecto, no necesitas escribir tu nombre ni teléfono otra vez. Revisa el resumen y confirma tu cita:'
  )
}

async function useOtherCustomerData() {
  clearRememberedCustomer()
  rememberedCustomer.value = null
  customerName.value = ''
  customerPhone.value = ''
  emit('profile-forgotten')
  pushUserMessage('No soy yo / Usar otros datos')
  step.value = 'phone'
  await pushBotMessage(
    'Listo, borré los datos guardados en este teléfono. Escribe el número de WhatsApp / teléfono (10 dígitos) para esta cita:'
  )
}

async function chooseSlot(slot: TimeSlot) {
  if (!slot.available) return
  selectedSlot.value = slot
  pushUserMessage(slot.label)

  if (customerName.value.trim().length >= 2 && isValidPhone(customerPhone.value)) {
    step.value = 'confirm'
    await pushBotMessage('Perfecto, revisa el resumen y confirma tu cita:')
    return
  }

  if (await askRememberedIdentity(slot.label)) return

  step.value = 'phone'
  await pushBotMessage(
    `Apartado provisionalmente a las ${slot.label}. Escribe tu número de WhatsApp / teléfono (10 dígitos) para registrar tu cita y sumar tus sellos:`
  )
}

function parseNaturalDate(text: string): string | null {
  const lower = text.toLowerCase()
  const now = new Date()
  if (lower.includes('pasado mañana') || lower.includes('pasado manana')) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  if (lower.includes('mañana') || lower.includes('manana')) {
    return dateOptions.value[1]?.dateStr ?? null
  }
  if (lower.includes('hoy')) {
    return dateOptions.value[0]?.dateStr ?? null
  }

  const weekdayMap: Record<string, number> = {
    domingo: 0,
    lunes: 1,
    martes: 2,
    miércoles: 3,
    miercoles: 3,
    jueves: 4,
    viernes: 5,
    sábado: 6,
    sabado: 6,
  }
  for (const [name, targetDay] of Object.entries(weekdayMap)) {
    if (lower.includes(name)) {
      const diff = (targetDay - now.getDay() + 7) % 7
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
  }

  const isoMatch = lower.match(/\b(\d{4}-\d{2}-\d{2})\b/)
  if (isoMatch) return isoMatch[1] ?? null

  return null
}

function parseNaturalTime(text: string): string | null {
  const match = text
    .toLowerCase()
    .match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/)
  if (!match) return null

  let hour = Number(match[1])
  const minute = match[2] ? Number(match[2]) : 0
  const meridian = match[3] ?? ''

  if (minute !== 0 && minute !== 30) return null

  if (meridian.startsWith('p') && hour < 12) {
    hour += 12
  } else if (meridian.startsWith('a') && hour === 12) {
    hour = 0
  } else if (!meridian && hour >= 1 && hour <= 9) {
    hour += 12
  }

  if (hour < 10 || hour > 20) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

async function handleSendText() {
  const raw = userInput.value.trim()
  if (!raw || submitting.value || isTyping.value) return
  userInput.value = ''

  if (step.value === 'phone') {
    pushUserMessage(raw)
    if (!isValidPhone(raw)) {
      await pushBotMessage(
        'Ese número parece incompleto. Escribe al menos 10 dígitos (ej. 5512345678).'
      )
      return
    }
    customerPhone.value = normalizePhone(raw)
    step.value = 'name'
    await pushBotMessage(
      '¡Bienvenido a The Barber Cats! Es un gusto atenderte. ¿Cuál es tu nombre completo para registrarte?'
    )
    return
  }

  if (step.value === 'name') {
    pushUserMessage(raw)
    if (raw.length < 2) {
      await pushBotMessage('Por favor escribe tu nombre y apellido.')
      return
    }
    customerName.value = raw
    step.value = 'confirm'
    await pushBotMessage(
      `¡Gracias, ${raw}! Revisa los detalles de tu cita y toca "Confirmar y agendar" para bloquear tu horario:`
    )
    return
  }

  pushUserMessage(raw)
  const lower = raw.toLowerCase()

  if (lower.includes('reiniciar') || lower.includes('empezar')) {
    await initChat()
    return
  }

  const matchedService = activeServices.value.find((s) => {
    const name = s.name.toLowerCase()
    if (lower.includes('promo') || lower.includes('estudiante') || lower.includes('100')) {
      return name.includes('estudiante') || name.includes('jueves')
    }
    if (lower.includes('corte') || lower.includes('caballero') || lower.includes('150')) {
      return name.includes('caballero')
    }
    return false
  })

  if (matchedService && !selectedService.value) {
    selectedService.value = matchedService
  }

  const parsedDate = parseNaturalDate(raw)
  if (parsedDate) {
    if (isThursdayService(selectedService.value) && !isDateThursday(parsedDate)) {
      step.value = 'date'
      await pushBotMessage(
        'La Promo Jueves Estudiantes es exclusiva de los días jueves. Elige uno de los próximos jueves:'
      )
      return
    }
    selectedDate.value = parsedDate
  }

  const parsedTime = parseNaturalTime(raw)

  if (!selectedService.value) {
    step.value = 'service'
    await pushBotMessage('Primero selecciona uno de nuestros servicios disponibles:')
    return
  }

  if (!selectedDate.value) {
    step.value = 'date'
    await pushBotMessage(
      isPromoThursday.value
        ? `Elegiste ${selectedService.value.name}. Elige el jueves que prefieras:`
        : `Elegiste ${selectedService.value.name}. ¿Qué día te gustaría venir?`
    )
    return
  }

  await loadSlotsForDate(selectedDate.value)

  if (parsedTime) {
    const slot = daySlots.value.find((s) => s.value === parsedTime)
    if (slot?.available) {
      selectedSlot.value = slot
      if (await askRememberedIdentity(slot.label)) return
      step.value = 'phone'
      await pushBotMessage(
        `¡Genial! ${selectedService.value.name} el ${formatDateLong(selectedDate.value)} a las ${slot.label} está libre. Escribe tu número de WhatsApp (10 dígitos):`
      )
      return
    }
    await pushBotMessage(
      `Ese horario ya no está disponible el ${formatDateLong(selectedDate.value)}. Elige uno de estos horarios libres:`
    )
    step.value = 'time'
    return
  }

  if (availableSlots.value.length === 0) {
    step.value = 'date'
    await pushBotMessage(
      `No hay espacios disponibles el ${formatDateLong(selectedDate.value)}. Elige otro día:`
    )
    return
  }

  step.value = 'time'
  await pushBotMessage(
    `Estos son los horarios disponibles para ${formatDateLong(selectedDate.value)}:`
  )
}

async function confirmBookingFromBot() {
  if (
    !selectedService.value ||
    !selectedDate.value ||
    !selectedSlot.value ||
    submitting.value
  ) {
    return
  }
  submitting.value = true
  try {
    const result = await createBooking({
      fullName: customerName.value,
      phone: customerPhone.value,
      service: selectedService.value,
      dateStr: selectedDate.value,
      timeValue: selectedSlot.value.value,
      marketingOptIn: false,
    })
    bookingResult.value = result
    rememberedCustomer.value = saveRememberedCustomer({
      fullName: result.customer.full_name,
      phone: result.customer.phone,
    })
    step.value = 'done'
    emit('booked', result)
    const welcomeText = result.isReturningCustomer
      ? `¡Gracias por regresar, ${result.customer.full_name}!`
      : `¡Bienvenido a The Barber Cats, ${result.customer.full_name}!`
    await pushBotMessage(
      `${welcomeText} Tu cita quedó confirmada y bloqueada exclusivamente para ti el ${formatDateLong(selectedDate.value)} a las ${selectedSlot.value.label}.`,
      150
    )
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Ocurrió un error al guardar la cita.'
    await pushBotMessage(`No se pudo completar: ${msg}`)
    if (msg.toLowerCase().includes('horario') || msg.toLowerCase().includes('reservado')) {
      step.value = 'time'
      await loadSlotsForDate(selectedDate.value)
    }
  } finally {
    submitting.value = false
  }
}

function goToLoyaltyCard() {
  if (!bookingResult.value) return
  emit('close')
  void router.push({ path: '/tarjeta' })
}

watch(
  () => props.services,
  (val) => {
    if (val.length > 0 && internalServices.value.length === 0) {
      internalServices.value = val
    }
  },
  { immediate: true }
)

onMounted(() => {
  void initChat()
  unsubscribeRealtime = subscribeToAppointmentsChanges(() => {
    if (selectedDate.value && (step.value === 'time' || step.value === 'confirm')) {
      void loadSlotsForDate(selectedDate.value)
    }
  })
})

onUnmounted(() => {
  unsubscribeRealtime?.()
})
</script>

<template>
  <div class="chatbot-card" :class="{ 'is-drawer': !embedded }">
    <header class="chatbot-header">
      <div class="bot-identity">
        <img
          src="/barber-cats-logo.png"
          alt="Logo The Barber Cats"
          class="bot-avatar"
        />
        <div>
          <div class="bot-title-row">
            <strong>Asistente Barber Cats</strong>
            <span class="online-pill">
              <span class="online-dot" />
              En línea
            </span>
          </div>
          <small>Agenda inteligente · 10:00 AM a 9:00 PM</small>
        </div>
      </div>

      <div class="header-actions">
        <button
          type="button"
          class="icon-btn"
          title="Reiniciar conversación"
          @click="initChat"
        >
          ↺ Reiniciar
        </button>
        <button
          v-if="!embedded"
          type="button"
          class="icon-btn close-btn"
          aria-label="Cerrar asistente"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>
    </header>

    <div class="barber-pole-bar" />

    <div ref="messagesContainer" class="chat-feed">
      <div
        v-for="msg in messages"
        :key="msg.id"
        class="chat-row"
        :class="msg.sender"
      >
        <img
          v-if="msg.sender === 'bot'"
          src="/barber-cats-logo.png"
          alt="Bot"
          class="msg-avatar"
        />
        <div class="bubble">
          <p>{{ msg.text }}</p>
          <span class="msg-time">{{ msg.time }}</span>
        </div>
      </div>

      <div v-if="isTyping" class="chat-row bot">
        <img src="/barber-cats-logo.png" alt="Bot" class="msg-avatar" />
        <div class="bubble typing-bubble" aria-label="Escribiendo">
          <span /><span /><span />
        </div>
      </div>

      <div v-if="!isTyping" class="interactive-stage">
        <!-- Paso 1: Servicios -->
        <div v-if="step === 'service'" class="quick-cards">
          <button
            v-for="srv in activeServices"
            :key="srv.id"
            type="button"
            class="quick-service-btn"
            @click="chooseService(srv)"
          >
            <div>
              <strong>{{ srv.name }}</strong>
              <small>
                {{ srv.duration_minutes }} min
                <template v-if="isThursdayService(srv)"> · Exclusivo jueves</template>
              </small>
            </div>
            <span class="price-tag">${{ srv.price }}</span>
          </button>
        </div>

        <!-- Paso 2: Fecha -->
        <div v-else-if="step === 'date'" class="date-stage">
          <div class="quick-dates">
            <button
              v-for="d in visibleDateOptions"
              :key="d.dateStr"
              type="button"
              class="date-chip"
              :class="{ thursday: d.isThursday }"
              @click="chooseDate(d.dateStr, d.label)"
            >
              <span class="chip-top">
                {{ d.isToday ? 'HOY' : d.isThursday ? 'JUEVES' : d.dayShort }}
              </span>
              <strong>{{ d.dayNumber }} {{ d.monthShort }}</strong>
            </button>
          </div>
          <label v-if="!isPromoThursday" class="custom-date-picker">
            <span>Elegir otra fecha del calendario:</span>
            <input
              v-model="customDateInput"
              type="date"
              :min="dateOptions[0]?.dateStr"
              @change="handleCustomDateChange"
            />
          </label>
        </div>

        <!-- Paso 3: Horarios -->
        <div v-else-if="step === 'time'" class="time-stage">
          <div v-if="loadingSlots" class="loading-slots">
            Consultando disponibilidad en tiempo real...
          </div>
          <div v-else class="slot-groups">
            <div
              v-for="group in groupedAvailableSlots"
              :key="group.label"
              class="slot-group"
            >
              <span class="group-label">{{ group.label }}</span>
              <div class="group-chips">
                <button
                  v-for="slot in group.items"
                  :key="slot.value"
                  type="button"
                  class="time-chip"
                  @click="chooseSlot(slot)"
                >
                  {{ slot.label }}
                </button>
              </div>
            </div>
            <button
              type="button"
              class="link-change"
              @click="step = 'date'"
            >
              ← Cambiar día
            </button>
          </div>
        </div>

        <!-- Identidad recordada solo en este teléfono -->
        <div
          v-else-if="step === 'identity' && rememberedCustomer"
          class="identity-card"
        >
          <strong>
            ¡Qué bueno verte de nuevo,
            {{ rememberedFirstName(rememberedCustomer) }}!
          </strong>
          <p>
            Tus datos están guardados solo en este teléfono y navegador.
            Confirma que eres tú para continuar sin escribirlos otra vez.
          </p>
          <div class="identity-actions">
            <button
              type="button"
              class="btn-primary"
              @click="useRememberedCustomer"
            >
              Sí, soy {{ rememberedFirstName(rememberedCustomer) }}, continuar
            </button>
            <button
              type="button"
              class="btn-secondary"
              @click="useOtherCustomerData"
            >
              No soy yo / Usar otros datos
            </button>
          </div>
        </div>

        <!-- Paso 6: Confirmación -->
        <div v-else-if="step === 'confirm'" class="summary-card">
          <h3>Resumen de tu cita</h3>
          <dl class="summary-list">
            <div>
              <dt>Servicio</dt>
              <dd>{{ selectedService?.name }} (${{ selectedService?.price }})</dd>
            </div>
            <div>
              <dt>Fecha</dt>
              <dd class="cap">{{ formatDateLong(selectedDate) }}</dd>
            </div>
            <div>
              <dt>Hora</dt>
              <dd>{{ selectedSlot?.label }}</dd>
            </div>
            <div>
              <dt>Cliente</dt>
              <dd>{{ customerName }}</dd>
            </div>
            <div>
              <dt>WhatsApp</dt>
              <dd>{{ formatPhoneDisplay(customerPhone) }}</dd>
            </div>
          </dl>
          <div class="summary-actions">
            <button
              type="button"
              class="btn-primary"
              :disabled="submitting"
              @click="confirmBookingFromBot"
            >
              {{ submitting ? 'Guardando cita...' : 'Confirmar y agendar cita' }}
            </button>
            <button
              type="button"
              class="btn-secondary"
              :disabled="submitting"
              @click="initChat"
            >
              Cambiar datos
            </button>
          </div>
        </div>

        <!-- Paso 7: Confirmado -->
        <div v-else-if="step === 'done' && bookingResult" class="done-card">
          <div class="done-badge">✓ Cita agendada y horario bloqueado</div>
          <p>
            Tu cita está confirmada. Para cancelar o cambiarla, contacta a la
            barbería o usa tu enlace privado de fidelidad.
          </p>
          <p>El aviso al administrador se envía automáticamente cuando WhatsApp está configurado.</p>
          <div class="summary-actions">
            <button type="button" class="btn-secondary" @click="goToLoyaltyCard">
              Ver mi Tarjeta de Fidelidad
            </button>
            <button type="button" class="btn-secondary" @click="initChat">
              Agendar otra cita
            </button>
          </div>
        </div>
      </div>
    </div>

    <form class="chat-input-bar" @submit.prevent="handleSendText">
      <input
        v-model="userInput"
        type="text"
        :placeholder="
          step === 'identity'
            ? 'Elige una opción para continuar...'
            : step === 'phone'
              ? 'Escribe tu teléfono (10 dígitos)...'
              : step === 'name'
                ? 'Escribe tu nombre completo...'
                : 'Ej: Corte mañana a las 4 pm...'
        "
        :disabled="submitting || step === 'identity' || step === 'confirm' || step === 'done'"
      />
      <button
        type="submit"
        class="send-btn"
        :disabled="!userInput.trim() || submitting || step === 'identity' || step === 'confirm' || step === 'done'"
      >
        Enviar
      </button>
    </form>
  </div>
</template>

<style scoped>
.chatbot-card {
  display: flex;
  flex-direction: column;
  height: 600px;
  max-height: 78vh;
  background: var(--surface-1);
  border: 1px solid var(--border-strong);
  border-radius: 20px;
  overflow: hidden;
  box-shadow: 0 24px 50px rgba(0, 0, 0, 0.55);
}

.chatbot-card.is-drawer {
  height: 100%;
  max-height: none;
  border-radius: 20px;
}

.chatbot-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.9rem 1.1rem;
  background: var(--surface-2);
}

.bot-identity {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.bot-avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2px solid var(--cream);
  object-fit: cover;
  flex-shrink: 0;
}

.bot-title-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.bot-title-row strong {
  font-size: 0.98rem;
  color: var(--text-strong);
}

.bot-identity small {
  color: var(--text-muted);
  font-size: 0.78rem;
}

.online-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.14rem 0.5rem;
  border-radius: 999px;
  background: rgba(74, 222, 128, 0.14);
  color: var(--success);
  font-size: 0.7rem;
  font-weight: 700;
}

.online-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.icon-btn {
  padding: 0.4rem 0.7rem;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--surface-1);
  color: var(--cream);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
}

.icon-btn:hover {
  border-color: var(--cream);
}

.close-btn {
  color: var(--text-strong);
}

.chat-feed {
  flex: 1;
  overflow-y: auto;
  padding: 1rem 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.chat-row {
  display: flex;
  align-items: flex-end;
  gap: 0.55rem;
  animation: popIn 0.2s ease-out;
}

.chat-row.user {
  justify-content: flex-end;
}

.msg-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  flex-shrink: 0;
}

.bubble {
  max-width: 82%;
  padding: 0.72rem 0.95rem;
  border-radius: 16px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text-strong);
}

.chat-row.bot .bubble {
  border-bottom-left-radius: 4px;
}

.chat-row.user .bubble {
  background: linear-gradient(135deg, var(--cream), var(--gold));
  color: #111216;
  border-color: var(--cream);
  border-bottom-right-radius: 4px;
  font-weight: 600;
}

.bubble p {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.45;
}

.msg-time {
  display: block;
  margin-top: 0.28rem;
  font-size: 0.68rem;
  opacity: 0.68;
  text-align: right;
}

.typing-bubble {
  display: inline-flex;
  gap: 0.3rem;
  padding: 0.8rem 1rem;
}

.typing-bubble span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--cream);
  animation: blink 1s infinite ease-in-out;
}

.typing-bubble span:nth-child(2) {
  animation-delay: 0.16s;
}

.typing-bubble span:nth-child(3) {
  animation-delay: 0.32s;
}

@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.25;
    transform: translateY(0);
  }
  40% {
    opacity: 1;
    transform: translateY(-2px);
  }
}

@keyframes popIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.interactive-stage {
  margin-left: 2.15rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.quick-cards {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.quick-service-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.8rem 0.95rem;
  border-radius: 14px;
  border: 1px solid var(--border-strong);
  background: var(--surface-2);
  color: var(--text-strong);
  text-align: left;
  cursor: pointer;
  transition: transform 0.15s, border-color 0.2s, background-color 0.2s;
}

.quick-service-btn:hover {
  transform: translateY(-1px);
  border-color: var(--cream);
  background: var(--surface-3);
}

.quick-service-btn div {
  display: flex;
  flex-direction: column;
}

.quick-service-btn small {
  color: var(--text-muted);
  font-size: 0.78rem;
}

.price-tag {
  font-weight: 800;
  color: var(--cream);
  background: rgba(243, 213, 165, 0.12);
  padding: 0.28rem 0.65rem;
  border-radius: 999px;
}

.date-stage {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.quick-dates {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.date-chip {
  padding: 0.5rem 0.72rem;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-strong);
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: pointer;
  min-width: 78px;
  transition: border-color 0.2s, transform 0.15s;
}

.date-chip:hover {
  border-color: var(--cream);
  transform: translateY(-1px);
}

.date-chip.thursday {
  border-color: rgba(43, 123, 145, 0.65);
  background: var(--teal-soft);
}

.chip-top {
  font-size: 0.65rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--cream);
}

.date-chip strong {
  font-size: 0.82rem;
}

.custom-date-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  flex-wrap: wrap;
  font-size: 0.8rem;
  color: var(--text-muted);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 0.5rem 0.75rem;
}

.custom-date-picker input {
  background: var(--surface-1);
  color: var(--text-strong);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  padding: 0.3rem 0.55rem;
}

.time-stage {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 0.85rem;
}

.loading-slots {
  font-size: 0.86rem;
  color: var(--cream);
}

.slot-groups {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.slot-group {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.group-label {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  color: var(--cream);
  font-weight: 700;
}

.group-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.time-chip {
  padding: 0.42rem 0.68rem;
  border-radius: 9px;
  border: 1px solid var(--border-strong);
  background: var(--surface-1);
  color: var(--text-strong);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.time-chip:hover {
  background: var(--cream);
  color: #111216;
  border-color: var(--cream);
}

.link-change {
  align-self: flex-start;
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 0.8rem;
  cursor: pointer;
  padding: 0;
}

.link-change:hover {
  color: var(--cream);
}

.identity-card {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 1rem;
  border: 1px solid rgba(217, 56, 41, 0.45);
  border-radius: 16px;
  background: linear-gradient(135deg, rgba(43, 123, 145, 0.16), rgba(22, 23, 30, 0.96));
}

.identity-card strong {
  color: var(--text-strong);
  font-size: 1.05rem;
}

.identity-card p {
  margin: 0;
  color: var(--text-muted);
  line-height: 1.45;
}

.identity-actions {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.identity-actions button {
  min-height: 48px;
  width: 100%;
}

.summary-card,
.done-card {
  background: var(--surface-2);
  border: 1px solid var(--cream);
  border-radius: 16px;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.summary-card h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--cream);
}

.summary-list {
  margin: 0;
  display: grid;
  gap: 0.45rem;
}

.summary-list div {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.86rem;
  border-bottom: 1px dashed rgba(243, 213, 165, 0.14);
  padding-bottom: 0.35rem;
}

.summary-list dt {
  color: var(--text-muted);
}

.summary-list dd {
  margin: 0;
  font-weight: 700;
  text-align: right;
}

.cap {
  text-transform: capitalize;
}

.summary-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
}

.done-badge {
  font-weight: 800;
  color: var(--success);
  font-size: 0.96rem;
}

.done-card p {
  margin: 0;
  font-size: 0.86rem;
  color: var(--text-muted);
}

.chat-input-bar {
  display: flex;
  gap: 0.55rem;
  padding: 0.75rem 0.9rem;
  background: var(--surface-2);
  border-top: 1px solid var(--border);
}

.chat-input-bar input {
  flex: 1;
  min-width: 0;
  padding: 0.65rem 0.85rem;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface-1);
  color: var(--text-strong);
  font-size: 0.9rem;
}

.chat-input-bar input:focus {
  outline: none;
  border-color: var(--cream);
}

.send-btn {
  padding: 0.65rem 1rem;
  border-radius: 12px;
  border: none;
  background: linear-gradient(135deg, var(--cream), var(--gold));
  color: #111216;
  font-weight: 800;
  cursor: pointer;
}

.send-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .chatbot-card {
    height: min(620px, calc(100dvh - 7rem));
    max-height: calc(100dvh - 7rem);
    border-radius: 16px;
  }

  .chatbot-card.is-drawer {
    height: 100dvh;
    max-height: 100dvh;
    border: none;
    border-radius: 0;
  }

  .chatbot-header {
    padding: calc(0.65rem + env(safe-area-inset-top, 0px)) 0.8rem 0.65rem;
    gap: 0.5rem;
  }

  .bot-avatar {
    width: 40px;
    height: 40px;
  }

  .bot-identity {
    gap: 0.55rem;
    min-width: 0;
  }

  .icon-btn,
  .close-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    padding: 0.55rem 0.7rem;
  }

  .chat-feed {
    padding: 0.85rem 0.8rem;
  }

  .bubble {
    max-width: 88%;
  }

  .interactive-stage {
    margin-left: 0;
  }

  .quick-service-btn {
    min-height: 56px;
  }

  .date-chip {
    min-height: 52px;
    min-width: 72px;
  }

  .custom-date-picker input {
    min-height: 44px;
    font-size: 16px;
  }

  .time-chip {
    min-height: 44px;
    padding: 0.6rem 0.8rem;
  }

  .link-change {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0.5rem 0.25rem;
  }

  .summary-actions > * {
    min-height: 44px;
  }

  .chat-input-bar {
    padding: 0.65rem 0.75rem calc(0.65rem + env(safe-area-inset-bottom, 0px));
  }

  .chat-input-bar input {
    min-height: 48px;
    font-size: 16px;
  }

  .send-btn {
    min-width: 76px;
    min-height: 48px;
  }
}

</style>
