import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Proveedor: "callmebot" (demo gratis con WhatsApp personal) o "meta" (WhatsApp Business API oficial)
const WHATSAPP_PROVIDER = (Deno.env.get("WHATSAPP_PROVIDER") || "callmebot").toLowerCase();

// Número del administrador: debe definirse únicamente en Supabase Secrets.
const ADMIN_PHONE = Deno.env.get("ADMIN_PHONE") || "";
const WEBHOOK_SHARED_SECRET = Deno.env.get("WEBHOOK_SHARED_SECRET") || "";
const CALLMEBOT_API_KEY = Deno.env.get("CALLMEBOT_API_KEY") || "";

// Variables para cuando migres al WhatsApp Business oficial de la empresa
const META_WHATSAPP_TOKEN = Deno.env.get("META_WHATSAPP_TOKEN") || "";
const META_PHONE_NUMBER_ID = Deno.env.get("META_PHONE_NUMBER_ID") || "";
const META_TEMPLATE_NAME = Deno.env.get("META_TEMPLATE_NAME") || "nueva_reserva";
const ADMIN_PANEL_URL = Deno.env.get("ADMIN_PANEL_URL") || "https://the-barber-cats.vercel.app/admin";

function formatMexicoDateTime(isoString: string): { dateLabel: string; timeLabel: string } {
  const dt = new Date(isoString);
  const dateLabel = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(dt);

  const timeLabel = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(dt);

  return { dateLabel, timeLabel };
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
  try {
    if (req.method === "OPTIONS") {
      return new Response("ok", { status: 200 });
    }

    if (!WEBHOOK_SHARED_SECRET) {
      return new Response(
        JSON.stringify({ ok: false, error: "Falta WEBHOOK_SHARED_SECRET en Supabase Secrets." }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    if (!ADMIN_PHONE) {
      return new Response(
        JSON.stringify({ ok: false, error: "Falta ADMIN_PHONE en Supabase Secrets." }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const providedSecret = req.headers.get("x-webhook-secret") || "";
    if (!timingSafeEqual(providedSecret, WEBHOOK_SHARED_SECRET)) {
      return new Response(
        JSON.stringify({ ok: false, error: "No autorizado" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    const payload = await req.json();
    const record = payload.record;

    if (!record || !record.id) {
      return new Response(JSON.stringify({ ok: false, error: "Payload sin registro de cita" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Solo notificar citas activas recién creadas
    if (record.status === "cancelled") {
      return new Response(JSON.stringify({ ok: true, skipped: "cancelled" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const [{ data: customer }, { data: service }] = await Promise.all([
      supabaseAdmin
        .from("customers")
        .select("full_name, phone")
        .eq("id", record.customer_id)
        .maybeSingle(),
      supabaseAdmin
        .from("services")
        .select("name, duration_minutes")
        .eq("id", record.service_id)
        .maybeSingle(),
    ]);

    const clientName = customer?.full_name || "Cliente nuevo";
    const clientPhone = customer?.phone || "Sin teléfono";
    const serviceName = service?.name || "Servicio de barbería";
    const price = record.final_price ?? 0;
    const { dateLabel, timeLabel } = formatMexicoDateTime(record.start_at);

    // MODO 2: API OFICIAL DE META (Cuando conectes el número real de la empresa)
    if (WHATSAPP_PROVIDER === "meta") {
      if (!META_WHATSAPP_TOKEN || !META_PHONE_NUMBER_ID) {
        throw new Error("Faltan META_WHATSAPP_TOKEN o META_PHONE_NUMBER_ID en Supabase Secrets.");
      }

      const metaRes = await fetch(
        `https://graph.facebook.com/v21.0/${META_PHONE_NUMBER_ID}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: ADMIN_PHONE,
            type: "template",
            template: {
              name: META_TEMPLATE_NAME,
              language: { code: "es_MX" },
              components: [
                {
                  type: "body",
                  parameters: [
                    { type: "text", text: clientName },
                    { type: "text", text: clientPhone },
                    { type: "text", text: `${serviceName} ($${price})` },
                    { type: "text", text: dateLabel },
                    { type: "text", text: timeLabel },
                  ],
                },
              ],
            },
          }),
        }
      );

      const metaData = await metaRes.json();
      return new Response(JSON.stringify({ ok: metaRes.ok, provider: "meta", data: metaData }), {
        status: metaRes.ok ? 200 : 502,
        headers: { "Content-Type": "application/json" },
      });
    }

    // MODO 1: CALLMEBOT (Demo inmediata al WhatsApp personal sin cuenta Business)
    if (!CALLMEBOT_API_KEY) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Falta CALLMEBOT_API_KEY en Supabase Edge Function Secrets.",
        }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const messageText = [
      "🔔 *NUEVA CITA EN THE BARBER CATS* 🐱💈",
      `👤 *Cliente:* ${clientName}`,
      `📱 *WhatsApp:* ${clientPhone}`,
      `✂️ *Servicio:* ${serviceName} ($${price})`,
      `📅 *Fecha:* ${dateLabel}`,
      `⏰ *Hora:* ${timeLabel}`,
      "",
      `👉 Revisar panel: ${ADMIN_PANEL_URL}`,
    ].join("\n");

    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
      ADMIN_PHONE
    )}&text=${encodeURIComponent(messageText)}&apikey=${encodeURIComponent(CALLMEBOT_API_KEY)}`;

    const cmbRes = await fetch(url);
    const cmbBody = await cmbRes.text();

    return new Response(
      JSON.stringify({
        ok: cmbRes.ok,
        provider: "callmebot",
        status: cmbRes.status,
        response: cmbBody,
      }),
      {
        status: cmbRes.ok ? 200 : 502,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : "Error interno en notify-admin-whatsapp",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
