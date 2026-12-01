/*
 * YELO song-request endpoint for Cloudflare Workers.
 *
 * Required Worker secrets/variables:
 *   EITA_BOT_TOKEN  = the regenerated Eitaa bot token (set as a Secret)
 *   EITA_CHAT_ID    = the destination group/chat ID
 *   ALLOWED_ORIGIN  = https://mhmahdavi1391.github.io
 *
 * Deploy this Worker, then replace SONG_REQUEST_ENDPOINT in script.js with:
 *   https://<your-worker>.<your-subdomain>.workers.dev/song-request
 */
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

function json(data, status, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.ALLOWED_ORIGIN || "https://mhmahdavi1391.github.io";
    const cors = origin === allowedOrigin ? {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    } : {};

    if (request.method === "OPTIONS") {
      if (!origin || origin !== allowedOrigin) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }
    if (origin !== allowedOrigin) return json({ success: false, error: "Origin not allowed." }, 403, cors);
    if (new URL(request.url).pathname !== "/song-request") return json({ success: false, error: "Not found." }, 404, cors);
    if (request.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405, cors);
    if (!env.EITA_BOT_TOKEN || !env.EITA_CHAT_ID) return json({ success: false, error: "The request service is not configured." }, 503, cors);

    let data;
    try { data = await request.json(); }
    catch (_) { return json({ success: false, error: "Invalid request." }, 400, cors); }

    if (typeof data.website === "string" && data.website.trim()) return json({ success: true }, 200, cors);
    const song = typeof data.song === "string" ? data.song.trim() : "";
    const artist = typeof data.artist === "string" ? data.artist.trim() : "";
    if (!song || !artist || song.length > 120 || artist.length > 100) {
      return json({ success: false, error: "Please provide a valid song and artist name." }, 400, cors);
    }

    const message = "🎵 YELO — Song Request\n\nSong: " + song + "\nArtist: " + artist + "\nSource: YELO website";
    const endpoint = "https://eitaayar.ir/api/" + encodeURIComponent(env.EITA_BOT_TOKEN) +
      "/sendMessage?chat_id=" + encodeURIComponent(env.EITA_CHAT_ID) +
      "&text=" + encodeURIComponent(message);

    try {
      const upstream = await fetch(endpoint, { method: "GET" });
      const responseText = await upstream.text();
      let upstreamData = null;
      try { upstreamData = JSON.parse(responseText); } catch (_) {}
      if (!upstream.ok || (upstreamData && upstreamData.ok === false)) {
        return json({ success: false, error: "Eitaa could not accept the request." }, 502, cors);
      }
      return json({ success: true }, 200, cors);
    } catch (_) {
      return json({ success: false, error: "Could not reach Eitaa. Please try again." }, 502, cors);
    }
  }
};
