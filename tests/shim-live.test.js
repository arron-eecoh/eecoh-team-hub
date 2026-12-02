/* Tests the live data store in shim.js against a fake Supabase client and a fake clock.
   Run: node tests/shim-live.test.js            (tests ../shim.js)
        node tests/shim-live.test.js old.js     (runs the same checks against another copy, e.g. the old shim)
   No network, no browser, no keys. */
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const realImmediate = setImmediate;

function harness(src, opts) {
  opts = opts || {};
  /* ---- fake clock ---- */
  let now = Date.parse("2026-12-02T12:00:00Z"), seq = 0; const timers = new Map();
  const fakeSetTimeout = (fn, ms) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms || 0), fn, id }); return id; };
  const fakeClear = id => { timers.delete(id); };
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => realImmediate(r)); };
  async function advance(ms) {
    const end = now + ms;
    await flush();
    for (;;) {
      let next = null; timers.forEach(t => { if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t; });
      if (!next) break;
      timers.delete(next.id); now = next.at; next.fn(); await flush();
    }
    now = end; await flush();
  }

  /* ---- fake database ---- */
  const db = new Map(); // "col|id" -> {col,id,data,updated_at}
  const put = (col, id, data) => db.set(col + "|" + id, { col, id, data, updated_at: new FakeDate().toISOString() });
  put("tasks", "t1", { item: "Task one" }); put("tasks", "t2", { item: "Task two" });
  for (let i = 0; i < 700; i++) put("log", "l" + i, { at: new FakeDate(now - i * 1000).toISOString(), action: "a" + i });
  for (let i = 0; i < 50; i++) put("comments", "c" + i, { at: new FakeDate(now - i * 1000).toISOString() });
  const requests = []; // every REST call: {kind, filters}
  function builder() {
    const q = { filters: [], kind: "select" };
    const api = {
      select(c) { q.cols = c; return api; },
      not(c, op, v) { q.filters.push(["not", c, op, v]); return api; },
      eq(c, v) { q.filters.push(["eq", c, v]); return api; },
      gt(c, v) { q.filters.push(["gt", c, v]); return api; },
      order(c, o) { (q.order = q.order || []).push([c, o]); return api; },
      limit(n) { q.limit = n; return api; },
      range(a, b) { q.range = [a, b]; return api; },
      upsert(row) { q.kind = "upsert"; q.row = row; return api; },
      delete() { q.kind = "delete"; return api; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); }
    };
    function run() {
      requests.push(q);
      if (q.kind === "upsert") { put(q.row.col, q.row.id, q.row.data); return { error: null }; }
      if (q.kind === "delete") { const c = q.filters.find(f => f[1] === "col")[2], i = q.filters.find(f => f[1] === "id")[2]; db.delete(c + "|" + i); return { error: null }; }
      let list = [...db.values()];
      q.filters.forEach(f => {
        if (f[0] === "eq") list = list.filter(r => r[f[1]] === f[2]);
        if (f[0] === "gt") list = list.filter(r => r[f[1]] > f[2]);
        if (f[0] === "not" && f[2] === "in") { const ex = f[3].replace(/[()]/g, "").split(","); list = list.filter(r => !ex.includes(r[f[1]])); }
      });
      if (q.order && q.order[0][0] === "data->>at") list.sort((a, b) => String(b.data.at || "").localeCompare(String(a.data.at || "")));
      if (q.limit) list = list.slice(0, q.limit);
      if (q.range) list = list.slice(q.range[0], q.range[1] + 1);
      return { data: list.map(r => Object.assign({}, r)), error: null };
    }
    return api;
  }

  /* ---- fake realtime, modelled on realtime-js 2.10 ---- */
  const channels = []; let socketUp = true;
  class FakeChannel {
    constructor(topic) { this.topic = topic; this.state = "closed"; this.handlers = []; this.createdAt = now; }
    on(type, filter, fn) { if (fn) this.handlers.push(fn); else this.handlers.push(filter); return this; }
    subscribe(cb) { this.cb = cb || (() => {}); this.state = "joining"; return this; }
    presenceState() { return {}; }
    track() { return Promise.resolve("ok"); }
    /* server side helpers */
    joinOk() { this.state = "joined"; this.cb("SUBSCRIBED"); }
    error() { this.state = "errored"; this.cb("CHANNEL_ERROR", new Error("x")); }
    emit(p) { this.handlers.forEach(h => h(p)); }
  }
  const sb = {
    auth: { getSession: async () => ({ data: { session: { access_token: "tok", user: { email: "arron@eecoh.ca", user_metadata: {} } } } }), signOut: async () => ({}) },
    realtime: { setAuth() {}, isConnected: () => socketUp },
    channel(topic) { const c = new FakeChannel(topic); channels.push(c); return c; },
    /* realtime-js: unsubscribe() fires the channel's own subscribe callback with CLOSED */
    removeChannel(c) { c.state = "closed"; if (c.cb) c.cb("CLOSED"); return Promise.resolve("ok"); },
    from() { return builder(); }
  };

  /* ---- fake page ---- */
  const docListeners = {}, winListeners = {};
  const store = {};
  const document = {
    readyState: "complete", visibilityState: "visible",
    addEventListener: (e, f) => { (docListeners[e] = docListeners[e] || []).push(f); },
    getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} }
  };
  const ctx = {
    console, JSON, Math, Promise, Map, Set, Error, Object, String, Array, Number, isNaN,
    Date: FakeDate, setTimeout: fakeSetTimeout, clearTimeout: fakeClear,
    document, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); } },
    location: { reload() {} }, fetch: async () => ({ ok: true, json: async () => ({}) })
  };
  ctx.window = ctx;
  ctx.addEventListener = (e, f) => { (winListeners[e] = winListeners[e] || []).push(f); };
  ctx.supabase = { createClient: () => sb };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);

  const docsChannels = () => channels.filter(c => c.topic.startsWith("docs-live"));
  const current = () => docsChannels().filter(c => c.state !== "closed").slice(-1)[0];
  const fullLoads = () => requests.filter(q => q.kind === "select" && (q.filters.length === 0 || q.filters.some(f => f[0] === "not"))).length;
  const allSelects = () => requests.filter(q => q.kind === "select").length;
  return {
    ctx, sb, channels, docsChannels, current, requests, fullLoads, allSelects, advance, db, put,
    get now() { return now; },
    setSocket(v) { socketUp = v; },
    fire(target, e) { ((target === "doc" ? docListeners : winListeners)[e] || []).forEach(f => f({})); }
  };
}

/* ------------------------------------------------------------------ */
const target = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", "shim.js");
const SRC = fs.readFileSync(target, "utf8");
let failed = 0, passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + (e && e.message)); }
}
async function boot(src) {
  const h = harness(src || SRC);
  await h.advance(0);
  const dbP = h.ctx.claude.use("db"); await h.advance(0);
  h.db_ = await Promise.race([dbP, new Promise(r => setTimeout(() => r(null), 50))]);
  return h;
}

(async () => {
  console.log("shim.js live store: " + target);

  await test("first SUBSCRIBED does exactly one load, and the channel then stays quiet for 10 minutes", async () => {
    const h = await boot();
    assert.strictEqual(h.docsChannels().length, 1, "one channel");
    assert.strictEqual(h.fullLoads(), 0, "no load before the channel is joined");
    h.current().joinOk(); await h.advance(0);
    assert.strictEqual(h.fullLoads(), 1, "one load after SUBSCRIBED");
    await h.advance(10 * 60000);
    assert.strictEqual(h.fullLoads(), 1, "still one load after 10 min, got " + h.fullLoads());
    assert.strictEqual(h.docsChannels().length, 1, "still one channel, got " + h.docsChannels().length);
  });

  await test("removing the old channel (which reports CLOSED) does not trigger another reconnect", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(1000);
    h.current().error();               // a real failure
    await h.advance(3000);             // reconnect: removes the old channel, which fires CLOSED on it
    assert.strictEqual(h.docsChannels().length, 2, "one reconnect");
    h.current().joinOk(); await h.advance(0);
    await h.advance(5 * 60000);
    assert.strictEqual(h.docsChannels().length, 2, "no reconnect loop: " + h.docsChannels().length + " channels after 5 min");
    assert.ok(h.fullLoads() <= 2, "at most one catch-up after the reconnect, got " + (h.fullLoads() - 1));
    assert.strictEqual(h.docsChannels().filter(c => c.state !== "closed").length, 1, "only one open channel");
  });

  await test("each reconnect uses a fresh channel topic, so leaving the old one can't close the new one", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(1000);
    h.current().error(); await h.advance(3000);
    const t = h.docsChannels().map(c => c.topic);
    assert.strictEqual(t.length, 2, "one reconnect");
    assert.notStrictEqual(t[0], t[1], "topics must differ, got " + t.join(", "));
  });

  await test("a real CHANNEL_ERROR reconnects with 3s, 6s, 12s, 24s, 48s, 60s, 60s backoff, reset on SUBSCRIBED", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    const gaps = []; let last = h.now;
    for (let i = 0; i < 7; i++) {
      h.current().error();
      const before = h.docsChannels().length;
      while (h.docsChannels().length === before) await h.advance(500);
      gaps.push((h.now - last) / 1000); last = h.now;
    }
    assert.deepStrictEqual(gaps, [3, 6, 12, 24, 48, 60, 60], "gaps were " + gaps.join(", "));
    h.current().joinOk(); await h.advance(0);
    last = h.now; h.current().error();
    const before = h.docsChannels().length;
    while (h.docsChannels().length === before) await h.advance(500);
    assert.strictEqual((h.now - last) / 1000, 3, "backoff reset to 3s after SUBSCRIBED");
  });

  await test("the load runs once per SUBSCRIBED, and never more than once a minute", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    assert.strictEqual(h.fullLoads(), 1);
    // realtime-js rejoins the same channel by itself after a blip: SUBSCRIBED again 2 minutes later
    await h.advance(2 * 60000); h.current().cb("SUBSCRIBED"); await h.advance(0);
    assert.strictEqual(h.fullLoads(), 2, "second SUBSCRIBED, second load");
    // two more SUBSCRIBED inside the same minute: one catch-up, run when the minute is up
    await h.advance(5000); h.current().cb("SUBSCRIBED"); h.current().cb("SUBSCRIBED"); await h.advance(0);
    assert.strictEqual(h.fullLoads(), 2, "throttled inside the minute");
    await h.advance(60000);
    assert.strictEqual(h.fullLoads(), 3, "exactly one deferred catch-up, got " + (h.fullLoads() - 2));
    await h.advance(10 * 60000);
    assert.strictEqual(h.fullLoads(), 3);
  });

  await test("visibilitychange and online do nothing while the channel is joined", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    const reqs = h.requests.length, chans = h.docsChannels().length;
    for (let i = 0; i < 10; i++) { h.fire("doc", "visibilitychange"); h.fire("win", "online"); await h.advance(2000); }
    await h.advance(5 * 60000);
    assert.strictEqual(h.requests.length, reqs, "no requests, got " + (h.requests.length - reqs));
    assert.strictEqual(h.docsChannels().length, chans, "no new channels");
  });

  await test("wifi off and on: one reconnect and one catch-up, not a request every 3 seconds", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(5 * 60000);
    const loads = h.fullLoads(), chans = h.docsChannels().length;
    h.setSocket(false); h.current().error();            // wifi off
    await h.advance(30000);                              // 3s, 6s, 12s retries while offline (channels never join)
    const offlineChans = h.docsChannels().length - chans;
    h.setSocket(true); h.fire("win", "online"); await h.advance(0);   // wifi on
    h.current().joinOk(); await h.advance(0);
    h.fire("doc", "visibilitychange"); h.fire("win", "online");       // more wake events: ignored
    await h.advance(10 * 60000);
    assert.ok(offlineChans <= 3, "offline retries back off: " + offlineChans + " in 30 s");
    assert.strictEqual(h.fullLoads() - loads, 1, "one catch-up, got " + (h.fullLoads() - loads));
    const after = h.docsChannels().length - chans - offlineChans;
    assert.ok(after <= 1, "at most one reconnect when back online, got " + after);
    assert.strictEqual(h.docsChannels().filter(c => c.state !== "closed").length, 1, "one open channel");
  });

  await test("initial load is limited to the newest 300 log / 600 comments / 400 notify", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    const lim = h.requests.filter(q => q.limit).map(q => q.filters.find(f => f[0] === "eq")[2] + ":" + q.limit).sort();
    assert.deepStrictEqual(lim, ["comments:600", "log:300", "notify:400"]);
    const all = h.requests.find(q => q.filters.some(f => f[0] === "not"));
    assert.ok(all, "everything else is loaded in one paged query"); assert.ok(all.order, "paged query has a stable order");
    let got; h.ctx.claude.use("db").then(db => db.collection("log").orderBy("at", "desc").limit(300).onSnapshot(s => { got = s; }));
    await h.advance(0);
    assert.strictEqual(got.size, 300); assert.strictEqual(got.docs[0].id, "l0", "newest first");
  });

  await test("live edit and delete reach the screen; data loads even if live updates never connect", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    const db = await h.ctx.claude.use("db"); let snap;
    db.collection("tasks").onSnapshot(s => { snap = s; }); await h.advance(0);
    assert.strictEqual(snap.size, 2);
    h.current().emit({ eventType: "UPDATE", new: { col: "tasks", id: "t1", data: { item: "Edited" } } }); await h.advance(0);
    assert.strictEqual(snap.docs.find(d => d.id === "t1").data().item, "Edited");
    h.current().emit({ eventType: "DELETE", old: { col: "tasks", id: "t2" } }); await h.advance(0);
    assert.strictEqual(snap.docs.map(d => d.id).join(","), "t1");
    // events from a replaced channel are ignored
    const old = h.current(); old.error(); await h.advance(3000);
    old.emit({ eventType: "DELETE", old: { col: "tasks", id: "t1" } }); await h.advance(0);
    assert.strictEqual(snap.size, 1, "stale channel cannot change data");
    // blocked websocket: the data still loads once after 8 s
    const h2 = await boot();
    await h2.advance(9000);
    assert.strictEqual(h2.fullLoads(), 1, "fallback load when realtime never joins");
  });

  await test("with INCREMENTAL_SYNC on, catch-up fetches only rows changed since the last sync", async () => {
    if (!/INCREMENTAL_SYNC = false/.test(SRC)) throw new Error("flag not found");
    const h = await boot(SRC.replace("INCREMENTAL_SYNC = false", "INCREMENTAL_SYNC = true"));
    h.current().joinOk(); await h.advance(0);
    await h.advance(5 * 60000);
    h.put("tasks", "t3", { item: "New while away" });
    h.current().error(); await h.advance(3000); h.current().joinOk(); await h.advance(0);
    const last = h.requests[h.requests.length - 1];
    assert.ok(last.filters.some(f => f[0] === "gt" && f[1] === "updated_at"), "incremental query");
    const db = await h.ctx.claude.use("db"); let snap; db.collection("tasks").onSnapshot(s => { snap = s; }); await h.advance(0);
    assert.ok(snap.docs.some(d => d.id === "t3"), "change picked up");
    assert.strictEqual(h.fullLoads(), 1, "no second full load");
    await h.advance(31 * 60000); h.current().error(); await h.advance(3000); h.current().joinOk(); await h.advance(0);
    assert.strictEqual(h.fullLoads(), 2, "full reload after 30 minutes (picks up deletes)");
  });

  await test("the realtime echo of our own save does not redraw again; a real change does", async () => {
    const h = await boot();
    h.current().joinOk(); await h.advance(0);
    const db = await h.ctx.claude.use("db"); let fires = 0;
    db.collection("tasks").onSnapshot(() => { fires++; }); await h.advance(0);
    const base = fires;
    await db.doc("tasks/t1").set({ item: "Saved", hrs: 2, tags: ["a"] }); await h.advance(0);
    assert.strictEqual(fires, base + 1, "local save redraws once");
    h.current().emit({ eventType: "UPDATE", new: { col: "tasks", id: "t1", data: { tags: ["a"], hrs: 2, item: "Saved" } } }); await h.advance(0);
    assert.strictEqual(fires, base + 1, "echo with keys reordered is ignored");
    h.current().emit({ eventType: "UPDATE", new: { col: "tasks", id: "t1", data: { tags: ["a"], hrs: 3, item: "Saved" } } }); await h.advance(0);
    assert.strictEqual(fires, base + 2, "a different value redraws");
  });

  console.log(passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
