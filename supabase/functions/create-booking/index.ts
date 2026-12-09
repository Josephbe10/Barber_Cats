import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const env = (key: string) => Deno.env.get(key) ?? "";
const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const TURNSTILE_SECRET_KEY = env("TURNSTILE_SECRET_KEY");
const RATE_LIMIT_SECRET = env("BOOKING_RATE_LIMIT_SECRET");
const ALLOWED_ORIGINS = new Set(env("BOOKING_ALLOWED_ORIGINS").split(",").map((v) => v.trim()).filter(Boolean));
const ALLOWED_HOSTNAMES = new Set(env("BOOKING_ALLOWED_HOSTNAMES").split(",").map((v) => v.trim()).filter(Boolean));

const headersFor = (origin: string) => ({
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Vary": "Origin",
});

function json(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), { status, headers: headersFor(origin) });
}

function normaliseMexicanPhone(raw: string): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith("52")) return digits.slice(2);
  if (digits.length === 13 && digits.startsWith("521")) return digits.slice(3);
  throw new Error("Ingresa un número mexicano válido de 10 dígitos.");
}

async function hmacHex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyTurnstile(token: string, remoteIp: string) {
  const body = new URLSearchParams({
    secret: TURNSTILE_SECRET_KEY,
    response: token,
  });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("No se pudo verificar Turnstile.");
  const result = await res.json();
  return result as { success?: boolean; hostname?: string; action?: string; "error-codes"?: string[] };
}

serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return new Response(JSON.stringify({ ok: false, error: "Origen no permitido." }), {
      status: 403,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headersFor(origin) });
  if (req.method !== "POST") return json({ ok: false, error: "Método no permitido." }, 405, origin);

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !TURNSTILE_SECRET_KEY || !RATE_LIMIT_SECRET ||
      ALLOWED_HOSTNAMES.size === 0 || ALLOWED_ORIGINS.size === 0) {
    return json({ ok: false, error: "La reservación segura no está configurada en el servidor." }, 503, origin);
  }

  try {
    const length = Number(req.headers.get("content-length") ?? "0");
    if (length > 12_000) return json({ ok: false, error: "Solicitud demasiado grande." }, 413, origin);
    const payload = await req.json();
    const fullName = String(payload?.fullName ?? "").trim().slice(0, 80);
    const phone = normaliseMexicanPhone(String(payload?.phone ?? ""));
    const serviceId = String(payload?.serviceId ?? "");
    const startAt = String(payload?.startAt ?? "");
    const captchaToken = String(payload?.captchaToken ?? "");
    const promoId = payload?.promoId ? String(payload.promoId) : null;
    const whatsappServiceOptIn = payload?.whatsappServiceOptIn === true;

    if (fullName.length < 2 || !/^[0-9a-f-]{36}$/i.test(serviceId) ||
        !Number.isFinite(Date.parse(startAt)) || !captchaToken) {
      return json({ ok: false, error: "Faltan datos válidos para crear la reservación." }, 400, origin);
    }

    // No confiar en X-Forwarded-For: el cliente puede intentar falsificarlo.
    // Usar sólo cabeceras de IP establecidas por la infraestructura proxy.
    const remoteIp =
      req.headers.get("cf-connecting-ip") ??
      req.headers.get("x-real-ip") ??
      "";

    if (!remoteIp || remoteIp.length > 64 || remoteIp.includes(",") || /\\s/.test(remoteIp)) {
      return json({ ok: false, error: "No se pudo validar el origen de la solicitud. Intenta desde la página oficial." }, 503, origin);
    }

    const challenge = await verifyTurnstile(captchaToken, remoteIp);
    if (!challenge.success || challenge.action !== "barber_booking" ||
        !challenge.hostname || !ALLOWED_HOSTNAMES.has(challenge.hostname)) {
      return json({ ok: false, error: "La verificación de seguridad expiró o no es válida. Intenta nuevamente." }, 403, origin);
    }

    // Se limitan por separado IP y número, almacenando sólo HMACs.
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ipHash = await hmacHex(RATE_LIMIT_SECRET, "ip:" + remoteIp);
    const phoneHash = await hmacHex(RATE_LIMIT_SECRET, "phone:" + phone);
    const [ipLimit, phoneLimit] = await Promise.all([
      db.rpc("consume_booking_rate_limit", { p_rate_key: ipHash, p_max_requests: 12, p_window_seconds: 600 }),
      db.rpc("consume_booking_rate_limit", { p_rate_key: phoneHash, p_max_requests: 4, p_window_seconds: 3600 }),
    ]);
    if (ipLimit.error || phoneLimit.error) {
      console.error("booking rate-limit storage unavailable");
      return json({ ok: false, error: "No se pudo validar el límite de reservaciones. Intenta más tarde." }, 503, origin);
    }
    if (ipLimit.data !== true || phoneLimit.data !== true) {
      return json({ ok: false, error: "Has solicitado demasiadas reservaciones. Intenta más tarde o comunícate con Barber Cats." }, 429, origin);
    }

    const { data, error } = await db.rpc("create_public_booking", {
      p_full_name: fullName,
      p_phone: phone,
      p_service_id: serviceId,
      p_start_at: startAt,
      p_marketing_opt_in: false,
      p_promo_id: promoId,
      p_whatsapp_service_opt_in: whatsappServiceOptIn,
    });
    if (error) {
      const message = error.message || "La reservación no pudo completarse.";
      const conflict = /ocupado|reservado|disponible/i.test(message);
      return json({ ok: false, error: message }, conflict ? 409 : 400, origin);
    }
    if (!data?.appointment?.id || !data?.customer?.phone) {
      return json({ ok: false, error: "El servidor no devolvió una confirmación de cita válida." }, 502, origin);
    }
    return json(data, 200, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error interno.";
    return json({ ok: false, error: message }, 400, origin);
  }
});
