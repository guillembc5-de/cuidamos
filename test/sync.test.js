// Prueba de la sincronización con un Supabase falso en memoria y dos móviles simulados.
// Ejecutar: node test/sync.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'sync.js'), 'utf8');

/* ---------- Supabase falso ---------- */
function fakeServer() {
  const families = [], famUsers = [], items = new Map(), subs = [], deletedUsers = new Set();
  let clock = 0, online = true;
  const ts = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString();
  const isMember = (uid, f) => famUsers.some(x => x.user_id === uid && x.family_id === f);

  function client(email) {
    const uid = 'u-' + email;
    let session = null;
    const net = () => { if (!online) throw new Error('fetch failed'); };
    const query = () => {
      const filters = []; let range = [0, 1e9];
      const q = {
        eq(col, v) { filters.push(r => r[col] === v); return q; },
        order() { return q; },
        range(a, b) { range = [a, b]; return q; },
        limit(n) { range = [0, n - 1]; return q; },
        then(res, rej) {
          try { net(); } catch (e) { return Promise.resolve({ data: null, error: e }).then(res, rej); }
          const rows = [...items.values()].filter(r => isMember(uid, r.family_id) && filters.every(f => f(r)))
            .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(range[0], range[1] + 1).map(r => ({ ...r }));
          return Promise.resolve({ data: rows, error: null }).then(res, rej);
        },
      };
      return q;
    };
    return {
      auth: {
        onAuthStateChange() {},
        async getSession() { return { data: { session } } },
        async signInWithOtp() { net(); return { error: null }; },
        async verifyOtp({ token }) { net(); if (token !== '123456') return { error: new Error('Token has expired or is invalid') };
          session = { user: { id: uid, email } }; return { data: { user: session.user }, error: null }; },
        async signOut() { session = null; },
      },
      from(table) {
        if (table === 'families') return { select: () => ({ limit: async () => ({ data: families.filter(f => isMember(uid, f.id)), error: null }) }) };
        return {
          select: () => query(),
          upsert(rows) {
            return { select: async () => {
              try { net(); } catch (e) { return { data: null, error: e }; }
              const out = [];
              for (const r of rows) {
                if (!isMember(uid, r.family_id)) return { data: null, error: new Error('RLS') };
                const k = [r.family_id, r.kind, r.id].join('/'), prev = items.get(k);
                const row = { ...r, created_at: prev ? prev.created_at : ts(), updated_at: ts() };
                items.set(k, row); out.push({ ...row });
                subs.forEach(s => s.family === r.family_id && setTimeout(() => s.cb({ new: { ...row } })));
              }
              return { data: out, error: null };
            } };
          },
        };
      },
      async rpc(name, args) {
        net();
        if (name === 'create_family') { const f = { id: 'fam' + families.length, code: 'ABC12' + families.length }; families.push(f); famUsers.push({ family_id: f.id, user_id: uid }); return { data: f, error: null }; }
        if (name === 'join_family') { const f = families.find(x => x.code === args.p_code); if (!f) return { data: null, error: new Error('Código no válido') };
          famUsers.push({ family_id: f.id, user_id: uid }); return { data: f, error: null }; }
        if (name === 'delete_my_account') {
          if (!session) return { data: null, error: new Error('Hay que iniciar sesión') };
          for (let i = famUsers.length - 1; i >= 0; i--) if (famUsers[i].user_id === uid) famUsers.splice(i, 1);
          for (let i = families.length - 1; i >= 0; i--) if (!famUsers.some(u => u.family_id === families[i].id)) {
            for (const k of [...items.keys()]) if (items.get(k).family_id === families[i].id) items.delete(k);
            families.splice(i, 1);
          }
          deletedUsers.add(uid); session = null; return { data: null, error: null };
        }
        if (name === 'leave_family') { const i = famUsers.findIndex(x => x.family_id === args.f && x.user_id === uid); if (i >= 0) famUsers.splice(i, 1); return { data: null, error: null }; }
      },
      channel() {
        const ch = { on(_t, filter, cb) { ch.sub = { family: filter.filter.split('eq.')[1], cb }; return ch; },
          subscribe(cb) { subs.push(ch.sub); setTimeout(() => cb('SUBSCRIBED')); return ch; } };
        return ch;
      },
      removeChannel(ch) { const i = subs.indexOf(ch.sub); if (i >= 0) subs.splice(i, 1); },
    };
  }
  return { client, items, families, deletedUsers, setOnline: v => { online = v; } };
}

/* ---------- Un "móvil": su propio localStorage y su propio estado ---------- */
function phone(server, email, S) {
  const ls = {};
  const win = { localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } },
    navigator: { onLine: true }, addEventListener() {}, setInterval() {}, console };
  win.window = win; win.globalThis = win;
  const ctx = vm.createContext(Object.assign(win, { setTimeout, JSON, Object, Promise, Error, String }));
  vm.runInContext(SRC, ctx);
  const dev = { S, renders: 0 };
  dev.sync = ctx.CuidamosSync.createSync({
    config: { url: 'x', anonKey: 'y', createClient: () => server.client(email) },
    getState: () => dev.S,
    setShared: sh => { Object.assign(dev.S, sh); dev.renders++; },
  });
  dev.save = () => dev.sync.onLocalSave();
  return dev;
}
const blank = () => ({ patient: '', members: [], meds: [], doses: {}, shifts: {}, appts: [], expenses: [], log: [], me: null, notified: {}, setup: false });
const J = x => JSON.parse(JSON.stringify(x));
const eq = (a, b, m) => assert.deepStrictEqual(J(a), J(b), m);
const tick = () => new Promise(r => setTimeout(r, 20));

(async () => {
  const lib = (() => { const c = vm.createContext({ console }); c.window = c; vm.runInContext(SRC, c); return c.CuidamosSync; })();

  // 1) Ida y vuelta estado → items → estado
  const S0 = Object.assign(blank(), {
    patient: 'Mamá', members: [{ id: 'a', name: 'Laura', color: '#000' }, { id: 'b', name: 'Pablo', color: '#111' }],
    meds: [{ id: 'm1', name: 'Sintrom', dose: '1', times: ['08:00'], notes: '', active: true }],
    doses: { '2026-12-06': { 'm1|08:00': { by: 'a', at: '08:05' } } }, shifts: { '2026-12-06': { m: 'a', t: null } },
    appts: [{ id: 'c1', title: 'Cardio', date: '2026-12-10', time: '10:00', place: 'X', with: 'b', notes: '' }],
    expenses: [{ id: 'e1', concept: 'Farmacia', amount: 10.5, date: '2026-12-06', paidBy: 'a' }],
    log: [{ id: 'l1', ts: 1, by: 'a', text: 'bien' }, { id: 'l2', ts: 2, by: 'b', text: 'mejor' }] });
  const back = lib.fromItems(lib.toItems(S0));
  for (const k of ['patient', 'members', 'meds', 'doses', 'appts', 'expenses']) eq(back[k], S0[k], k);
  eq(back.shifts, { '2026-12-06': { m: 'a' } });
  eq(back.log.map(l => l.id), ['l2', 'l1'], 'diario: lo más nuevo primero');
  console.log('✓ estado ⇄ registros sin pérdidas');

  // 2) Laura crea la familia con sus datos; Pablo se une desde un móvil vacío
  const server = fakeServer();
  const laura = phone(server, 'laura@x', JSON.parse(JSON.stringify(Object.assign(S0, { me: 'a', setup: true }))));
  await laura.sync.start(); await laura.sync.sendCode('laura@x');
  assert.strictEqual(await laura.sync.verifyCode('laura@x', '123456', true), 'nofamily');
  await laura.sync.createFamily(); await tick();
  assert.strictEqual(server.items.size, Object.keys(lib.toItems(S0)).length, 'todo subido');
  console.log('✓ crear familia sube los datos del móvil (' + server.items.size + ' registros)');

  const pablo = phone(server, 'pablo@x', blank());
  await pablo.sync.verifyCode('pablo@x', '123456', false);
  await pablo.sync.joinFamily(laura.sync.code, false); await tick();
  assert.strictEqual(pablo.S.patient, 'Mamá'); assert.strictEqual(pablo.S.meds[0].name, 'Sintrom');
  assert.strictEqual(pablo.S.expenses[0].amount, 10.5);
  console.log('✓ unirse con el código baja todo');

  // 3) Cambios en tiempo real en ambos sentidos
  pablo.S.doses['2026-12-07'] = { 'm1|08:00': { by: 'b', at: '08:01' } }; pablo.save();
  await tick(); await tick();
  eq(laura.S.doses['2026-12-07'], { 'm1|08:00': { by: 'b', at: '08:01' } });
  laura.S.expenses.push({ id: 'e2', concept: 'Taxi', amount: 18, date: '2026-12-07', paidBy: 'a' }); laura.save();
  await tick(); await tick();
  eq(pablo.S.expenses.map(e => e.id), ['e1', 'e2']);
  console.log('✓ una toma y un gasto llegan al otro móvil');

  // 4) Borrar se propaga
  laura.S.appts = []; laura.save(); await tick(); await tick();
  assert.strictEqual(pablo.S.appts.length, 0);
  pablo.S.shifts['2026-12-06'].m = null; pablo.save(); await tick(); await tick();
  assert.ok(!laura.S.shifts['2026-12-06'] || !laura.S.shifts['2026-12-06'].m);
  console.log('✓ borrar una cita y liberar un turno se propagan');

  // 5) Sin conexión: Pablo apunta cosas, se quedan en cola y suben al volver
  server.setOnline(false);
  pablo.S.log.unshift({ id: 'l3', ts: 3, by: 'b', text: 'sin cobertura' }); pablo.save(); await tick();
  assert.strictEqual(pablo.sync.pendingCount, 1); assert.strictEqual(pablo.sync.status, 'error');
  // mientras, Laura (también sin red) cambia otra cosa
  laura.S.meds[0].dose = '2 pastillas'; laura.save(); await tick();
  server.setOnline(true);
  await pablo.sync.flush(); await laura.sync.flush(); await tick(); await tick();
  assert.strictEqual(pablo.sync.pendingCount, 0);
  eq(laura.S.log.map(l => l.id), ['l3', 'l2', 'l1']);
  assert.strictEqual(pablo.S.meds[0].dose, '2 pastillas');
  console.log('✓ cambios hechos sin conexión se suben al volver y no se pisan');

  // 6) Dos personas editan lo mismo: gana la última, y nadie se queda desincronizado
  laura.S.meds[0].notes = 'con agua'; laura.save();
  pablo.S.meds[0].notes = 'con zumo'; pablo.save();
  await tick(); await tick(); await tick();
  assert.strictEqual(laura.S.meds[0].notes, pablo.S.meds[0].notes, 'los dos ven lo mismo');
  console.log('✓ edición simultánea: los dos móviles terminan iguales («' + laura.S.meds[0].notes + '»)');

  // 7) Un móvil nuevo de Laura (misma cuenta) entra y recupera todo sin duplicar
  const laura2 = phone(server, 'laura@x', blank());
  assert.strictEqual(await laura2.sync.verifyCode('laura@x', '123456', false), 'joined'); await tick();
  assert.strictEqual(laura2.S.meds.length, 1); assert.strictEqual(laura2.S.members.length, 2);
  console.log('✓ entrar desde otro móvil con la misma cuenta lo recupera todo');

  // 8) Unirse con un código erróneo falla con mensaje claro
  const marta = phone(server, 'marta@x', blank());
  await marta.sync.verifyCode('marta@x', '123456', false);
  await assert.rejects(marta.sync.joinFamily('ZZZZZZ', false), /Código no válido/);
  await assert.rejects(marta.sync.verifyCode('marta@x', '000000', false), /invalid/);
  console.log('✓ código de familia o de email incorrectos se rechazan');

  // 9) Cerrar sesión no borra nada de la familia
  const before = [...server.items.values()].filter(r => !r.deleted).length;
  await pablo.sync.signOut(); pablo.S = blank(); pablo.save(); await tick();
  assert.strictEqual([...server.items.values()].filter(r => !r.deleted).length, before);
  console.log('✓ cerrar sesión y vaciar el móvil no borra datos de la familia');

  // 10) Las instrucciones para la cuidadora viajan aparte y llegan a todos
  laura.S.instructions = 'No le deis café por la tarde'; laura.save(); await tick(); await tick();
  assert.strictEqual(laura2.S.instructions, 'No le deis café por la tarde');
  eq(lib.fromItems(lib.toItems(laura.S)).instructions, 'No le deis café por la tarde');
  console.log('✓ las instrucciones para quien cuida se comparten');

  // 11) Borrar todo de la familia: el servidor queda sin datos y el otro móvil se vacía
  await laura.sync.wipeFamily(); await tick(); await tick();
  assert.strictEqual([...server.items.values()].filter(r => !r.deleted).length, 0, 'nada sin borrar');
  assert.ok([...server.items.values()].every(r => r.data === null), 'sin contenido guardado');
  assert.strictEqual(laura.sync.familyId, null);
  assert.strictEqual(laura2.S.meds.length, 0); assert.strictEqual(laura2.S.patient, '');
  console.log('✓ «borrar todo» vacía la familia en el servidor y en los demás móviles');

  // 12) Borrar la cuenta: sale de la familia sin quitar nada a los demás; el último en irse se lleva todo
  const srv2 = fakeServer();
  const ana = phone(srv2, 'ana@x', Object.assign(blank(), { patient: 'Abuelo', setup: true, members: [{ id: 'a', name: 'Ana', color: '#000' }], me: 'a' }));
  await ana.sync.verifyCode('ana@x', '123456', true); await ana.sync.createFamily(); await tick();
  const bea = phone(srv2, 'bea@x', blank());
  await bea.sync.verifyCode('bea@x', '123456', false); await bea.sync.joinFamily(ana.sync.code, false); await tick();
  bea.S.log.unshift({ id: 'lb', ts: 9, by: 'a', text: 'lo último de Bea' }); bea.save();
  await bea.sync.deleteAccount(); await tick();
  assert.ok(srv2.deletedUsers.has('u-bea@x')); assert.strictEqual(bea.sync.familyId, null); assert.strictEqual(bea.sync.user, null);
  assert.strictEqual(srv2.families.length, 1, 'la familia sigue para Ana');
  assert.strictEqual(ana.S.log[0]?.text, 'lo último de Bea', 'lo pendiente se subió antes de irse');
  await ana.sync.deleteAccount(); await tick();
  assert.strictEqual(srv2.families.length, 0); assert.strictEqual(srv2.items.size, 0);
  console.log('✓ borrar la cuenta: los demás conservan todo; si no queda nadie, se borra la familia entera');

  console.log('\nTodo OK');
  process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
