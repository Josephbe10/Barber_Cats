<script setup lang="ts">
import LoyaltyCard from '../components/LoyaltyCard.vue'
</script>

<template>
  <section class="loyalty-page">
    <header class="page-header">
      <span class="eyebrow">PROGRAMA DE LEALTAD · THE BARBER CATS</span>
      <h1>Tu Tarjeta de Fidelidad Digital</h1>
      <p>
        Por seguridad, la consulta de sellos y citas solo con el número de
        teléfono está desactivada durante las simulaciones. Conocer un número
        no comprueba la identidad de su titular.
      </p>
      <p>
        Tu tarjeta se sigue registrando al agendar y el administrador puede
        revisar tus sellos en el local. La consulta personal se habilitará
        cuando exista verificación de identidad.
      </p>
    </header>

    <LoyaltyCard :visits-count="0" :is-empty-state="true" />

    <router-link to="/reservar" class="btn-primary">
      Agendar una cita
    </router-link>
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
