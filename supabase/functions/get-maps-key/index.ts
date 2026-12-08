// get-maps-key: entrega la clave de Google Maps y busca lugares con Google, con LÍMITE DIARIO
// para no salir de la capa gratuita de Google.
//
//   GET ?accion=carga
//       Reserva 1 carga de mapa (cada mapa de Google que se crea en la página cuenta 1).
//       → { ok: true, key }  o  { ok: false } si ya no hay cupo hoy.
//   GET ?accion=buscar&q=texto[&pais=ec|todos][&lat=..&lng=..]
//       Busca un lugar con Google Places (máx. 5 resultados) y cuenta 1 búsqueda.
//       → { ok: true, lugares: [{ nombre, direccion, lat, lng }] }  o  { ok: false } sin cupo.
//
// Límites por día (hora de Ecuador): 100 cargas y 50 búsquedas en total; por conexión 20 cargas
// y 15 búsquedas, para que una sola persona no gaste el cupo de todos. Sin cupo, la web usa
// OpenStreetMap, que es gratis. Los contadores están en las tablas maps_uso / maps_uso_ip.
//
// La clave está en el secreto GOOGLE_MAPS_API_KEY (no en el código). La protección real contra
// el abuso de la clave se configura en Google Cloud: restricción por sitio web y cuotas por día.

const ORIGINS = ['https://evcarga.github.io'];
const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const KEY = Deno.env.get('GOOGLE_MAPS_API_KEY') || '';
const MAX = { carga: Number(Deno.env.get('MAPS_MAX_CARGAS') || 100), busqueda: Number(Deno.env.get('MAPS_MAX_BUSQUEDAS') || 50) };
const MAX_IP = { carga: 20, busqueda: 15 };
const BOT = /bot|crawl|spider|slurp|lighthouse|headless|inspectiontool|pagespeed|preview|facebookexternalhit|whatsapp/i;

// Zona preferida para las búsquedas: Ecuador, o Ecuador + Colombia
const ZONAS: Record<string, unknown> = {
  ec: { rectangle: { low: { latitude: -5.1, longitude: -81.2 }, high: { latitude: 1.7, longitude: -75.1 } } },
  todos: { rectangle: { low: { latitude: -5.1, longitude: -81.9 }, high: { latitude: 12.6, longitude: -66.8 } } },
};

// Búsquedas repetidas: se responden desde memoria y no gastan cupo
const cache = new Map<string, { t: number; lugares: unknown[] }>();
const CACHE_MS = 12 * 3600_000;

async function hashIp(ip: string) {
  const dia = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${dia}|${URL_}`));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function reservar(tipo: 'carga' | 'busqueda', ip: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/maps_reservar`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_tipo: tipo, p_ip: await hashIp(ip), p_max: MAX[tipo], p_max_ip: MAX_IP[tipo] }),
  });
  if (!r.ok) { console.error('maps_reservar', r.status, (await r.text()).slice(0, 200)); return false; }
  return (await r.json()) === true;
}

async function buscarGoogle(q: string, pais: string, lat: number, lng: number) {
  const bias = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { circle: { center: { latitude: lat, longitude: lng }, radius: 50000 } }
    : ZONAS[pais] || ZONAS.ec;
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': KEY,
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location',
      Referer: 'https://evcarga.github.io/', // por si la clave está restringida al sitio web
    },
    body: JSON.stringify({ textQuery: q, languageCode: 'es', regionCode: 'EC', maxResultCount: 5, locationBias: bias }),
  });
  if (!r.ok) throw new Error(`Places ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const d = await r.json();
  return (d.places || [])
    .filter((p: any) => p.location)
    .map((p: any) => ({
      nombre: p.displayName?.text || '',
      direccion: p.formattedAddress || '',
      lat: p.location.latitude,
      lng: p.location.longitude,
    }));
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') || '';
  if (!ORIGINS.includes(origin)) return new Response('Origen no permitido', { status: 403 });
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const reply = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers });
  if (req.method !== 'GET') return reply({ ok: false, error: 'Método no permitido' }, 405);
  if (!KEY) return reply({ ok: false, error: 'Falta la clave de Google Maps' });
  if (BOT.test(req.headers.get('user-agent') || '')) return reply({ ok: false, motivo: 'bot' });

  const p = new URL(req.url).searchParams;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('cf-connecting-ip') || '?';

  try {
    if (p.get('accion') === 'carga') {
      return reply((await reservar('carga', ip)) ? { ok: true, key: KEY } : { ok: false, motivo: 'limite' });
    }

    if (p.get('accion') === 'buscar') {
      const q = (p.get('q') || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      if (q.length < 2) return reply({ ok: false, error: 'Escribe qué buscar' }, 400);
      const pais = p.get('pais') === 'todos' ? 'todos' : 'ec';
      const lat = parseFloat(p.get('lat') || ''), lng = parseFloat(p.get('lng') || '');
      // La zona aproximada (~50 km) es parte de la clave: "Supermaxi" en Quito no es lo mismo que en Guayaquil
      const zona = Number.isFinite(lat) && Number.isFinite(lng) ? `${Math.round(lat * 2) / 2},${Math.round(lng * 2) / 2}` : '';
      const ck = `${pais}|${zona}|${q.toLowerCase()}`;
      const hit = cache.get(ck);
      if (hit && Date.now() - hit.t < CACHE_MS) return reply({ ok: true, lugares: hit.lugares, cache: true });
      if (!(await reservar('busqueda', ip))) return reply({ ok: false, motivo: 'limite' });
      const lugares = await buscarGoogle(q, pais, lat, lng);
      if (cache.size > 300) cache.delete(cache.keys().next().value!);
      cache.set(ck, { t: Date.now(), lugares });
      return reply({ ok: true, lugares });
    }

    return reply({ ok: false, error: 'Acción no válida' }, 400);
  } catch (e) {
    console.error(e);
    return reply({ ok: false, error: 'No se pudo completar' }, 502);
  }
});
