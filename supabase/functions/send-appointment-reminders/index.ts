import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const env = (key: string) => Deno.env.get(key) ?? "";
const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const META_TOKEN = env("META_WHATSAPP_TOKEN");
const PHONE_NUMBER_ID = env("META_PHONE_NUMBER_ID");
const GRAPH_VERSION = env("META_GRAPH_API_VERSION") || "v27.0";
const TEMPLATE_NAME = env("REMINDER_TEMPLATE_NAME") || "recordatorio_cita";
const SHARED_SECRET = env("WEBHOOK_SHARED_SECRET");

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function metaPhone(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.length === 10) return "52" + d;
  if (d.length === 12 && d.startsWith("52")) return d;
  if (d.length === 13 && d.startsWith("521")) return "52" + d.slice(3);
  throw new Error("Teléfono del cliente inválido.");
}
function dateTime(iso: string) {
  const d = new Date(iso);
  return {
    date: new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long" }).format(d),
    time: new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", hour: "numeric", minute: "2-digit", hour12: true }).format(d),
  };
}

serve(async (req) => {
  if (req.method !== "POST") return Response.json({ ok: false, error: "Método no permitido." }, { status: 405 });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !SHARED_SECRET || !META_TOKEN || !PHONE_NUMBER_ID) {
    return Response.json({ ok: false, error: "Faltan secretos o configuración de WhatsApp." }, { status: 503 });
  }
  if (!safeEqual(req.headers.get("x-webhook-secret") ?? "", SHARED_SECRET)) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }

  try {
    const now = Date.now();
    const from = new Date(now + 60_000).toISOString();
    const to = new Date(now + 60 * 60_000).toISOString();
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: appointments, error } = await db.from("appointments")
      .select("id, start_at, reminder_sent, customer:customers(full_name, phone), service:services(name)")
      .eq("status", "confirmed").eq("reminder_sent", false)
      .eq("whatsapp_service_opt_in", true)
      .gte("start_at", from).lte("start_at", to)
      .order("start_at", { ascending: true });
    if (error) throw error;

    let sent = 0;
    let skipped = 0;
    const failures: string[] = [];
    for (const appointment of appointments ?? []) {
      const claimTime = new Date().toISOString();
      const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
      const { data: claim, error: claimError } = await db.from("appointments")
        .update({ reminder_claimed_at: claimTime })
        .eq("id", appointment.id).eq("reminder_sent", false)
        .or("reminder_claimed_at.is.null,reminder_claimed_at.lt." + staleBefore)
        .select("id").maybeSingle();
      if (claimError) { failures.push(appointment.id + ": no se pudo reclamar"); continue; }
      if (!claim) { skipped++; continue; }

      try {
        const { data: current, error: currentError } = await db.from("appointments")
          .select("status, reminder_sent, whatsapp_service_opt_in").eq("id", appointment.id).maybeSingle();
        if (currentError) throw currentError;
        if (!current || current.status !== "confirmed" || current.reminder_sent || !current.whatsapp_service_opt_in) {
          await db.from("appointments").update({ reminder_claimed_at: null }).eq("id", appointment.id);
          skipped++;
          continue;
        }
        const customer = Array.isArray(appointment.customer) ? appointment.customer[0] : appointment.customer;
        const service = Array.isArray(appointment.service) ? appointment.service[0] : appointment.service;
        if (!customer?.phone) throw new Error("Falta teléfono del cliente.");
        const when = dateTime(appointment.start_at);
        const endpoint = "https://graph.facebook.com/" + GRAPH_VERSION + "/" + PHONE_NUMBER_ID + "/messages";
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: "Bearer " + META_TOKEN, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: metaPhone(customer.phone),
            type: "template",
            template: {
              name: TEMPLATE_NAME,
              language: { code: "es_MX" },
              components: [{
                type: "body",
                parameters: [
                  { type: "text", text: customer.full_name || "Cliente" },
                  { type: "text", text: service?.name || "Servicio de barbería" },
                  { type: "text", text: when.date + " a las " + when.time },
                ],
              }],
            },
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(JSON.stringify(body).slice(0, 300));
        const { error: updateError } = await db.from("appointments")
          .update({ reminder_sent: true, reminder_sent_at: new Date().toISOString(), reminder_claimed_at: null })
          .eq("id", appointment.id).eq("reminder_sent", false);
        if (updateError) throw new Error("Meta aceptó el recordatorio, pero no se pudo guardar el estado.");
        sent++;
      } catch (err) {
        await db.from("appointments").update({ reminder_claimed_at: null })
          .eq("id", appointment.id).eq("reminder_sent", false);
        failures.push(appointment.id + ": " + (err instanceof Error ? err.message.slice(0, 220) : "Error al enviar."));
      }
    }
    return Response.json({ ok: failures.length === 0, sent, skipped, failures });
  } catch (err) {
    console.error("send-appointment-reminders failed", err);
    return Response.json({ ok: false, error: "Error interno al enviar recordatorios." }, { status: 500 });
  }
});
