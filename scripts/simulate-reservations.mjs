#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const BASE_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
const EXPECTED_PROJECT_REF = (process.env.BARBER_STAGING_PROJECT_REF || "").trim();
const SCENARIO = process.argv.includes("--distinct") ? "distinct" : "contention";
const rl = createInterface({ input: stdin, output: stdout });

function stop(message) {
  console.error("\nERROR: " + message);
  rl.close();
  process.exit(1);
}
function digits(value) {
  return String(value || "").replace(/\D/g, "");
}
function normalizeMexicanPhone(value) {
  const d = digits(value);
  if (d.length === 10) return "+52" + d;
  if (d.length === 12 && d.startsWith("52")) return "+" + d;
  if (d.length === 13 && d.startsWith("521")) return "+52" + d.slice(3);
  throw new Error("Usa un teléfono mexicano de 10 dígitos (o con lada +52).");
}
function phoneKey(value) {
  const d = digits(value);
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith("52")) return d.slice(2);
  if (d.length === 13 && d.startsWith("521")) return d.slice(3);
  return d;
}
function maskPhone(value) {
  const p = phoneKey(value);
  return "***" + p.slice(-4);
}
function localDateTimeToIso(value) {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!match) throw new Error("Usa formato AAAA-MM-DD HH:mm.");
  const [, year, month, day, hour, minute] = match;
  const h = Number(hour), m = Number(minute);
  if (m !== 0 && m !== 30) throw new Error("La hora debe terminar en :00 o :30.");
  if (h < 10 || h > 20) throw new Error("La cita debe comenzar entre 10:00 y 20:30.");
  const y = Number(year), mo = Number(month), dy = Number(day);
  const calendarDate = new Date(Date.UTC(y, mo - 1, dy));
  if (calendarDate.getUTCFullYear() !== y || calendarDate.getUTCMonth() !== mo - 1 || calendarDate.getUTCDate() !== dy) {
    throw new Error("La fecha del calendario no existe.");
  }
  const iso = new Date(year + "-" + month + "-" + day + "T" + hour + ":" + minute + ":00-06:00");
  if (Number.isNaN(iso.getTime())) throw new Error("La fecha no es válida.");
  if (iso.getTime() <= Date.now()) throw new Error("La fecha/hora debe estar en el futuro.");
  return iso.toISOString();
}
async function api(path, options = {}) {
  const response = await fetch(BASE_URL + path, {
    ...options,
    headers: { apikey: ANON_KEY, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { response, body };
}
function errorText(body) {
  if (!body) return "Respuesta vacía";
  if (typeof body === "string") return body.slice(0, 240);
  return String(body.message || body.error_description || body.error || JSON.stringify(body)).slice(0, 240);
}
async function promptPhoneAndOtp(index) {
  const rawPhone = await rl.question("Teléfono del cliente de prueba " + index + " (10 dígitos): ");
  let phone;
  try { phone = normalizeMexicanPhone(rawPhone); } catch (error) { stop(error.message); }
  const sent = await api("/auth/v1/otp", {
    method: "POST",
    body: JSON.stringify({ phone, create_user: true }),
  });
  if (!sent.response.ok) stop("No se pudo enviar OTP a " + maskPhone(phone) + ": " + errorText(sent.body));
  const code = await rl.question("Código SMS recibido por " + maskPhone(phone) + ": ");
  const verified = await api("/auth/v1/verify", {
    method: "POST",
    body: JSON.stringify({ phone, token: code.trim(), type: "sms" }),
  });
  if (!verified.response.ok || !verified.body?.access_token || !verified.body?.user?.phone_confirmed_at) {
    stop("OTP no verificado para " + maskPhone(phone) + ": " + errorText(verified.body));
  }
  if (phoneKey(verified.body.user.phone) !== phoneKey(phone)) stop("El teléfono devuelto por Supabase no coincide.");
  return { phone, accessToken: verified.body.access_token, index };
}
async function createBooking(client, service, iso) {
  const payload = {
    p_full_name: "SIMULACION BARBER CATS Cliente " + String(client.index).padStart(2, "0"),
    p_phone: phoneKey(client.phone),
    p_service_id: service.id,
    p_start_at: iso,
    p_marketing_opt_in: false,
    p_promo_id: null,
    p_whatsapp_service_opt_in: false,
  };
  const result = await api("/rest/v1/rpc/create_public_booking", {
    method: "POST",
    headers: { Authorization: "Bearer " + client.accessToken },
    body: JSON.stringify(payload),
  });
  return {
    index: client.index,
    phone: maskPhone(client.phone),
    ok: result.response.ok,
    status: result.response.status,
    body: result.body,
  };
}
async function main() {
  if (!BASE_URL || !ANON_KEY || !EXPECTED_PROJECT_REF) {
    stop("Configura VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY y BARBER_STAGING_PROJECT_REF en .env.");
  }
  let url;
  try { url = new URL(BASE_URL); } catch { stop("VITE_SUPABASE_URL no es una URL válida."); }
  if (url.protocol !== "https:" || url.hostname !== (EXPECTED_PROJECT_REF + ".supabase.co")) {
    stop("El host no coincide con BARBER_STAGING_PROJECT_REF. Sólo se acepta el proyecto STAGING declarado.");
  }
  console.log("\nBARBER CATS — SIMULADOR DE RESERVAS (" + SCENARIO + ")");
  console.log("Proyecto validado: " + EXPECTED_PROJECT_REF + ".supabase.co");
  console.log("Crea usuarios OTP y citas reales en el proyecto configurado. Nunca uses producción.");
  const confirmation = await rl.question("Escribe exactamente SIMULAR EN STAGING para continuar: ");
  if (confirmation.trim() !== "SIMULAR EN STAGING") stop("Confirmación no válida. No se hizo ninguna reserva.");

  const count = Number(await rl.question("¿Cuántos clientes simultáneos? (2-10): "));
  if (!Number.isInteger(count) || count < 2 || count > 10) stop("El número de clientes debe estar entre 2 y 10.");

  const clients = [];
  for (let i = 1; i <= count; i++) clients.push(await promptPhoneAndOtp(i));
  if (new Set(clients.map(c => phoneKey(c.phone))).size !== clients.length) stop("Cada cliente debe usar un teléfono diferente.");

  const serviceList = await api("/rest/v1/services?select=id,name,price,duration_minutes,active&active=eq.true&order=name.asc", {
    method: "GET",
    headers: { Authorization: "Bearer " + ANON_KEY },
  });
  if (!serviceList.response.ok || !Array.isArray(serviceList.body) || serviceList.body.length === 0) {
    stop("No se pudo leer el catálogo activo. Ejecuta las migraciones y registra servicios.");
  }
  console.log("\nServicios disponibles:");
  serviceList.body.forEach((s, i) => console.log((i + 1) + ". " + s.name + " — $" + s.price + " — " + s.duration_minutes + " min"));
  const selection = Number(await rl.question("Elige el número de servicio: "));
  if (!Number.isInteger(selection) || selection < 1 || selection > serviceList.body.length) stop("Selección de servicio inválida.");
  const service = serviceList.body[selection - 1];
  const duration = Number(service.duration_minutes);
  if (!Number.isFinite(duration) || duration < 10 || duration > 240) stop("Duración del servicio inválida.");

  const firstLocal = await rl.question("Fecha/hora inicial en hora de Puebla, AAAA-MM-DD HH:mm: ");
  let firstIso;
  try { firstIso = localDateTimeToIso(firstLocal); } catch (error) { stop(error.message); }
  const date = firstLocal.trim().slice(0, 10);
  const times = [firstIso];
  if (SCENARIO === "contention") {
    for (let i = 1; i < count; i++) times.push(firstIso);
  } else {
    for (let i = 1; i < count; i++) {
      const local = await rl.question("Fecha/hora para cliente " + (i + 1) + " (AAAA-MM-DD HH:mm): ");
      try {
        if (local.trim().slice(0, 10) !== date) stop("Todas las citas de esta simulación deben ser del mismo día.");
        times.push(localDateTimeToIso(local));
      } catch (error) { stop(error.message); }
    }
  }

  const intervals = times.map(t => ({ start: new Date(t).getTime(), end: new Date(t).getTime() + duration * 60_000 }));
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      if (SCENARIO === "distinct" && intervals[i].start < intervals[j].end && intervals[i].end > intervals[j].start) {
        stop("Las horas elegidas para la simulación se empalman.");
      }
    }
  }
  const busy = await api("/rest/v1/rpc/get_booked_slots", {
    method: "POST",
    headers: { Authorization: "Bearer " + ANON_KEY },
    body: JSON.stringify({ p_date: date }),
  });
  if (!busy.response.ok || !Array.isArray(busy.body)) stop("No se pudo consultar disponibilidad: " + errorText(busy.body));
  for (const slot of intervals) {
    if (busy.body.some(item => item.status !== "cancelled" && slot.start < new Date(item.end_at).getTime() && slot.end > new Date(item.start_at).getTime())) {
      stop("Uno de los intervalos ya está ocupado. Elige otro horario libre.");
    }
  }

  const anonymous = await api("/rest/v1/rpc/create_public_booking", {
    method: "POST",
    headers: { Authorization: "Bearer " + ANON_KEY },
    body: JSON.stringify({
      p_full_name: "SIMULACION BARBER CATS SIN OTP",
      p_phone: phoneKey(clients[0].phone),
      p_service_id: service.id,
      p_start_at: firstIso,
      p_marketing_opt_in: false,
      p_promo_id: null,
      p_whatsapp_service_opt_in: false,
    }),
  });
  if (anonymous.response.ok) stop("FALLO DE SEGURIDAD: la reserva anónima fue aceptada.");
  console.log("\n✓ Prueba de seguridad: la reserva sin sesión OTP fue rechazada.");

  console.log("\nLanzando " + count + " solicitudes en paralelo...");
  const results = await Promise.all(clients.map((client, i) => createBooking(client, service, times[i])));
  results.forEach(r => console.log((r.ok ? "✓" : "·") + " Cliente " + r.index + " (" + r.phone + "): " +
    (r.ok ? "reservado — ID " + (r.body?.appointment?.id || "sin ID") : "rechazado HTTP " + r.status + " — " + errorText(r.body))));
  const successes = results.filter(r => r.ok);
  const expected = SCENARIO === "contention" ? 1 : count;
  if (successes.length !== expected) {
    console.error("\nFALLO: se esperaban " + expected + " reservas y se obtuvieron " + successes.length + ".");
    process.exitCode = 1;
    return;
  }

  const after = await api("/rest/v1/rpc/get_booked_slots", {
    method: "POST",
    headers: { Authorization: "Bearer " + ANON_KEY },
    body: JSON.stringify({ p_date: date }),
  });
  if (!after.response.ok || !Array.isArray(after.body)) {
    console.error("\nNo se pudo verificar disponibilidad después de reservar.");
    process.exitCode = 1;
    return;
  }
  for (const success of successes) {
    const wanted = new Date(times[success.index - 1]).getTime();
    if (!after.body.some(item => item.status !== "cancelled" && new Date(item.start_at).getTime() === wanted)) {
      console.error("\nUna cita aceptada no aparece en la disponibilidad consultada.");
      process.exitCode = 1;
      return;
    }
  }
  console.log("\nRESULTADO: APROBADO");
  console.log("Solicitudes autenticadas: " + count);
  console.log("Reservas creadas: " + successes.length);
  console.log("Disponibilidad verificada después del envío.");
  console.log("Los datos quedan guardados en STAGING. Limpia sólo el prefijo SIMULACION BARBER CATS con el SQL documentado.");
}
main().catch(error => {
  console.error("\nError: " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}).finally(() => rl.close());
