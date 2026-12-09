<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

interface TurnstileApi {
  render: (container: HTMLElement, options: {
    sitekey: string
    action?: string
    theme?: 'light' | 'dark' | 'auto'
    callback: (token: string) => void
    'expired-callback'?: () => void
    'error-callback'?: () => void
  }) => string
  reset: (widgetId?: string) => void
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const props = withDefaults(defineProps<{
  modelValue: string
  action?: string
}>(), {
  action: 'barber_booking',
})

const emit = defineEmits<{
  'update:modelValue': [token: string]
}>()

const mountEl = ref<HTMLElement | null>(null)
const loadError = ref('')
const siteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim()
let widgetId: string | null = null
let mounted = false

let turnstileLoader: Promise<void> | null = null

function ensureTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve()
  if (turnstileLoader) return turnstileLoader

  turnstileLoader = new Promise<void>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>('script[data-barber-turnstile]')
    if (!script) {
      script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.dataset.barberTurnstile = 'true'
    }
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => reject(new Error('No se pudo cargar la verificación anti-bots.')), { once: true })
    if (!script.isConnected) document.head.appendChild(script)
  })
  return turnstileLoader
}

onMounted(async () => {
  mounted = true
  if (!siteKey) {
    loadError.value = 'Falta configurar VITE_TURNSTILE_SITE_KEY.'
    return
  }
  try {
    await ensureTurnstileScript()
    if (!mounted || !mountEl.value || !window.turnstile) return
    widgetId = window.turnstile.render(mountEl.value, {
      sitekey: siteKey,
      action: props.action,
      theme: 'dark',
      callback: (token: string) => {
        emit('update:modelValue', token)
        loadError.value = ''
      },
      'expired-callback': () => emit('update:modelValue', ''),
      'error-callback': () => {
        emit('update:modelValue', '')
        loadError.value = 'No se pudo validar el reto. Intenta nuevamente.'
      },
    })
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : 'No se pudo cargar Turnstile.'
  }
})

watch(() => props.modelValue, (next, previous) => {
  if (!next && previous && widgetId && window.turnstile) {
    window.turnstile.reset(widgetId)
  }
})

onBeforeUnmount(() => {
  mounted = false
  if (widgetId && window.turnstile) window.turnstile.remove(widgetId)
  widgetId = null
})
</script>

<template>
  <div class="turnstile-control" aria-label="Verificación anti-bots">
    <div ref="mountEl"></div>
    <p v-if="loadError" class="turnstile-error">{{ loadError }}</p>
    <p v-else-if="!modelValue" class="turnstile-hint">Completa la verificación para continuar.</p>
    <p v-else class="turnstile-ok">Verificación completada.</p>
  </div>
</template>

<style scoped>
.turnstile-control {
  display: grid;
  gap: 0.35rem;
  justify-items: start;
  margin: 0.75rem 0;
  min-height: 72px;
}
.turnstile-hint,
.turnstile-ok,
.turnstile-error {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.4;
}
.turnstile-hint { color: var(--text-muted, #a7a7a7); }
.turnstile-ok { color: var(--success, #65c58b); }
.turnstile-error { color: var(--danger, #df7777); }
</style>
