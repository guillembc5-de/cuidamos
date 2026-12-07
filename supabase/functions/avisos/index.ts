// @ts-nocheck  (Deno en Supabase; JS sencillo)
// Cuidamos · Edge Function «avisos»
// GET  → devuelve la clave pública VAPID (la app la necesita para suscribirse).
// POST → (lo llama pg_cron cada minuto) busca tomas que tocan ahora y no están marcadas, y avisa a la familia.
// Desplegar sin «Verify JWT»: no expone datos, y repetir la llamada no duplica avisos.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } });
const APP_URL = 'https://guillembc5-de.github.io/cuidamos/';
const WINDOW_MIN = 15; // sólo avisa de tomas de los últimos 15 minutos (nada de avalanchas atrasadas)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' };

/* ---- LÓGICA PURA (probada en test/avisos.test.js) ---- */
// Fecha y hora local "AAAA-MM-DD" y "HH:MM" en una zona horaria
function localNow(now, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
const toMin = hm => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);
// items: filas {kind,id,data} de una familia. Devuelve las tomas pendientes que acaban de tocar.
function dueDoses(items, now, tz, windowMin) {
  const { date, hm } = localNow(now, tz), nowM = toMin(hm);
  const given = new Set(items.filter(i => i.kind === 'dose' && i.data).map(i => i.id));
  const out = [];
  for (const it of items) {
    if (it.kind !== 'med' || !it.data || it.data.active === false) continue;
    for (const t of it.data.times || []) {
      const diff = nowM - toMin(t);
      if (diff < 0 || diff >= windowMin) continue;
      const key = `${date}|${it.id}|${t}`;
      if (!given.has(key)) out.push({ key, time: t, name: it.data.name, dose: it.data.dose || '' });
    }
  }
  return out;
}
/* ---- FIN LÓGICA PURA ---- */

async function keys() {
  const { data } = await db.from('push_keys').select('public_key,private_key').eq('id', 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  await db.from('push_keys').upsert({ id: 1, public_key: k.publicKey, private_key: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
  const { data: again } = await db.from('push_keys').select('public_key,private_key').eq('id', 1).single();
  return again;
}

async function run() {
  const k = await keys();
  webpush.setVapidDetails(APP_URL, k.public_key, k.private_key);
  const { data: subs } = await db.from('push_subs').select('*');
  const byFamily = new Map();
  for (const s of subs || []) (byFamily.get(s.family_id) || byFamily.set(s.family_id, []).get(s.family_id)).push(s);
  let sent = 0;
  const now = new Date();
  for (const [fam, fsubs] of byFamily) {
    const { data: items } = await db.from('items').select('kind,id,data')
      .eq('family_id', fam).eq('deleted', false).in('kind', ['settings', 'med', 'dose']);
    const patient = items?.find(i => i.kind === 'settings' && i.id === 'main')?.data?.patient || 'tu familiar';
    for (const tz of new Set(fsubs.map(s => s.tz))) {
      for (const d of dueDoses(items || [], now, tz, WINDOW_MIN)) {
        // Reservar el aviso: si ya estaba, otra ejecución lo mandó
        const { error } = await db.from('push_sent').insert({ family_id: fam, key: tz + '|' + d.key });
        if (error) continue;
        const payload = JSON.stringify({ title: `Toca la medicación de ${patient}`, body: `${d.name}${d.dose ? ' · ' + d.dose : ''} (${d.time})`,
          tag: d.key, url: APP_URL });
        for (const s of fsubs.filter(x => x.tz === tz)) {
          try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 }); sent++; }
          catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await db.from('push_subs').delete().eq('endpoint', s.endpoint); else console.error(e.statusCode, e.body); }
        }
      }
    }
  }
  await db.from('push_sent').delete().lt('sent_at', new Date(Date.now() - 3 * 864e5).toISOString());
  return { families: byFamily.size, sent };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const body = req.method === 'GET' ? { publicKey: (await keys()).public_key } : await run();
    return new Response(JSON.stringify(body), { headers: { ...CORS, 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } });
  }
});
