/*!
 * Suplacard forms — tracking.js
 * Portado de lp.suplacard.com (assets/js/tracking.js) para dejar el
 * dataLayer alineado: captura attribution (UTMs + gclid + fbclid),
 * genera click_id persistente por sesion, push a dataLayer en cada
 * conversion (whatsapp_click). GTM consume estos eventos para disparar
 * el Lead de Meta (25867), GA4 y la conversion de Google Ads.
 *
 * Dependencias: ninguna. Vanilla JS. Se ejecuta al cargar (IIFE).
 * Expone API en window.SuplacardTracking.
 */
(function () {
  "use strict";

  window.dataLayer = window.dataLayer || [];

  function setCookie(name, value, days) {
    if (value == null || value === "") return;
    try {
      var expires = new Date();
      expires.setTime(expires.getTime() + days * 86400000);
      document.cookie =
        name + "=" + encodeURIComponent(value) +
        ";expires=" + expires.toUTCString() + ";path=/;samesite=lax";
    } catch (e) {}
  }

  function getCookie(name) {
    try {
      var match = document.cookie.match(
        new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()\[\]\\\/\+^])/g, "\\$1") + "=([^;]*)")
      );
      return match ? decodeURIComponent(match[1]) : null;
    } catch (e) {
      return null;
    }
  }

  // First-touch wins. gclid/fbclid 90d (alineado con Google Ads), UTMs 30d.
  var ATTR_FIELDS = {
    gclid: 90,
    gbraid: 90, // clic de Google Ads en iPhone o apps (sin gclid)
    wbraid: 90,
    ttclid: 90, // clic de TikTok Ads
    epik: 90, // clic de Pinterest Ads
    fbclid: 90,
    utm_source: 30,
    utm_medium: 30,
    utm_campaign: 30,
    utm_term: 30,
    utm_content: 30,
  };

  // De que anuncio viene ESTA visita (tiktok, meta, google o bing). Gana el ultimo anuncio:
  // GTM lo usa para marcarle el lead solo a la plataforma que lo trajo.
  function adsDe(p) {
    var s = (p.get("utm_source") || "").toLowerCase(), m = (p.get("utm_medium") || "").toLowerCase();
    var pago = /cpc|ppc|paid|ads|cpm/.test(m);
    if (p.get("msclkid") || (/bing|microsoft/.test(s) && pago)) return "bing";
    if (p.get("gclid") || p.get("gbraid") || p.get("wbraid") || (/google/.test(s) && pago)) return "google";
    if (p.get("ttclid") || (/tiktok/.test(s) && pago)) return "tiktok";
    if (p.get("epik") || (/pinterest/.test(s) && pago)) return "pinterest";
    // El link de la bio de Instagram trae fbclid pero no es anuncio.
    var organico = /social|organic/.test(m) || p.get("utm_content") === "link_in_bio";
    if (/facebook|instagram|meta|^fb$|^ig$/.test(s) && (pago || (p.get("fbclid") && !organico))) return "meta";
    return "";
  }

  function captureAttribution() {
    var params;
    try {
      params = new URLSearchParams(location.search);
    } catch (e) {
      return;
    }
    for (var key in ATTR_FIELDS) {
      if (!ATTR_FIELDS.hasOwnProperty(key)) continue;
      var val = params.get(key);
      if (val) setCookie("sup_" + key, val, ATTR_FIELDS[key]);
    }
    var ads = adsDe(params);
    if (ads) setCookie("sup_ads", ads, 30);
    if (!getCookie("sup_first_landing")) {
      setCookie("sup_first_landing", location.pathname, 30);
      setCookie("sup_first_ts", new Date().toISOString(), 30);
    }
  }

  function getStoredAttribution() {
    return {
      gclid: getCookie("sup_gclid"),
      gbraid: getCookie("sup_gbraid"),
      wbraid: getCookie("sup_wbraid"),
      ttclid: getCookie("sup_ttclid"),
      epik: getCookie("sup_epik"),
      fbclid: getCookie("sup_fbclid"),
      utm_source: getCookie("sup_utm_source"),
      utm_medium: getCookie("sup_utm_medium"),
      utm_campaign: getCookie("sup_utm_campaign"),
      utm_term: getCookie("sup_utm_term"),
      utm_content: getCookie("sup_utm_content"),
      first_landing: getCookie("sup_first_landing"),
      first_ts: getCookie("sup_first_ts"),
    };
  }

  // Click ID persistente por sesion: varios envios de la misma visita
  // comparten ID (para que Kapso matchee todos los mensajes del lead).
  var CLICK_ID_KEY = "sup_click_id";

  function generateId() {
    return "sup_" + Date.now().toString(36) + "_" + Math.random().toString(36).substring(2, 8);
  }

  function getClickId() {
    try {
      var existing = sessionStorage.getItem(CLICK_ID_KEY);
      if (existing) return existing;
      var id = generateId();
      sessionStorage.setItem(CLICK_ID_KEY, id);
      return id;
    } catch (e) {
      return generateId();
    }
  }

  // Email y telefono del lead para las conversiones mejoradas de Google Ads
  // (user_data). La etiqueta de Google los cifra (SHA-256) antes de mandarlos.
  // Telefono como celular argentino: +54 9 + 10 numeros.
  function userData(email, tel) {
    var r = {}, e = String(email || "").trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) r.email = e.slice(0, 200);
    var t = String(tel || "").replace(/\D/g, "");
    if (/^54/.test(t) && t.length > 10) t = t.slice(2);
    if (/^9/.test(t) && t.length === 11) t = t.slice(1);
    if (/^0/.test(t)) t = t.slice(1);
    if (t.length > 10) t = t.slice(-10);
    if (t.length === 10 && /^15/.test(t)) t = "11" + t.slice(2);
    if (t.length === 10) r.phone_number = "+549" + t;
    return (r.email || r.phone_number) ? r : undefined;
  }

  // Push a dataLayer del evento de conversion. GTM (CE - whatsapp_click)
  // dispara GA4 + Google Ads + Meta Lead. Retorna el click_id para que el
  // caller lo inyecte en el mensaje de WhatsApp.
  function trackWhatsAppClick(opts) {
    opts = opts || {};
    var clickId = getClickId();
    var attr = getStoredAttribution();

    var payload = {
      event: "whatsapp_click",
      wa_click_id: clickId,
      // Misma ref que el mensaje de WhatsApp y la huella (en el cotizador es el
      // codigo SUP-…): GTM la usa como eventID y Meta no duplica el Lead.
      event_id: opts.kwCode || clickId,
      wa_entry_point: opts.entryPoint || "unknown",
      wa_kw_code: opts.kwCode || null,
      wa_cluster: opts.cluster || null,
      wa_keyword: opts.keyword || null,
      wa_phone_provided: !!opts.phone,
      wa_context_provided: !!opts.context,
      wa_page_url: location.pathname + location.search,
      wa_page_path: location.pathname,
      wa_page_title: document.title,
      wa_timestamp: new Date().toISOString(),
      gclid: attr.gclid,
      gbraid: attr.gbraid,
      wbraid: attr.wbraid,
      ttclid: attr.ttclid,
      epik: attr.epik,
      fbclid: attr.fbclid,
      user_data: userData(opts.email, opts.phone),
      utm_source: attr.utm_source,
      utm_medium: attr.utm_medium,
      utm_campaign: attr.utm_campaign,
      utm_term: attr.utm_term,
      utm_content: attr.utm_content,
      first_landing: attr.first_landing,
      first_ts: attr.first_ts,
    };

    // Si el caller va a sacar al usuario de la pagina (wa.me), pasa
    // opts.onDone: GTM lo llama cuando termino de disparar los tags de
    // este evento, asi el Lead de Meta sale antes de navegar.
    if (typeof opts.onDone === "function") {
      payload.eventCallback = opts.onDone;
      payload.eventTimeout = 2000;
    }

    window.dataLayer.push(payload);
    return clickId;
  }

  captureAttribution();

  window.SuplacardTracking = {
    init: captureAttribution,
    getClickId: getClickId,
    getStoredAttribution: getStoredAttribution,
    trackWhatsAppClick: trackWhatsAppClick,
    userData: userData,
    _debug: function () {
      return {
        clickId: getClickId(),
        attribution: getStoredAttribution(),
        dataLayer: window.dataLayer,
      };
    },
  };
})();
