import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const env = (key: string) => Deno.env.get(key) ?? "";
const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const SHARED_SECRET = env("WEBHOOK_SHARED_SECRET");
const META_TOKEN = env("META_WHATSAPP_TOKEN");
const PHONE_NUMBER_ID = env("META_PHONE_NUMBER_ID");
const GRAPH_VERSION = env("META_GRAPH_API_VERSION") || "v27.0";
const TEMPLATE_NAME = env("META_NEW_APPOINTMENT_TEMPLATE") || "nueva_reserva";
const PANEL_URL = env("ADMIN_PANEL_URL");

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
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
  if (d.length >= 11 && d.length <= 15) return d;
  throw new Error("Teléfono destinatario inválido.");
}
function dateTime(iso: string) {
  const d = new Date(iso);
  return {
    date: new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long" }).format(d),
    time: new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", hour: "numeric", minute: "2-digit", hour12: true }).format(d),
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204 });
  if (req.method !== "POST") return response({ ok: false, error: "Método no permitido." }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !SHARED_SECRET || !META_TOKEN || !PHONE_NUMBER_ID || !PANEL_URL) {
    return response({ ok: false, error: "Faltan secretos, ADMIN_PANEL_URL o configuración de WhatsApp Cloud API." }, 503);
  }
  try {
    if (new URL(PANEL_URL).protocol !== "https:") throw new Error("ADMIN_PANEL_URL debe usar HTTPS.");
  } catch {
    return response({ ok: false, error: "ADMIN_PANEL_URL debe ser una URL HTTPS válida." }, 503);
  }
  if (!safeEqual(req.headers.get("x-webhook-secret") ?? "", SHARED_SECRET)) {
    return response({ ok: false, error: "No autorizado." }, 401);
  }

  try {
    const payload = await req.json();
    const record = payload?.record;
    if (!record?.id || !record.customer_id || !record.service_id || !record.start_at) {
      return response({ ok: false, error: "Payload de cita incompleto." }, 400);
    }
    if (record.status !== "confirmed") return response({ ok: true, skipped: "La cita no está confirmada." });

    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const [customerRes, serviceRes, recipientsRes] = await Promise.all([
      db.from("customers").select("full_name, phone").eq("id", record.customer_id).maybeSingle(),
      db.from("services").select("name").eq("id", record.service_id).maybeSingle(),
      db.from("notification_recipients").select("id, label, phone")
        .eq("is_active", true).eq("is_blocked", false).is("deleted_at", null)
        .order("created_at", { ascending: true }),
    ]);
    if (customerRes.error) throw customerRes.error;
    if (serviceRes.error) throw serviceRes.error;
    if (recipientsRes.error) throw recipientsRes.error;
    const recipients = recipientsRes.data ?? [];
    if (!recipients.length) return response({ ok: true, sent: 0, skipped: "No hay destinatarios activos." });

    const who = String(customerRes.data?.full_name ?? "Cliente").slice(0, 80);
    const service = String(serviceRes.data?.name ?? "Servicio").slice(0, 80);
    const price = Number(record.final_price ?? 0).toFixed(2);
    const when = dateTime(record.start_at);
    const endpoint = "https://graph.facebook.com/" + GRAPH_VERSION + "/" + PHONE_NUMBER_ID + "/messages";
    let sent = 0;
    let skipped = 0;
    const failures: Array<{ recipient: string; error: string }> = [];

    for (const recipient of recipients) {
      const key = { appointment_id: record.id, recipient_id: recipient.id };
      const now = new Date().toISOString();
      const stale = new Date(Date.now() - 10 * 60_000).toISOString();
      const { error: insertError } = await db.from("whatsapp_notification_logs").insert({
        ...key, recipient_phone: recipient.phone, status: "processing",
      });

      if (insertError) {
        if (insertError.code !== "23505") {
          failures.push({ recipient: recipient.label, error: "No se pudo registrar el intento." });
          continue;
        }
        const { data: old, error: readError } = await db.from("whatsapp_notification_logs")
          .select("id, status, updated_at").match(key).maybeSingle();
        if (readError || !old) {
          failures.push({ recipient: recipient.label, error: "No se pudo leer la bitácora." });
          continue;
        }
        if (old.status === "sent" || (old.status === "processing" && old.updated_at > stale)) {
          skipped++;
          continue;
        }
        let reclaim = db.from("whatsapp_notification_logs")
          .update({ status: "processing", error_message: null, updated_at: now }).eq("id", old.id);
        reclaim = old.status === "processing" ? reclaim.lt("updated_at", stale) : reclaim.eq("status", "failed");
        const { data: claimed, error: reclaimError } = await reclaim.select("id").maybeSingle();
        if (reclaimError || !claimed) { skipped++; continue; }
      }

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: "Bearer " + META_TOKEN, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: metaPhone(recipient.phone),
            type: "template",
            template: {
              name: TEMPLATE_NAME,
              language: { code: "es_MX" },
              components: [{
                type: "body",
                parameters: [
                  { type: "text", text: who },
                  { type: "text", text: when.date + " a las " + when.time },
                  { type: "text", text: service + " ($" + price + ")" },
                  { type: "text", text: PANEL_URL },
                ],
              }],
            },
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(JSON.stringify(body).slice(0, 400));
        const messageId = body?.messages?.[0]?.id ?? null;
        const { error: logError } = await db.from("whatsapp_notification_logs")
          .update({ status: "sent", provider_message_id: messageId, error_message: null, updated_at: new Date().toISOString() })
          .match(key);
        if (logError) throw new Error("Meta aceptó el mensaje, pero no se guardó su estado.");
        sent++;
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Error del proveedor.";
        await db.from("whatsapp_notification_logs")
          .update({ status: "failed", error_message: reason.slice(0, 500), updated_at: new Date().toISOString() })
          .match(key);
        failures.push({ recipient: recipient.label, error: reason.slice(0, 180) });
      }
    }
    return response({ ok: failures.length === 0, sent, skipped, failed: failures.length, failures });
  } catch (err) {
    console.error("notify-admin-whatsapp failed", err);
    return response({ ok: false, error: "No se pudieron procesar las notificaciones." }, 500);
  }
});
