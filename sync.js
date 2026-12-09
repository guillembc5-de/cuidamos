/* Cuidamos · sincronización con Supabase
 *
 * El estado de la app (S) se traduce a "items": un registro por cosa (kind + id + data).
 * Cada vez que la app guarda, se compara con la última foto (base) y los cambios van a una
 * cola (pending) que se sube en cuanto hay conexión. Lo que llega de otros móviles se mezcla
 * por registro: gana el último que escribe, y lo que tengo pendiente de subir gana a lo remoto.
 */
(function (root) {
  'use strict';

  /* ---------- Traducción estado ⇄ items (funciones puras) ---------- */
  const LIST_KINDS = { member: 'members', med: 'meds', appt: 'appts', expense: 'expenses', log: 'log' };
  const LOCAL_KEYS = ['me', 'notified', 'setup'];

  function toItems(S) {
    const out = {};
    const put = (kind, id, data) => { out[kind + ':' + id] = { kind, id, data }; };
    if (S.patient) put('settings', 'main', { patient: S.patient });
    // Instrucciones para quien cuida: registro aparte, así una versión vieja de la app no las pisa
    if (S.instructions) put('settings', 'instructions', { text: S.instructions });
    for (const [kind, key] of Object.entries(LIST_KINDS)) {
      for (const o of S[key] || []) { const { id, ...data } = o; put(kind, id, data); }
    }
    for (const [date, map] of Object.entries(S.doses || {})) {
      for (const [k, v] of Object.entries(map || {})) if (v) put('dose', date + '|' + k, v);
    }
    for (const [date, map] of Object.entries(S.shifts || {})) {
      for (const part of ['m', 't']) if (map && map[part]) put('shift', date + '|' + part, { m: map[part] });
    }
    return out;
  }

  // items: { key: { kind, id, data, created_at? } } → parte compartida del estado
  function fromItems(items) {
    const S = { patient: '', instructions: '', members: [], meds: [], appts: [], expenses: [], log: [], doses: {}, shifts: {} };
    const order = (a, b) => (a._c || '').localeCompare(b._c || '') || a.id.localeCompare(b.id);
    const lists = { members: [], meds: [], appts: [], expenses: [], log: [] };
    for (const it of Object.values(items)) {
      const { kind, id, data } = it;
      if (!data) continue;
      if (kind === 'settings' && id === 'main') S.patient = data.patient || '';
      else if (kind === 'settings' && id === 'instructions') S.instructions = data.text || '';
      else if (LIST_KINDS[kind]) lists[LIST_KINDS[kind]].push({ id, ...data, _c: it.created_at || '￿' });
      else if (kind === 'dose') {
        const [date, medId, time] = id.split('|');
        (S.doses[date] = S.doses[date] || {})[medId + '|' + time] = data;
      } else if (kind === 'shift') {
        const [date, part] = id.split('|');
        (S.shifts[date] = S.shifts[date] || {})[part] = data.m;
      }
    }
    for (const [key, arr] of Object.entries(lists)) {
      arr.sort(order);
      S[key] = arr.map(({ _c, ...o }) => o);
    }
    S.log.sort((a, b) => b.ts - a.ts);
    return S;
  }

  // Cambios entre dos fotos: { key: {kind,id,data} | {kind,id,deleted:true} }
  function diff(base, cur) {
    const ch = {};
    for (const [k, it] of Object.entries(cur)) if (JSON.stringify(base[k]?.data) !== JSON.stringify(it.data)) ch[k] = it;
    for (const [k, it] of Object.entries(base)) if (!cur[k]) ch[k] = { kind: it.kind, id: it.id, deleted: true };
    return ch;
  }

  // Lo del servidor + lo que tengo pendiente de subir (lo pendiente gana)
  function merge(server, pending) {
    const m = { ...server };
    for (const [k, p] of Object.entries(pending)) {
      if (p.deleted) delete m[k];
      else m[k] = { ...p, created_at: server[k]?.created_at };
    }
    return m;
  }

  /* ---------- Plan Familia (pura) ----------
   * enforce: si es false, todo es gratis (fase de pruebas).
   * trialStart: cuándo se creó la familia (o se empezó a usar en este móvil).
   * sub: fila de public.subscriptions o null.
   * Devuelve { pro, reason: 'pruebas'|'pagado'|'prueba'|'caducado', daysLeft, until } */
  const PAID = ['active', 'trialing', 'past_due'];
  function planState({ enforce, trialDays = 14, trialStart, sub, now = Date.now() }) {
    if (!enforce) return { pro: true, reason: 'pruebas' };
    const end = sub && sub.current_period_end ? Date.parse(sub.current_period_end) : 0;
    if (sub && (PAID.includes(sub.status) || end > now)) return { pro: true, reason: 'pagado', until: sub.current_period_end, status: sub.status, cancel: !!sub.cancel_at_period_end };
    const start = trialStart ? Date.parse(trialStart) : now;
    const left = Math.ceil((start + trialDays * 864e5 - now) / 864e5);
    if (left > 0) return { pro: true, reason: 'prueba', daysLeft: left };
    return { pro: false, reason: 'caducado', daysLeft: 0 };
  }

  /* ---------- Motor de sincronización ---------- */
  const LS = 'cuidamos:sync:v1';
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem(LS, JSON.stringify(v)); } catch {} },
  };

  function createSync({ config, getState, setShared, onStatus }) {
    let sb = null, channel = null, user = null;
    let st = Object.assign({ familyId: null, code: null, server: {}, pending: {}, base: {} }, store.get());
    let flushing = false, flushAgain = false, status = 'off';
    const enabled = !!(config && config.url && config.anonKey);

    const persist = () => store.set(st);
    const setStatus = s => { status = s; onStatus && onStatus(s); };

    async function client() {
      if (sb) return sb;
      const createClient = config.createClient || (await import('https://esm.sh/@supabase/supabase-js@2')).createClient;
      sb = createClient(config.url, config.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
      sb.auth.onAuthStateChange((_e, session) => { user = session?.user || null; });
      return sb;
    }

    // Reconstruye el estado compartido a partir de servidor + pendiente
    function rebuild() {
      const shared = fromItems(merge(st.server, st.pending));
      setShared(shared);
      st.base = toItems(getState());
      persist();
    }

    // La app ha guardado: apuntar cambios y subirlos
    function onLocalSave() {
      if (!st.familyId) return;
      const cur = toItems(getState());
      const ch = diff(st.base, cur);
      if (!Object.keys(ch).length) return;
      Object.assign(st.pending, ch);
      st.base = cur;
      persist();
      flush();
    }

    async function flush() {
      if (!st.familyId || !Object.keys(st.pending).length) return;
      if (flushing) { flushAgain = true; return; }
      flushing = true;
      try {
        const c = await client();
        const batch = Object.entries(st.pending);
        const rows = batch.map(([, p]) => ({ family_id: st.familyId, kind: p.kind, id: p.id,
          data: p.deleted ? null : p.data, deleted: !!p.deleted }));
        setStatus('subiendo');
        const { data, error } = await c.from('items').upsert(rows).select('kind,id,data,deleted,created_at');
        if (error) throw error;
        for (const [k, p] of batch) if (st.pending[k] === p) delete st.pending[k];
        for (const r of data || []) applyRow(r, false);
        persist();
        setStatus('ok');
      } catch (e) {
        console.warn('Cuidamos: no se pudo subir', e);
        setStatus(navigator.onLine === false ? 'sin conexión' : 'error');
      } finally {
        flushing = false;
        if (flushAgain) { flushAgain = false; flush(); }
      }
    }

    // Guarda una fila del servidor en el mapa local. Devuelve true si cambió algo.
    function applyRow(r, fromRemote = true) {
      const k = r.kind + ':' + r.id;
      if (r.deleted) { if (!(k in st.server)) return false; delete st.server[k]; }
      else {
        const prev = st.server[k];
        if (prev && JSON.stringify(prev.data) === JSON.stringify(r.data)) { prev.created_at = r.created_at; return false; }
        st.server[k] = { kind: r.kind, id: r.id, data: r.data, created_at: r.created_at };
      }
      return fromRemote && !(k in st.pending);
    }

    async function pullAll() {
      const c = await client();
      const server = {};
      let from = 0;
      for (;;) {
        const { data, error } = await c.from('items').select('kind,id,data,deleted,created_at')
          .eq('family_id', st.familyId).eq('deleted', false).order('created_at').range(from, from + 999);
        if (error) throw error;
        for (const r of data) server[r.kind + ':' + r.id] = { kind: r.kind, id: r.id, data: r.data, created_at: r.created_at };
        if (data.length < 1000) break;
        from += 1000;
      }
      st.server = server;
    }

    function subscribe() {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel('family-' + st.familyId)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: 'family_id=eq.' + st.familyId },
          payload => { if (payload.new && applyRow(payload.new)) rebuild(); else persist(); })
        .subscribe(s => { if (s === 'SUBSCRIBED') { setStatus('ok'); resync(); } });
    }

    // Vuelve a bajar todo (tras reconectar) por si se perdió algún aviso
    async function resync() {
      try { await pullAll(); rebuild(); flush(); } catch (e) { console.warn(e); }
    }

    // Al abrir la app
    async function start() {
      if (!enabled) return setStatus('off');
      const c = await client();
      const { data } = await c.auth.getSession();
      user = data.session?.user || null;
      if (!user) { st.familyId = null; persist(); return setStatus('sin sesión'); }
      if (!st.familyId) {
        // Recién entrado con el enlace del email: ¿ya pertenece a una familia?
        try {
          const { data: fams } = await c.from('families').select('id,code').limit(1);
          if (fams && fams.length) { await attach(fams[0], !!config.uploadLocalOnLogin?.()); return; }
        } catch (e) { console.warn(e); }
        return setStatus('sin familia');
      }
      try { await pullAll(); rebuild(); flush(); subscribe(); }
      catch (e) { console.warn(e); setStatus('sin conexión'); }
    }

    // Entrar o crear familia. uploadLocal: subir lo que ya había en este móvil
    async function attach(fam, uploadLocal) {
      st.familyId = fam.id; st.code = fam.code; st.pending = {}; st.base = {};
      await pullAll();
      if (uploadLocal) {
        const local = toItems(getState());
        // Sólo se sube lo que no exista ya en la familia
        for (const [k, it] of Object.entries(local)) if (!st.server[k]) st.pending[k] = it;
      }
      rebuild();
      await flush();
      subscribe();
    }

    const api = {
      enabled, toItems, fromItems,
      get status() { return status; },
      get user() { return user; },
      get code() { return st.code; },
      get familyId() { return st.familyId; },
      get pendingCount() { return Object.keys(st.pending).length; },
      start, onLocalSave, flush,
      async sendCode(email) {
        const c = await client();
        // El email trae un enlace que vuelve a esta misma app (y, si la plantilla lo incluye, un código)
        const here = typeof location !== 'undefined' && /^https?:/.test(location.protocol) ? location.origin + location.pathname : undefined;
        const { error } = await c.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: here } });
        if (error) throw error;
      },
      async verifyCode(email, token, uploadLocal) {
        const c = await client();
        const { data, error } = await c.auth.verifyOtp({ email, token, type: 'email' });
        if (error) throw error;
        user = data.user;
        // ¿Ya era de alguna familia? (p. ej. entra desde un móvil nuevo)
        const { data: fams } = await c.from('families').select('id,code').limit(1);
        if (fams && fams.length) { await attach(fams[0], !!uploadLocal); return 'joined'; }
        setStatus('sin familia');
        return 'nofamily';
      },
      async createFamily() {
        const c = await client();
        const { data, error } = await c.rpc('create_family');
        if (error) throw error;
        await attach(data, true);
      },
      async joinFamily(code, keepLocal) {
        const c = await client();
        const { data, error } = await c.rpc('join_family', { p_code: code });
        if (error) throw error;
        await attach(data, keepLocal);
      },
      // Borra de verdad todo lo de la familia en el servidor (queda vacío para todos) y sale
      async wipeFamily() {
        if (!st.familyId) return;
        for (const [k, it] of Object.entries(merge(st.server, st.pending))) st.pending[k] = { kind: it.kind, id: it.id, deleted: true };
        persist();
        for (let i = 0; i < 5 && Object.keys(st.pending).length; i++) {
          await flush();
          if (Object.keys(st.pending).length) await new Promise(r => setTimeout(r, 400));
        }
        if (Object.keys(st.pending).length) throw new Error('No se pudo borrar todo: revisa la conexión y vuelve a intentarlo');
        const c = await client();
        const { error } = await c.rpc('leave_family', { f: st.familyId });
        if (error) console.warn(error);
        await api.signOut();
      },
      // Borra la cuenta (email incluido) en el servidor. Lo de la familia sigue para los demás.
      async deleteAccount() {
        const c = await client();
        // Subir antes lo pendiente: que los demás no pierdan lo último que apuntó
        if (st.familyId) await flush();
        const { error } = await c.rpc('delete_my_account');
        if (error) throw error;
        try { await api.signOut(); } catch (e) {
          // La sesión ya no existe en el servidor: limpiar igualmente este móvil
          st = { familyId: null, code: null, server: {}, pending: {}, base: {} }; persist(); user = null; setStatus('sin sesión');
        }
      },
      // Plan: cuándo se creó la familia y su suscripción (si la hay)
      async loadPlan() {
        if (!st.familyId) return null;
        const c = await client();
        const [f, s] = await Promise.all([
          c.from('families').select('created_at').eq('id', st.familyId).maybeSingle(),
          c.from('subscriptions').select('status,plan,current_period_end,cancel_at_period_end').eq('family_id', st.familyId).maybeSingle(),
        ]);
        if (f.error) throw f.error;
        return { familyCreatedAt: f.data?.created_at || null, sub: s.error ? null : s.data || null };
      },
      // Avisos push: guardar o quitar la suscripción de este móvil
      async savePush(sub, memberId) {
        if (!st.familyId) return;
        const c = await client(), j = sub.toJSON();
        const tz = (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) || 'Europe/Madrid';
        const { error } = await c.from('push_subs').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
          family_id: st.familyId, member_id: memberId || null, tz });
        if (error) throw error;
      },
      async removePush(endpoint) {
        const c = await client();
        await c.from('push_subs').delete().eq('endpoint', endpoint);
      },
      async signOut() {
        const c = await client();
        if (config.beforeSignOut) { try { await config.beforeSignOut(); } catch (e) { console.warn(e); } }
        if (channel) c.removeChannel(channel);
        channel = null;
        await c.auth.signOut();
        st = { familyId: null, code: null, server: {}, pending: {}, base: {} };
        persist();
        user = null;
        setStatus('sin sesión');
      },
    };
    if (enabled) {
      addEventListener('online', () => flush());
      setInterval(() => flush(), 60000);
    }
    return api;
  }

  const mod = { toItems, fromItems, diff, merge, createSync, planState, LOCAL_KEYS };
  if (typeof module !== 'undefined') module.exports = mod; else root.CuidamosSync = mod;
})(typeof window !== 'undefined' ? window : globalThis);
