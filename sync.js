/* The Watch Box: optional sync between devices with Firebase (Auth + Firestore).
   Each person's watches live under users/{their uid}/watches/{id}, and the security
   rules only let a signed-in person read and write their own. The app keeps working
   from its local (IndexedDB) copy; Firestore's offline cache queues changes made with
   no signal and sends them when the connection is back.

   Firestore layout:
     users/{uid}/watches/{id}   { data: {...watch}, o: position }

   This file does nothing unless firebase-config.js provides a project (otherwise the
   app stays fully local and private). It loads the Firebase SDK from a CDN — no build. */
(function () {
  const App = window.App;
  const CFG = window.FIREBASE_CONFIG;
  const V = "10.12.2";
  const SYNCED_UID = "watchbox.syncedUid";
  if (CFG && App) start().catch((e) => { console.error(e); App.setSync({ enabled: false }); });

  async function start() {
    const [fa, au, fs] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`)
    ]);
    const app = fa.initializeApp(CFG);
    const auth = au.getAuth(app);
    let db;
    try {
      db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
    } catch (e) {
      db = fs.getFirestore(app); // e.g. private browsing: no offline cache, still syncs online
    }
    App.setSync({ enabled: true, user: null, state: "connecting" });

    let uid = null;
    let unsubs = [];
    let cloud = new Map();   // id -> { data, o }
    let last = {};           // id -> JSON string of the data we last applied/sent
    let pendingApply = false;
    let pushTimer = null;
    const clean = (x) => JSON.parse(JSON.stringify(x));

    const build = () => ({ watches: [...cloud.values()].sort((a, b) => (a.o ?? 0) - (b.o ?? 0)).map((x) => x.data) });
    const snapshotLast = () => { last = {}; cloud.forEach((v, id) => { last[id] = JSON.stringify(v.data); }); };

    /* ---------- apply cloud -> app ---------- */
    function applyCloud() {
      // Never swap data while a sheet is open (a form may be editing the current objects).
      if (App.sheetOpen()) { pendingApply = true; return; }
      // A local change is queued: send it first so the incoming update can't undo it.
      if (pushTimer) { clearTimeout(pushTimer); pushNow(); setTimeout(applyCloud, 80); return; }
      pendingApply = false;
      const next = build();
      const cur = App.get();
      const same = JSON.stringify(next.watches) === JSON.stringify(cur.watches);
      snapshotLast();
      if (!same) App.set(next);
    }
    window.onSheetClosed = () => { if (pendingApply) setTimeout(applyCloud, 300); };

    /* ---------- push app -> cloud ---------- */
    function pushNow() {
      pushTimer = null;
      if (!uid) return;
      const D = App.get();
      const batch = fs.writeBatch(db);
      let n = 0;
      const seen = new Set();
      (D.watches || []).forEach((item, i) => {
        if (!item || !item.id) return;
        seen.add(item.id);
        const s = JSON.stringify(item);
        if (last[item.id] !== s) { batch.set(fs.doc(db, "users", uid, "watches", item.id), { data: clean(item), o: i }); last[item.id] = s; n++; }
      });
      Object.keys(last).forEach((id) => { if (!seen.has(id)) { batch.delete(fs.doc(db, "users", uid, "watches", id)); delete last[id]; n++; } });
      if (!n) return;
      App.setSync({ state: navigator.onLine ? "saving" : "offline" });
      batch.commit().then(() => App.setSync({ state: "synced" })).catch((e) => { console.error(e); App.toast("Couldn't sync that change: " + (e.code || e.message)); });
    }
    window.onDataSaved = () => { clearTimeout(pushTimer); pushTimer = setTimeout(pushNow, 400); };
    window.addEventListener("online", () => { if (uid) App.setSync({ state: "saving" }); });
    window.addEventListener("offline", () => { if (uid) App.setSync({ state: "offline" }); });

    /* ---------- first sync after signing in ---------- */
    async function firstSync() {
      const snap = await fs.getDocs(fs.collection(db, "users", uid, "watches"));
      cloud = new Map(); snap.forEach((d) => cloud.set(d.id, d.data()));
      const cloudEmpty = !cloud.size;
      const local = App.get();
      const localEmpty = App.isEmpty();
      let prevUid = null;
      try { prevUid = localStorage.getItem(SYNCED_UID); } catch (e) {}

      if (cloudEmpty) {
        // New account: upload whatever is on this device.
        last = {};
        try { localStorage.setItem(SYNCED_UID, uid); } catch (e) {}
        if (!localEmpty) { pushNow(); App.toast("Your collection is now saved to your account"); }
        return;
      }
      const cloudJson = JSON.stringify(build().watches);
      const localJson = JSON.stringify(local.watches || []);
      if (!localEmpty && prevUid !== uid && cloudJson !== localJson) {
        const add = confirm("This device has watches that aren't in your account yet.\n\nOK: add them to your account.\nCancel: replace them with what's in your account.");
        if (add) {
          // Merge: everything in the account plus this device's watches (this device wins on a clash).
          snapshotLast();
          (local.watches || []).forEach((item) => { if (item && item.id) cloud.set(item.id, { data: item, o: cloud.get(item.id)?.o ?? 1e6 }); });
          try { localStorage.setItem(SYNCED_UID, uid); } catch (e) {}
          App.set(build());
          pushNow();
          return;
        }
      }
      try { localStorage.setItem(SYNCED_UID, uid); } catch (e) {}
      snapshotLast();
      App.set(build());
    }

    /* ---------- live updates from other devices ---------- */
    function listen() {
      unsubs.push(fs.onSnapshot(fs.collection(db, "users", uid, "watches"), { includeMetadataChanges: true }, (snap) => {
        const m = new Map(); snap.forEach((d) => m.set(d.id, d.data())); cloud = m;
        if (!snap.metadata.hasPendingWrites) App.setSync({ state: snap.metadata.fromCache && !navigator.onLine ? "offline" : "synced" });
        applyCloud();
      }, (e) => console.error(e)));
    }

    au.onAuthStateChanged(auth, async (user) => {
      unsubs.forEach((u) => u()); unsubs = [];
      uid = user ? user.uid : null;
      if (!user) { App.setSync({ user: null, state: "" }); return; }
      App.setSync({ user: user.email || user.displayName || "Signed in", state: "connecting" });
      try {
        await firstSync();
        listen();
        App.setSync({ state: navigator.onLine ? "synced" : "offline" });
      } catch (e) {
        console.error(e);
        App.setSync({ state: "offline" });
        App.toast("Couldn't reach your account. Using this device's copy for now.");
        listen();
      }
    });
    au.getRedirectResult(auth).catch((e) => showErr(e));

    /* ---------- sign-in sheet ---------- */
    const ERR = {
      "auth/invalid-credential": "That email and password don't match.",
      "auth/wrong-password": "That email and password don't match.",
      "auth/user-not-found": "No account with that email. Tap “Create account”.",
      "auth/email-already-in-use": "There's already an account with that email. Tap “Sign in”.",
      "auth/weak-password": "Use a password with at least 6 characters.",
      "auth/invalid-email": "That email address doesn't look right.",
      "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
      "auth/network-request-failed": "No connection. Try again when you're online.",
      "auth/unauthorized-domain": "This web address isn't allowed yet. Add it under Authentication › Settings › Authorised domains.",
      "auth/operation-not-allowed": "This sign-in method isn't switched on in Firebase yet."
    };
    function showErr(e) {
      if (!e || e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") return;
      const box = document.getElementById("authErr");
      const msg = ERR[e.code] || ("Sign-in didn't work (" + (e.code || e.message) + ").");
      if (box) { box.textContent = msg; box.hidden = false; } else App.toast(msg);
    }
    const GSVG = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
    function openSignIn() {
      App.showSheet("Sign in to sync", `
        <p class="hint" style="margin:0 0 14px">Use the same account on your phone and computer and your collection stays in step. Your watches are still saved on each device too.</p>
        <button type="button" class="btn btn-ghost auth-g" id="gBtn">${GSVG} Continue with Google</button>
        <div class="auth-or">or with email</div>
        <form id="authForm" novalidate>
          <div class="field"><label for="aEmail">Email</label><input id="aEmail" type="email" autocomplete="email" inputmode="email" required></div>
          <div class="field" style="margin-top:12px"><label for="aPass">Password</label><input id="aPass" type="password" autocomplete="current-password" minlength="6" required><span class="hint" style="display:block;margin-top:5px">At least 6 characters.</span></div>
          <p id="authErr" class="err" role="alert" hidden></p>
          <button type="submit" class="btn btn-primary auth-block" id="aSignin">Sign in</button>
        </form>
        <div class="auth-two"><button type="button" class="btn btn-ghost" id="aCreate">Create account</button><button type="button" class="btn btn-ghost" id="aForgot">Forgot password?</button></div>`);
      const q = (s) => document.getElementById(s);
      const email = () => (q("aEmail").value || "").trim();
      const pass = () => q("aPass").value;
      const busy = (on) => document.querySelectorAll("#overlay button").forEach((b) => { b.disabled = on; });
      const done = () => App.closeSheet();
      const run = async (fn) => { busy(true); try { await fn(); done(); } catch (e) { showErr(e); busy(false); } };
      q("authForm").onsubmit = (e) => { e.preventDefault(); run(() => au.signInWithEmailAndPassword(auth, email(), pass())); };
      q("aCreate").onclick = () => { if (!q("authForm").reportValidity()) return; run(() => au.createUserWithEmailAndPassword(auth, email(), pass())); };
      q("aForgot").onclick = async () => {
        const box = q("authErr");
        if (!email()) { box.style.color = ""; box.textContent = "Type your email above first, then tap “Forgot password?”."; box.hidden = false; return; }
        try { await au.sendPasswordResetEmail(auth, email()); box.style.color = "var(--good)"; box.textContent = "Check your email for a link to set a new password."; box.hidden = false; } catch (e) { showErr(e); }
      };
      q("gBtn").onclick = () => run(async () => {
        const provider = new au.GoogleAuthProvider();
        try { await au.signInWithPopup(auth, provider); }
        catch (e) {
          if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") await au.signInWithRedirect(auth, provider);
          else throw e;
        }
      });
    }

    window.Sync = {
      openSignIn,
      async signOut() {
        clearTimeout(pushTimer); pushNow();
        await au.signOut(auth);
        try { localStorage.removeItem(SYNCED_UID); } catch (e) {}
        App.toast("Signed out. This device keeps its copy but won't sync.");
      }
    };
  }
})();
