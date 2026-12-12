<script setup lang="ts">
import { computed } from 'vue'
import { formatPhoneDisplay } from '../services/barberService'

const props = withDefaults(
  defineProps<{
    customerName?: string
    customerPhone?: string
    visitsCount: number
    completedCards?: number | null
    facialAvailable?: boolean
    freeCutAvailable?: boolean
    isEmptyState?: boolean
  }>(),
  {
    customerName: 'Tu Tarjeta Digital',
    customerPhone: '',
    facialAvailable: false,
    freeCutAvailable: false,
    completedCards: null,
    isEmptyState: false,
  }
)

const totalStamps = 10

const progressPercent = computed(() =>
  Math.min(100, Math.round((props.visitsCount / totalStamps) * 100))
)

const nextRewardText = computed(() => {
  if (props.isEmptyState) {
    return 'Abre tu enlace privado o escanea tu código QR para consultar tus sellos'
  }
  if (props.freeCutAvailable) return '¡Tienes 1 Corte Gratis listo para canjear!'
  if (props.facialAvailable) return '¡Tienes 1 Facial Gratis listo para canjear!'
  if (props.visitsCount === 0) {
    return (props.completedCards ?? 0) > 0
      ? 'Tu tarjeta anterior se completó: esta es tu nueva tarjeta, ¡a por el primer sello!'
      : 'Agenda y completa tu primera visita para ganar tu primer sello'
  }
  if (props.visitsCount < 5) {
    const left = 5 - props.visitsCount
    return `Te ${left === 1 ? 'falta 1 visita' : `faltan ${left} visitas`} para tu Facial Gratis`
  }
  const leftCut = 10 - props.visitsCount
  return `Te ${leftCut === 1 ? 'falta 1 visita' : `faltan ${leftCut} visitas`} para tu Corte Gratis`
})
</script>

<template>
  <article class="vip-card">
    <div class="barber-pole-bar" />

    <div class="vip-inner">
      <header class="vip-header">
        <div class="vip-brand">
          <img
            src="/barber-cats-logo.png"
            alt="Logo The Barber Cats"
            class="vip-logo"
          />
          <div>
            <span class="vip-kicker">THE BARBER CATS · CLUB VIP</span>
            <h2>Tarjeta de Fidelidad</h2>
            <p class="owner-line">
              {{ customerName }}
              <span v-if="customerPhone"> · {{ formatPhoneDisplay(customerPhone) }}</span>
              <span v-if="isEmptyState" class="preview-pill">Sin consultar</span>
            </p>
          </div>
        </div>

        <div class="stamps-counter">
          <strong>{{ visitsCount }}</strong>
          <span>/ {{ totalStamps }} sellos</span>
        </div>
      </header>

      <div v-if="!isEmptyState" class="cycle-row">
        <span class="cycle-chip">
          Tarjeta actual: <strong>{{ visitsCount }}/{{ totalStamps }}</strong>
        </span>
        <span v-if="completedCards !== null" class="cycle-chip gold">
          ★ Tarjetas completadas: <strong>{{ completedCards }}</strong>
        </span>
      </div>

      <div class="progress-wrap">
        <div class="progress-track">
          <div class="progress-fill" :style="{ width: `${progressPercent}%` }" />
        </div>
        <span class="progress-caption">{{ nextRewardText }}</span>
      </div>

      <div v-if="facialAvailable || freeCutAvailable" class="rewards-row">
        <div v-if="facialAvailable" class="reward-alert teal">
          ✦ <strong>FACIAL GRATIS DESBLOQUEADO</strong> · Muéstralo en recepción en tu cita
        </div>
        <div v-if="freeCutAvailable" class="reward-alert red">
          ★ <strong>CORTE GRATIS DESBLOQUEADO</strong> · Premio de 10.ª visita disponible
        </div>
      </div>

      <div class="stamps-grid">
        <div
          v-for="stamp in totalStamps"
          :key="stamp"
          class="stamp-slot"
          :class="{
            filled: stamp <= visitsCount,
            milestone: stamp === 5 || stamp === 10,
            unlocked5: stamp === 5 && facialAvailable,
            unlocked10: stamp === 10 && freeCutAvailable,
          }"
        >
          <div class="stamp-circle">
            <img
              v-if="stamp <= visitsCount"
              src="/barber-cats-logo.png"
              alt="Sello"
              class="stamp-cat"
            />
            <span v-else class="stamp-num">{{ stamp }}</span>
          </div>

          <span v-if="stamp === 5" class="stamp-tag reward5">Facial Gratis</span>
          <span v-else-if="stamp === 10" class="stamp-tag reward10">Corte Gratis</span>
          <span v-else class="stamp-tag">Visita {{ stamp }}</span>
        </div>
      </div>
    </div>

    <div class="barber-pole-bar" />
  </article>
</template>

<style scoped>
.vip-card {
  position: relative;
  border-radius: 22px;
  overflow: hidden;
  border: 1px solid var(--border-strong);
  background:
    radial-gradient(circle at 90% 15%, rgba(217, 56, 41, 0.14), transparent 40%),
    radial-gradient(circle at 10% 85%, rgba(43, 123, 145, 0.16), transparent 42%),
    linear-gradient(145deg, #17181f 0%, #0e0f13 100%);
  box-shadow: 0 24px 55px rgba(0, 0, 0, 0.55);
}

.vip-inner {
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.vip-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

.vip-brand {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.vip-logo {
  width: 68px;
  height: 68px;
  border-radius: 50%;
  border: 2px solid var(--cream);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  flex-shrink: 0;
}

.vip-kicker {
  display: block;
  font-size: 0.7rem;
  font-weight: 800;
  letter-spacing: 0.15em;
  color: var(--cream);
}

.vip-brand h2 {
  margin: 0.1rem 0;
  font-size: 1.45rem;
  color: var(--text-strong);
}

.owner-line {
  margin: 0;
  font-size: 0.88rem;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.preview-pill {
  font-size: 0.7rem;
  padding: 0.12rem 0.5rem;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  color: var(--cream);
}

.stamps-counter {
  padding: 0.55rem 1rem;
  border-radius: 14px;
  border: 1px solid var(--cream);
  background: rgba(243, 213, 165, 0.12);
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
}

.stamps-counter strong {
  font-size: 1.65rem;
  line-height: 1;
  color: var(--cream);
}

.stamps-counter span {
  font-size: 0.82rem;
  color: var(--text-muted);
}

.cycle-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.85rem;
}

.cycle-chip {
  padding: 0.35rem 0.7rem;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: rgba(255, 255, 255, 0.04);
  font-size: 0.82rem;
  color: var(--text-muted);
}

.cycle-chip strong {
  color: var(--cream);
}

.cycle-chip.gold {
  border-color: rgba(212, 175, 55, 0.65);
  background: rgba(212, 175, 55, 0.12);
  color: #f3d98b;
}

.progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.progress-track {
  height: 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--teal), var(--cream), var(--red));
  transition: width 0.4s ease;
}

.progress-caption {
  font-size: 0.85rem;
  color: var(--cream);
  font-weight: 600;
}

.rewards-row {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.reward-alert {
  padding: 0.72rem 0.95rem;
  border-radius: 12px;
  font-size: 0.86rem;
}

.reward-alert.teal {
  background: var(--teal-soft);
  border: 1px solid rgba(43, 123, 145, 0.65);
  color: #b8ecf8;
}

.reward-alert.red {
  background: var(--red-soft);
  border: 1px solid rgba(217, 56, 41, 0.65);
  color: #ffd1cc;
}

.stamps-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 0.75rem;
}

@media (max-width: 640px) {
  .stamps-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.stamp-slot {
  border-radius: 16px;
  border: 1px solid var(--border);
  background: rgba(11, 11, 14, 0.72);
  padding: 0.85rem 0.5rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.45rem;
  transition: transform 0.2s, border-color 0.2s;
}

.stamp-slot:hover {
  transform: translateY(-2px);
}

.stamp-slot.filled {
  border-color: var(--cream);
  background: rgba(243, 213, 165, 0.11);
}

.stamp-slot.milestone {
  border-style: dashed;
  border-color: var(--border-strong);
}

.stamp-slot.unlocked5 {
  border-style: solid;
  border-color: var(--teal);
  background: var(--teal-soft);
}

.stamp-slot.unlocked10 {
  border-style: solid;
  border-color: var(--red);
  background: var(--red-soft);
}

.stamp-circle {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  display: grid;
  place-items: center;
  background: var(--surface-2);
  overflow: hidden;
}

.stamp-slot.filled .stamp-circle {
  border: 2px solid var(--cream);
  box-shadow: 0 0 14px rgba(243, 213, 165, 0.35);
}

.stamp-cat {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.stamp-num {
  font-weight: 800;
  color: var(--text-muted);
}

.stamp-tag {
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  text-align: center;
}

.stamp-tag.reward5 {
  color: #7cd3ea;
}

.stamp-tag.reward10 {
  color: #ff8e84;
}

@media (max-width: 640px) {
  .vip-inner {
    padding: 1rem;
    gap: 1rem;
  }

  .vip-header {
    flex-direction: column;
    align-items: stretch;
  }

  .vip-brand {
    gap: 0.75rem;
  }

  .vip-logo {
    width: 54px;
    height: 54px;
  }

  .vip-brand h2 {
    font-size: 1.25rem;
  }

  .stamps-counter {
    align-self: flex-start;
  }

  .stamps-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.55rem;
  }

  .stamp-slot {
    padding: 0.65rem 0.35rem;
  }

  .stamp-circle {
    width: 42px;
    height: 42px;
  }
}

</style>
