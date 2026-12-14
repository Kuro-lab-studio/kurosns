// KURO SNS production backend connection settings.
(() => {
  const host = String(window.location.hostname || "").toLowerCase();
  const secondaryHost = host === "kuro2.cc.cd";
  const apiOrigin = "https://api.kurosns.cc.cd";
  const apiBase = secondaryHost ? window.location.origin + "/api" : apiOrigin + "/api";
  // Both public domains use the same KURO SNS Worker as the Supabase gateway.
  // This keeps auth, push subscriptions and Edge Functions off the retired KUROLAB proxy.
  const supabaseProxyBase = secondaryHost ? apiBase + "/supabase-proxy" : apiOrigin + "/api/supabase-proxy";
  window.KURO_SNS_CONFIG = Object.freeze({
    apiBase,
    supabaseUrl: secondaryHost ? window.location.origin : apiOrigin,
    supabaseProxyBase,
    supabaseAnonKey: "kuro-sns-cloudflare-proxy"
  });
})();
