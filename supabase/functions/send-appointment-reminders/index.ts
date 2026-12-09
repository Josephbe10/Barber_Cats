import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const META_WHATSAPP_TOKEN = Deno.env.get("META_WHATSAPP_TOKEN") || "";
const META_PHONE_NUMBER_ID = Deno.env.get("META_PHONE_NUMBER_ID") || "";
const REMINDER_TEMPLATE_NAME = Deno.env.get("REMINDER_TEMPLATE_NAME") || "recordatorio_cita";
const WEBHOOK_SHARED_SECRET = Deno.env.get("WEBHOOK_SHARED_SECRET") || "";

function formatMexicoDateTime(isoString: string): { dateLabel: string; timeLabel: string } {
  const date = new Date(isoString);
  return {
    dateLabel: new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Mexico_City",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(date),
    timeLabel: new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Mexico_City",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(date),
  };
}

function toMetaPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length === 10) return `52${digits}`;
  if (digits.startsWith("521") && digits.length === 13) {
    return `52${digits.slice(3)}`;
  }
  return digits;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return Response.json({ ok: false, error: "Método no permitido." }, { status: 405 });
  }

  if (!WEBHOOK_SHARED_SECRET) {
    return Response.json(
      { ok: false, error: "Falta WEBHOOK_SHARED_SECRET en Supabase Secrets." },
      { status: 500 },
    );
  }

  const providedSecret = req.headers.get("x-webhook-secret") || "";
  if (!timingSafeEqual(providedSecret, WEBHOOK_SHARED_SECRET)) {
    return Response.json({ ok: false, error: "No autorizado" }, { status: 401 });
  }

  if (!META_WHATSAPP_TOKEN || !META_PHONE_NUMBER_ID) {
    return Response.json(
      { ok: false, error: "Configura META_WHATSAPP_TOKEN y META_PHONE_NUMBER_ID." },
      { status: 503 },
    );
  }

  try {
    const now = Date.now();
    const windowStart = new Date(now + 55 * 60_000).toISOString();
    const windowEnd = new Date(now + 65 * 60_000).toISOString();
    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: appointments, error } = await supabaseAdmin
      .from("appointments")
      .select("id, start_at, reminder_sent, customer:customers(full_name, phone, marketing_opt_in), service:services(name)")
      .eq("status", "confirmed")
      .eq("reminder_sent", false)
      .gte("start_at", windowStart)
      .lte("start_at", windowEnd)
      .order("start_at", { ascending: true });

    if (error) throw error;

    let sent = 0;
    let skipped = 0;
    const failures: string[] = [];
    for (const appointment of appointments ?? []) {
      const customer = Array.isArray(appointment.customer)
        ? appointment.customer[0]
        : appointment.customer;
      const service = Array.isArray(appointment.service)
        ? appointment.service[0]
        : appointment.service;
      if (!customer?.phone) {
        failures.push(`${appointment.id}: falta teléfono del cliente`);
        continue;
      }
      if (!customer.marketing_opt_in) {
        skipped += 1;
        continue;
      }

      const { dateLabel, timeLabel } = formatMexicoDateTime(appointment.start_at);
      const response = await fetch(
        `https://graph.facebook.com/v21.0/${META_PHONE_NUMBER_ID}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: toMetaPhone(customer.phone),
            type: "template",
            template: {
              name: REMINDER_TEMPLATE_NAME,
              language: { code: "es_MX" },
              components: [
                {
                  type: "body",
                  parameters: [
                    { type: "text", text: customer.full_name || "Cliente" },
                    { type: "text", text: service?.name || "Servicio de barbería" },
                    { type: "text", text: dateLabel },
                    { type: "text", text: timeLabel },
                  ],
                },
              ],
            },
          }),
        },
      );
      const responseBody = await response.json();
      if (!response.ok) {
        failures.push(`${appointment.id}: ${JSON.stringify(responseBody)}`);
        continue;
      }

      const { error: updateError } = await supabaseAdmin
        .from("appointments")
        .update({ reminder_sent: true })
        .eq("id", appointment.id)
        .eq("reminder_sent", false);
      if (updateError) {
        failures.push(`${appointment.id}: enviado, pero no se pudo marcar el recordatorio`);
        continue;
      }
      sent += 1;
    }

    return Response.json({ ok: failures.length === 0, sent, skipped, failures });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Error interno." },
      { status: 500 },
    );
  }
});