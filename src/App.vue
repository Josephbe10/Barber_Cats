<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BookingChatbot from './components/BookingChatbot.vue'
import {
  fetchActivePromotions,
  formatDateLong,
  subscribeToPromotionsChanges,
  type PromotionItem,
} from './services/barberService'

const route = useRoute()
const router = useRouter()
const botDrawerOpen = ref(false)
const activePromos = ref<PromotionItem[]>([])
const dismissedPromoId = ref<string | null>(null)
let unsubscribePromos: (() => void) | null = null

const isAdminPortal = computed(() => route.meta.portal === 'admin')

const visiblePromo = computed(() => {
  if (isAdminPortal.value) return null
  const first = activePromos.value[0] ?? null
  if (!first || first.id === dismissedPromoId.value) return null
  return first
})

const clientLinks = [
  { to: '/reservar', label: 'Agendar Cita' },
  { to: '/tarjeta', label: 'Tarjeta de Fidelidad' },
]

async function refreshPromotions() {
  const { promotions } = await fetchActivePromotions()
  activePromos.value = promotions
}

function goReserveFromPromo() {
  const promoId = visiblePromo.value?.id
  void router.push({
    path: '/reservar',
    query: promoId ? { promo: promoId } : undefined,
  })
}

onMounted(async () => {
  await refreshPromotions()
  unsubscribePromos = subscribeToPromotionsChanges(() => {
    void refreshPromotions()
  })
})

onUnmounted(() => {
  unsubscribePromos?.()
})
</script>

<template>
  <div class="app-shell">
    <div class="barber-pole-bar" />

    <!-- ENCABEZADO EXCLUSIVO DEL CLIENTE (sin acceso al panel admin) -->
    <header v-if="!isAdminPortal" class="topbar">
      <div class="topbar-inner">
        <router-link to="/reservar" class="brand">
          <img
            src="/barber-cats-logo.png"
            alt="The Barber Cats"
            class="brand-logo"
          />
          <div class="brand-text">
            <strong>The Barber Cats</strong>
            <small>Estilo &amp; Fidelidad · 10:00 AM – 9:00 PM</small>
          </div>
        </router-link>

        <nav class="nav" aria-label="Navegación de clientes">
          <router-link
            v-for="link in clientLinks"
            :key="link.to"
            :to="link.to"
            class="nav-link"
            active-class="is-active"
          >
            {{ link.label }}
          </router-link>

          <button
            type="button"
            class="bot-nav-btn"
            @click="botDrawerOpen = true"
          >
            💬 Asistente Bot
          </button>
        </nav>
      </div>
    </header>

    <!-- ENCABEZADO EXCLUSIVO DEL ADMINISTRADOR -->
    <header v-else class="topbar admin-topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img
            src="/barber-cats-logo.png"
            alt="The Barber Cats"
            class="brand-logo"
          />
          <div class="brand-text">
            <div class="admin-title-row">
              <strong>The Barber Cats</strong>
              <span class="admin-badge">MODO ADMINISTRADOR</span>
            </div>
            <small>Dashboard de Gestión y Control del Negocio</small>
          </div>
        </div>

        <router-link to="/reservar" class="nav-link">
          ← Ver apartado de cliente
        </router-link>
      </div>
    </header>

    <!-- Alerta de promoción del día para clientes -->
    <div v-if="visiblePromo" class="promo-alert-bar">
      <div class="promo-alert-inner">
        <div class="promo-alert-text">
          <span class="promo-pill">PROMO DEL DÍA</span>
          <strong>{{ visiblePromo.title }}</strong>
          <span>{{ visiblePromo.message }}</span>
          <span v-if="visiblePromo.promo_price !== null" class="promo-price">
            ${{ visiblePromo.promo_price }}
          </span>
          <span v-if="visiblePromo.promo_date" class="promo-date">
            ({{ formatDateLong(visiblePromo.promo_date) }})
          </span>
        </div>
        <div class="promo-alert-actions">
          <button
            type="button"
            class="promo-cta"
            @click="goReserveFromPromo"
          >
            Aprovechar
          </button>
          <button
            type="button"
            class="promo-close"
            aria-label="Cerrar alerta"
            @click="dismissedPromoId = visiblePromo.id"
          >
            ✕
          </button>
        </div>
      </div>
    </div>

    <main class="main-content">
      <router-view />
    </main>

    <footer class="footer">
      <span v-if="!isAdminPortal">
        The Barber Cats · Reservaciones en línea y Club de Fidelidad
      </span>
      <span v-else>
        The Barber Cats · Portal Administrativo Privado conectado a Supabase
      </span>
    </footer>

    <!-- Botón flotante del Chatbot en apartado cliente -->
    <button
      v-if="!isAdminPortal && !botDrawerOpen"
      type="button"
      class="floating-bot-btn"
      aria-label="Abrir chatbot de citas"
      @click="botDrawerOpen = true"
    >
      <img src="/barber-cats-logo.png" alt="" class="floating-bot-avatar" />
      <span>Agendar con Bot</span>
    </button>

    <!-- Drawer modal del Chatbot -->
    <div
      v-if="!isAdminPortal && botDrawerOpen"
      class="bot-drawer-backdrop"
      @click.self="botDrawerOpen = false"
    >
      <div class="bot-drawer-panel">
        <BookingChatbot :embedded="false" @close="botDrawerOpen = false" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  background: rgba(11, 11, 14, 0.88);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border);
}

.admin-topbar {
  border-bottom-color: rgba(217, 56, 41, 0.4);
}

.topbar-inner {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0.8rem 1.25rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.8rem;
}

.brand-logo {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: 2px solid var(--cream);
  object-fit: cover;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.45);
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.brand-text strong {
  font-size: 1.08rem;
  color: var(--text-strong);
  letter-spacing: 0.02em;
}

.brand-text small {
  font-size: 0.74rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--cream);
}

.admin-title-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
}

.admin-badge {
  font-size: 0.66rem;
  font-weight: 800;
  letter-spacing: 0.09em;
  padding: 0.16rem 0.5rem;
  border-radius: 999px;
  background: var(--red-soft);
  border: 1px solid rgba(217, 56, 41, 0.55);
  color: #ffb4ad;
}

.nav {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.nav-link {
  padding: 0.55rem 0.95rem;
  border-radius: 10px;
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--text-muted);
  border: 1px solid transparent;
  transition: color 0.2s, border-color 0.2s, background-color 0.2s;
}

.nav-link:hover {
  color: var(--text-strong);
  background: rgba(243, 213, 165, 0.08);
}

.nav-link.is-active {
  color: #111216;
  background: linear-gradient(135deg, var(--cream), var(--gold));
  border-color: var(--cream);
}

.bot-nav-btn {
  padding: 0.55rem 0.95rem;
  border-radius: 10px;
  font-size: 0.88rem;
  font-weight: 700;
  color: var(--cream);
  border: 1px solid var(--teal);
  background: var(--teal-soft);
  cursor: pointer;
  transition: transform 0.15s, background-color 0.2s;
}

.bot-nav-btn:hover {
  transform: translateY(-1px);
  background: rgba(43, 123, 145, 0.34);
}

.promo-alert-bar {
  background: linear-gradient(90deg, rgba(217, 56, 41, 0.22), rgba(43, 123, 145, 0.22));
  border-bottom: 1px solid rgba(243, 213, 165, 0.32);
}

.promo-alert-inner {
  max-width: 1120px;
  margin: 0 auto;
  padding: 0.65rem 1.25rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  flex-wrap: wrap;
}

.promo-alert-text {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
  font-size: 0.88rem;
}

.promo-pill {
  font-size: 0.68rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  background: var(--red);
  color: #fff;
}

.promo-price {
  font-weight: 800;
  color: var(--cream);
}

.promo-date {
  color: var(--text-muted);
  text-transform: capitalize;
}

.promo-alert-actions {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.promo-cta {
  padding: 0.35rem 0.8rem;
  border-radius: 999px;
  border: 1px solid var(--cream);
  background: var(--cream);
  color: #111216;
  font-weight: 800;
  font-size: 0.78rem;
  cursor: pointer;
}

.promo-close {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.9rem;
}

.main-content {
  flex: 1;
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 1.75rem 1.25rem 4rem;
}

.footer {
  border-top: 1px solid var(--border);
  padding: 1.1rem 1.25rem;
  text-align: center;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.floating-bot-btn {
  position: fixed;
  right: 1.25rem;
  bottom: 1.25rem;
  z-index: 40;
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 1rem 0.55rem 0.55rem;
  border-radius: 999px;
  border: 2px solid var(--cream);
  background: linear-gradient(135deg, #1b1c24, #101116);
  color: var(--cream);
  font-weight: 800;
  font-size: 0.9rem;
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.65);
  cursor: pointer;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.floating-bot-btn:hover {
  transform: translateY(-3px);
  box-shadow: 0 18px 36px rgba(243, 213, 165, 0.22);
}

.floating-bot-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid var(--cream);
}

.bot-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(5, 5, 8, 0.72);
  backdrop-filter: blur(6px);
  display: flex;
  justify-content: flex-end;
  padding: 1rem;
}

.bot-drawer-panel {
  width: min(460px, 100%);
  height: 100%;
}

@media (max-width: 640px) {
  .app-shell {
    min-height: 100dvh;
  }

  .topbar-inner {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.35rem;
    padding: 0.4rem 0.75rem;
  }

  .brand {
    gap: 0.6rem;
    min-width: 0;
    min-height: 44px;
  }

  .brand-logo {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
  }

  .brand-text {
    min-width: 0;
  }

  .brand-text strong {
    font-size: 1rem;
    white-space: nowrap;
  }

  .brand-text small {
    font-size: 0.62rem;
    letter-spacing: 0.05em;
    white-space: nowrap;
  }

  .nav {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.4rem;
  }

  .nav-link,
  .bot-nav-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0.45rem 0.3rem;
    font-size: 0.78rem;
    line-height: 1.2;
    text-align: center;
  }

  .admin-topbar .topbar-inner {
    gap: 0.45rem;
  }

  .admin-topbar .brand-text small {
    display: none;
  }

  .admin-badge {
    font-size: 0.58rem;
    padding: 0.14rem 0.42rem;
  }

  .promo-alert-inner {
    padding: 0.6rem 0.75rem;
    gap: 0.55rem;
  }

  .promo-alert-actions {
    margin-left: auto;
  }

  .promo-cta {
    min-height: 44px;
    padding: 0.55rem 0.9rem;
  }

  .promo-close {
    min-width: 44px;
    min-height: 44px;
  }

  .main-content {
    padding: 1rem 0.75rem calc(6.75rem + env(safe-area-inset-bottom, 0px));
  }

  .footer {
    padding: 1rem 0.75rem calc(6rem + env(safe-area-inset-bottom, 0px));
  }

  .floating-bot-btn {
    right: max(0.75rem, env(safe-area-inset-right, 0px));
    bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
    min-height: 52px;
    gap: 0.5rem;
    padding: 0.45rem 0.9rem 0.45rem 0.45rem;
    font-size: 0.86rem;
  }

  .floating-bot-avatar {
    width: 34px;
    height: 34px;
  }

  .bot-drawer-backdrop {
    padding: 0;
  }

  .bot-drawer-panel {
    width: 100%;
    height: 100dvh;
  }
}

@media (max-width: 380px) {
  .brand-logo {
    width: 34px;
    height: 34px;
  }

  .brand-text strong {
    font-size: 0.94rem;
  }

  .brand-text small {
    display: none;
  }

  .nav-link,
  .bot-nav-btn {
    font-size: 0.72rem;
    padding-inline: 0.2rem;
  }
}

</style>
