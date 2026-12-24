/**
 * DS Builder v2 — Live announcements
 *
 * Shows broadcast messages from public.announcements to everyone on the site.
 * Accounts listed in public.app_admins also get a form to post and end them.
 * Uses the globals sbClient, currentUser, esc and toast from app.js.
 */
(function () {
  const SEEN_KEY = "ds-v2:announcements-seen";
  const HIDDEN_KEY = "ds-v2:announcements-dismissed";
  const POLL_MS = 60000;
  const LEVELS = { info: "Info", important: "Important", urgent: "Urgent" };
  const ICONS = { info: "📢", important: "⚠️", urgent: "🚨" };

  let items = [];
  let isAdmin = false;
  let adminForUser = null;
  let channel = null;
  let boundClient = null;
  let firstLoadDone = false;
  let sending = false;
  let loadError = false;
  let draft = { title: "", body: "", level: "info", days: "7" };

  const el = id => document.getElementById(id);
  const client = () => (typeof sbClient !== "undefined" && sbClient) || null;
  const userId = () => (typeof currentUser !== "undefined" && currentUser && currentUser.id) || null;

  function readIds(key) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function addIds(key, ids) {
    try {
      localStorage.setItem(key, JSON.stringify([...new Set([...readIds(key), ...ids])].slice(-200)));
    } catch (e) { }
  }

  const isLive = a => a.is_active && (!a.expires_at || new Date(a.expires_at) > new Date());
  const live = () => items.filter(isLive);

  function when(ts) {
    const d = new Date(ts);
    return isNaN(d) ? "" : d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  async function checkAdmin() {
    const c = client(), uid = userId();
    if (!c || !uid) { isAdmin = false; adminForUser = null; return; }
    if (adminForUser === uid) return;
    const { data, error } = await c.from("app_admins").select("user_id").eq("user_id", uid).maybeSingle();
    if (userId() !== uid) return;
    isAdmin = Boolean(!error && data);
    adminForUser = error ? null : uid;
  }

  async function refresh() {
    const c = client();
    if (!c || !navigator.onLine) return;
    try {
      await checkAdmin();
      const { data, error } = await c.from("announcements")
        .select("id, title, body, level, is_active, expires_at, created_at")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      const known = new Set(items.map(a => a.id));
      items = data || [];
      loadError = false;
      if (firstLoadDone) live().filter(a => !known.has(a.id)).forEach(notifyDevice);
      firstLoadDone = true;
    } catch (e) {
      loadError = true;
      console.warn("Announcements:", e && e.message);
    }
    render();
  }

  function render() {
    renderBar();
    renderBadge();
    // Do not redraw the list while the admin is typing in the form
    if (isOpen()) renderList();
  }

  function renderBar() {
    const bar = el("announceBar");
    if (!bar) return;
    const hidden = new Set(readIds(HIDDEN_KEY));
    const show = live().filter(a => !hidden.has(a.id)).slice(0, 3);
    bar.innerHTML = show.map(a => `
      <div class="announce-item lvl-${LEVELS[a.level] ? a.level : "info"}" role="${a.level === "urgent" ? "alert" : "status"}">
        <span class="announce-icon" aria-hidden="true">${ICONS[a.level] || ICONS.info}</span>
        <div class="announce-text"><b>${esc(a.title)}</b>${a.body ? `<div class="announce-body">${esc(a.body)}</div>` : ""}</div>
        <button type="button" class="announce-close" data-dismiss="${esc(a.id)}" aria-label="Dismiss announcement">×</button>
      </div>`).join("");
    bar.style.display = show.length ? "" : "none";
  }

  function renderBadge() {
    const badge = el("announceBadge");
    if (!badge) return;
    const seen = new Set(readIds(SEEN_KEY));
    const n = live().filter(a => !seen.has(a.id)).length;
    badge.textContent = n > 9 ? "9+" : String(n);
    badge.style.display = n ? "" : "none";
    el("announceBtn").setAttribute("aria-label", n ? `Announcements, ${n} new` : "Announcements");
  }

  const isOpen = () => el("announceModal") && el("announceModal").style.display !== "none";

  function renderList() {
    const list = el("announceList");
    if (!list) return;
    const rows = isAdmin ? items : live();
    if (!rows.length) {
      list.innerHTML = `<p class="hint">${loadError || !firstLoadDone ? "Announcements could not be loaded. Check your internet connection." : "No announcements right now."}</p>`;
      return;
    }
    list.innerHTML = rows.map(a => {
      const on = isLive(a);
      return `
      <div class="announce-row lvl-${LEVELS[a.level] ? a.level : "info"}${on ? "" : " ended"}">
        <div class="announce-row-head"><b>${esc(a.title)}</b><span>${on ? esc(LEVELS[a.level] || "Info") : "Ended"} · ${esc(when(a.created_at))}</span></div>
        ${a.body ? `<div class="announce-body">${esc(a.body)}</div>` : ""}
        ${isAdmin ? `<div class="announce-row-actions">
          ${on ? `<button type="button" class="btn sm out" data-end="${esc(a.id)}">Stop showing</button>` : ""}
          <button type="button" class="btn sm out" data-delete="${esc(a.id)}">Delete</button></div>` : ""}
      </div>`;
    }).join("");
  }

  function renderModal() {
    const canAsk = "Notification" in window && Notification.permission === "default";
    el("announceModalBody").innerHTML = `
      ${isAdmin ? `
      <form id="announceForm" class="announce-form">
        <label for="annTitle">Title</label>
        <input id="annTitle" type="text" maxlength="120" required value="${esc(draft.title)}" placeholder="e.g. Site update tonight at 10 PM">
        <label for="annBody">Message (optional)</label>
        <textarea id="annBody" maxlength="1000" rows="3">${esc(draft.body)}</textarea>
        <div class="announce-form-row">
          <div><label for="annLevel">Type</label>
            <select id="annLevel">${Object.keys(LEVELS).map(k => `<option value="${k}"${draft.level === k ? " selected" : ""}>${LEVELS[k]}</option>`).join("")}</select></div>
          <div><label for="annDays">Show for</label>
            <select id="annDays">${[["1", "1 day"], ["3", "3 days"], ["7", "7 days"], ["30", "30 days"], ["0", "Until I stop it"]].map(([v, t]) => `<option value="${v}"${draft.days === v ? " selected" : ""}>${t}</option>`).join("")}</select></div>
        </div>
        <p class="hint">Everyone who opens the site can read this, even without signing in. Do not include patient details.</p>
        <button type="submit" class="btn" id="annSend">Send to everyone</button>
      </form>` : ""}
      ${canAsk ? `<button type="button" class="btn sm out" id="annAllow">🔔 Alert me on this device</button>
        <p class="hint">Alerts appear while the site is open in the background.</p>` : ""}
      <div id="announceList" class="announce-list"></div>`;
    renderList();
  }

  window.openAnnouncements = async function () {
    el("announceModal").style.display = "flex";
    renderModal();
    const wasAdmin = isAdmin;
    await refresh();
    if (!isOpen()) return;
    if (wasAdmin !== isAdmin) renderModal();
    addIds(SEEN_KEY, live().map(a => a.id));
    renderBadge();
  };
  window.closeAnnouncements = function () {
    el("announceModal").style.display = "none";
  };

  async function send() {
    if (sending || !isAdmin) return;
    const title = draft.title.trim();
    if (!title) return;
    if (!navigator.onLine) { toast("You are offline. Connect and try again."); return; }
    if (!confirm(`Send this to everyone using the site?\n\n${title}`)) return;
    sending = true;
    el("annSend").disabled = true;
    const days = Number(draft.days);
    try {
      const { error } = await client().from("announcements").insert({
        title,
        body: draft.body.trim(),
        level: draft.level,
        expires_at: days ? new Date(Date.now() + days * 86400000).toISOString() : null,
        created_by: userId()
      });
      if (error) throw error;
      draft = { title: "", body: "", level: "info", days: "7" };
      toast("Announcement sent ✓");
      await refresh();
      if (isOpen()) renderModal();
      addIds(SEEN_KEY, live().map(a => a.id));
      renderBadge();
    } catch (e) {
      toast(`Not sent: ${(e && e.message) || "please try again"}`);
    } finally {
      sending = false;
      if (el("annSend")) el("annSend").disabled = false;
    }
  }

  async function change(id, remove) {
    if (remove && !confirm("Delete this announcement permanently?")) return;
    const t = client().from("announcements");
    const { error } = await (remove ? t.delete() : t.update({ is_active: false })).eq("id", id);
    toast(error ? `Not changed: ${error.message}` : remove ? "Announcement deleted" : "Announcement stopped ✓");
    await refresh();
  }

  async function notifyDevice(a) {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(a.title, { body: a.body || "", icon: "assets/icon-192.png", tag: `ann-${a.id}` });
    } catch (e) { }
  }

  function bindClient() {
    const c = client();
    if (!c || c === boundClient) return;
    boundClient = c;
    try {
      channel = c.channel("ds-v2-announcements")
        .on("postgres_changes", { event: "*", schema: "public", table: "announcements" }, () => refresh())
        .subscribe();
    } catch (e) { }
    // Supabase calls must not run inside the auth callback itself
    c.auth.onAuthStateChange(() => setTimeout(async () => {
      if (adminForUser === userId()) return;
      await refresh();
      if (isOpen()) renderModal();
    }, 0));
    refresh();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-dismiss],[data-end],[data-delete],#annAllow");
    if (!b) return;
    if (b.dataset.dismiss) {
      addIds(HIDDEN_KEY, [b.dataset.dismiss]);
      addIds(SEEN_KEY, [b.dataset.dismiss]);
      render();
    } else if (b.dataset.end) change(b.dataset.end, false);
    else if (b.dataset.delete) change(b.dataset.delete, true);
    else if (b.id === "annAllow") Notification.requestPermission().then(p => {
      toast(p === "granted" ? "Alerts are on for this device ✓" : "Alerts were not allowed");
      renderModal();
    });
  });
  document.addEventListener("input", e => {
    const key = { annTitle: "title", annBody: "body", annLevel: "level", annDays: "days" }[e.target.id];
    if (key) draft[key] = e.target.value;
  });
  document.addEventListener("submit", e => {
    if (e.target.id !== "announceForm") return;
    e.preventDefault();
    send();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) window.closeAnnouncements(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("online", refresh);

  const wait = setInterval(() => { bindClient(); if (boundClient) clearInterval(wait); }, 500);
  setInterval(refresh, POLL_MS);
})();
