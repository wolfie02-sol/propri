/* Propri on its own website.
 *
 * The app was first built to run inside claude.ai, where the page asks the host for
 * "capabilities" through window.claude.use(name): a database, the signed-in user, Claude,
 * dictation and downloads. This file provides the same interface on a normal website:
 *
 *   db         -> Supabase (Postgres) table "docs", protected by row-level security
 *   user       -> Supabase Auth (email and password, or an emailed sign-in link)
 *   sample     -> /api/claude, our server function that calls the Claude API with our key
 *   dictation  -> the browser's speech recognition (Chrome, Edge, Safari)
 *   downloads  -> an ordinary file download
 *
 * Settings come from /config.js (window.PROPRI_CONFIG), written at deploy time.
 * Without them (e.g. opening the file locally) the app runs in "this browser only" mode.
 */
(function () {
  "use strict";
  const CFG = window.PROPRI_CONFIG || {};
  const hasBackend = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
  document.documentElement.classList.add("web");

  // ---- data files (city records) can live on a separate host, e.g. Cloudflare R2 ----
  if (CFG.dataBase) {
    const base = CFG.dataBase.replace(/\/$/, "");
    const DATA_DIRS = /^(?:\.\/)?(addr|search|map|hist)\//;
    const _fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input === "string" && DATA_DIRS.test(input)) input = base + "/" + input.replace(/^\.\//, "");
      return _fetch(input, init);
    };
  }

  // ---- accounts ----
  const sb = hasBackend ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
  // a quick, synchronous guess from the stored session so the first screen is right; confirmed below
  function storedSession() {
    try {
      for (const k of Object.keys(localStorage)) {
        if (/^sb-.*-auth-token$/.test(k)) { const v = JSON.parse(localStorage.getItem(k)); if (v && v.user && (!v.expires_at || v.expires_at * 1000 > Date.now() - 864e5)) return v; }
      }
    } catch (e) {}
    return null;
  }
  const Auth = {
    enabled: hasBackend,
    session: hasBackend ? storedSession() : null,
    team: null,
    ready: null,
    // the page reloads itself on SIGNED_IN / SIGNED_OUT (below), so it starts clean for that account
    async signIn(email, password) { const r = await sb.auth.signInWithPassword({ email, password }); if (r.error) throw r.error; return r.data; },
    async signUp(email, password) {
      const r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + "/#login" } });
      if (r.error) throw r.error; return r.data;  // session is null until the email is confirmed
    },
    async sendLink(email) { const r = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + "/#files", shouldCreateUser: true } }); if (r.error) throw r.error; },
    async resetPassword(email) { const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/#reset" }); if (r.error) throw r.error; },
    async updatePassword(password) { const r = await sb.auth.updateUser({ password }); if (r.error) throw r.error; },
    async signOut() { try { await sb.auth.signOut(); } catch (e) {} },
    async token() { if (!sb) return null; const r = await sb.auth.getSession(); return r.data.session ? r.data.session.access_token : null; },
    get email() { return this.session && this.session.user ? this.session.user.email : null; },
  };
  if (sb) {
    Auth.ready = sb.auth.getSession().then(async (r) => {
      Auth.session = r.data.session || null;
      if (Auth.session) {
        try { const t = await sb.from("team_members").select("team_id").eq("user_id", Auth.session.user.id).limit(1); Auth.team = t.data && t.data[0] ? t.data[0].team_id : null; } catch (e) {}
      }
      return Auth.session;
    });
    sb.auth.onAuthStateChange((ev, session) => {
      const had = !!Auth.session; Auth.session = session || null;
      if (ev === "PASSWORD_RECOVERY") location.hash = "reset";
      if (had !== !!session && (ev === "SIGNED_IN" || ev === "SIGNED_OUT")) setTimeout(() => location.reload(), 50);
    });
  } else Auth.ready = Promise.resolve(null);
  window.PropriAuth = Auth;

  // ---- database: the small document API the app uses, on top of one Postgres table ----
  const isPrivate = (path) => /^data\/users\//.test(path);
  function makeDb() {
    const uid = () => Auth.session && Auth.session.user ? Auth.session.user.id : null;
    const rowFor = (path, id, data) => ({ path, id, owner: uid(), team_id: isPrivate(path) ? null : Auth.team, data, updated_at: new Date().toISOString() });
    const snapshot = (rows) => ({ docs: rows.map((r) => ({ id: r.id, data: () => r.data, exists: true })) });
    const collection = (path) => ({
      doc: (id) => ({
        async set(data) { const r = await sb.from("docs").upsert(rowFor(path, String(id), data)); if (r.error) throw r.error; },
        async update(data) { const cur = await this.get(); await this.set(Object.assign({}, cur.exists ? cur.data() : {}, data)); },
        async get() { const r = await sb.from("docs").select("data").eq("path", path).eq("id", String(id)).maybeSingle(); if (r.error) throw r.error; return { exists: !!r.data, id, data: () => (r.data ? r.data.data : undefined) }; },
        async delete() { const r = await sb.from("docs").delete().eq("path", path).eq("id", String(id)); if (r.error) throw r.error; },
      }),
      async add(data) { const id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); await collection(path).doc(id).set(data); return { id }; },
      async get() { const r = await sb.from("docs").select("id,data").eq("path", path).order("updated_at", { ascending: false }).limit(2000); if (r.error) throw r.error; return snapshot(r.data || []); },
      onSnapshot(cb, onErr) {
        let alive = true;
        const load = () => collection(path).get().then((s) => { if (alive) cb(s); }, (e) => { if (alive && onErr) onErr(e); });
        load();
        const ch = sb.channel("docs:" + path + ":" + Math.random().toString(36).slice(2))
          .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: "path=eq." + path }, () => load())
          .subscribe();
        return () => { alive = false; try { sb.removeChannel(ch); } catch (e) {} };
      },
    });
    return { collection, doc: (p) => { const i = p.lastIndexOf("/"); return collection(p.slice(0, i)).doc(p.slice(i + 1)); } };
  }

  // ---- Claude, through our server ----
  function makeSample() {
    const blobToB64 = (b) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = rej; fr.readAsDataURL(b); });
    async function call(input, opts = {}, wantJson = false) {
      const token = await Auth.token();
      if (!token) throw { code: "not_granted", message: "Sign in to use the AI tools." };
      const images = [];
      for (const b of (opts.images || []).slice(0, 8)) images.push({ media_type: b.type && /^image\/(png|jpeg|webp|gif)$/.test(b.type) ? b.type : "image/jpeg", data: await blobToB64(b) });
      const body = JSON.stringify({ input, images, tier: opts.modelTier || "default", json: wantJson, lang: document.documentElement.lang || "en" });
      if (body.length > 4_200_000) throw { code: "too_large", message: "Those screenshots are too large together. Send fewer at a time." };
      const res = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body, signal: opts.signal });
      if (!res.ok) {
        let e = {}; try { e = await res.json(); } catch (x) {}
        throw { code: res.status === 429 ? "rate_limited" : res.status === 401 ? "not_granted" : e.code || "error", message: e.message || "The AI service didn't answer." };
      }
      // the server streams plain text; a final line starting with \u0000 carries the status
      const reader = res.body.getReader(), dec = new TextDecoder(); let text = "", tail = "";
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        let chunk = dec.decode(value, { stream: true });
        const z = chunk.indexOf("\u0000"); if (z >= 0) { tail += chunk.slice(z + 1); chunk = chunk.slice(0, z); }
        else if (tail) { tail += chunk; chunk = ""; }
        if (chunk) { text += chunk; if (opts.onText) try { opts.onText({ text, delta: chunk }); } catch (x) {} }
      }
      let status = {}; try { status = JSON.parse(tail || "{}"); } catch (x) {}
      if (status.error) throw { code: status.error, message: status.message || "", text };
      return { text, truncated: status.stop === "max_tokens" };
    }
    const sample = (input, opts) => call(input, opts, false);
    sample.json = async (input, opts) => {
      const r = await call(input, opts, true);
      const t = r.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
      try { return JSON.parse(t); } catch (e) {}
      const a = t.indexOf("{"), b = t.lastIndexOf("}"); if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
      throw { code: "bad_json", message: "The answer wasn't in the expected format." };
    };
    sample.limits = async () => ({ images: true });
    return sample;
  }

  // ---- dictation with the browser's speech recognition ----
  function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    let rec = null, cbs = { p: null, f: null, s: null }, stopping = null;
    const emit = (k, v) => { try { cbs[k] && cbs[k](v); } catch (e) {} };
    return {
      start() {
        return new Promise((resolve, reject) => {
          try {
            rec = new SR(); rec.continuous = true; rec.interimResults = true;
            rec.lang = (document.documentElement.lang || "en").startsWith("fr") ? "fr-CA" : "en-CA";
            rec.onstart = () => { emit("s", { state: "listening" }); resolve(); };
            rec.onresult = (e) => {
              let interim = "";
              for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) emit("f", { text: r[0].transcript.trim() }); else interim += r[0].transcript; }
              if (interim) emit("p", { text: interim });
            };
            rec.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") reject({ code: "not_granted" }); };
            rec.onend = () => { emit("s", { state: "idle", reason: "stopped" }); if (stopping) { stopping(); stopping = null; } rec = null; };
            rec.start();
          } catch (err) { reject({ code: "error" }); }
        });
      },
      stop() { return new Promise((res) => { if (!rec) return res(); stopping = res; rec.stop(); }); },
      onPartial(f) { cbs.p = f; }, onFinal(f) { cbs.f = f; }, onState(f) { cbs.s = f; },
    };
  }

  // ---- downloads ----
  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || (/\.json$/.test(filename) ? "application/json" : /\.csv$/.test(filename) ? "text/csv" : /\.ics$/.test(filename) ? "text/calendar" : /\.html?$/.test(filename) ? "text/html" : "application/octet-stream") });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    },
  };

  // ---- the interface the app expects ----
  const cache = {};
  window.claude = {
    use(name) {
      if (cache[name]) return cache[name];
      cache[name] = (async () => {
        await Auth.ready;
        const signedIn = !!Auth.session;
        switch (name) {
          case "db": return signedIn ? makeDb() : null;
          case "user": return signedIn ? { id: async () => Auth.session.user.id, me: async () => ({ id: Auth.session.user.id, name: (Auth.session.user.user_metadata || {}).name || null, email: Auth.session.user.email }) } : null;
          case "sample": return signedIn ? makeSample() : null;
          case "dictation": return makeDictation();
          case "downloads": return downloads;
          default: return null;
        }
      })();
      return cache[name];
    },
  };
})();
