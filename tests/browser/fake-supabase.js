/* in-memory stand-in for supabase-js, enough for shim.js */
(function () {
  const ME = window.__ME || "lucia@eecoh.ca";
  const rows = window.__ROWS = window.__ROWS || [];
  window.__FAIL = false;
  const chans = [];
  function q(table) {
    let f = [], lim = null, ord = [], op = "select", payload = null, rng = null;
    const b = {
      select() { return b; }, order(k, o) { ord.push([k, o]); return b; }, limit(n) { lim = n; return b; }, range(a, z) { rng = [a, z]; return b; },
      eq(k, v) { f.push(r => r[k] === v); return b; }, not(k, o, v) { const l = v.replace(/[()]/g, "").split(","); f.push(r => !l.includes(r[k])); return b; },
      gt(k, v) { f.push(r => (r[k] || "") > v); return b; },
      upsert(p) { op = "upsert"; payload = p; return b; }, delete() { op = "delete"; return b; },
      then(res, rej) {
        if (op !== "select" && window.__FAIL) return Promise.resolve({ error: { message: "network down" } }).then(res, rej);
        if (op === "upsert") { window.__UPSERTS = (window.__UPSERTS || 0) + 1; (Array.isArray(payload) ? payload : [payload]).forEach(pl => { const i = rows.findIndex(r => r.col === pl.col && r.id === pl.id); const nr = Object.assign({}, pl); if (i >= 0) rows[i] = nr; else rows.push(nr); window.__WRITES = (window.__WRITES || []).concat([JSON.parse(JSON.stringify(nr))]); chans.forEach(c => c.emit({ eventType: "UPDATE", new: nr })); }); return Promise.resolve({ error: null }).then(res, rej); }
        if (op === "delete") { let out = rows.filter(r => f.every(fn => fn(r))); out.forEach(r => rows.splice(rows.indexOf(r), 1)); return Promise.resolve({ error: null }).then(res, rej); }
        let out = rows.filter(r => f.every(fn => fn(r)));
        if (rng) out = out.slice(rng[0], rng[1] + 1); if (lim != null) out = out.slice(0, lim);
        return Promise.resolve({ data: JSON.parse(JSON.stringify(out)), error: null }).then(res, rej);
      }
    };
    return b;
  }
  /* window.__SIGNED_OUT starts on the sign-in screen; any password works */
  let signedIn = !window.__SIGNED_OUT;
  const session = { access_token: "x", user: { email: ME, user_metadata: {} } };
  window.supabase = { createClient() {
    const sb = {
      auth: { getSession: async () => ({ data: { session: signedIn ? session : null } }), signInWithPassword: async () => { signedIn = true; return { data: { session }, error: null }; }, onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }, signOut: async () => ({}) },
      from: t => q(t),
      realtime: { setAuth() {}, isConnected: () => true },
      channel(name) {
        const c = { topic: name, state: "closed", h: [], ps: {}, on(t, o, cb) { if (typeof o === "function") cb = o; this.h.push({ t, o, cb }); return this; },
          subscribe(cb) { this.state = "joined"; setTimeout(() => cb && cb("SUBSCRIBED"), 0); return this; },
          emit(p) { this.h.filter(x => x.t === "postgres_changes").forEach(x => x.cb(p)); },
          track: async () => ({}), untrack: async () => ({}), presenceState() { return {}; }, send: async () => ({}) };
        chans.push(c); return c;
      },
      removeChannel: async c => { c.state = "closed"; const i = chans.indexOf(c); if (i >= 0) chans.splice(i, 1); },
      functions: { invoke: async () => ({}) }
    };
    window.__SB = sb; return sb;
  } };
  window.__remoteEdit = (col, id, data) => { const i = rows.findIndex(r => r.col === col && r.id === id); const nr = { col, id, data }; if (i >= 0) rows[i] = nr; else rows.push(nr); chans.forEach(c => c.emit({ eventType: "UPDATE", new: nr })); };
})();
