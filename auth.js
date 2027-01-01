/* İplik Takip — giriş ekranı (index.html ve viewer.html ortak kullanır)
   Asıl koruma Firestore kurallarındadır; bu dosya sadece giriş yaptırır ve yetkiye göre yönlendirir.
   Yetkiler Firebase > Firestore > Rules içindeki e-posta listelerinden gelir:
     yarn_access/edit okunabiliyorsa düzenleyen, yarn_access/view okunabiliyorsa izleyen. */
window.KaleAuth = (function () {
  var root = document.documentElement;
  root.classList.add("auth-wait");   // giriş bitene kadar sayfa içeriği görünmez

  var wave = function (rgb, k) {
    var p = function (y, w, a) { return [-132, 0, 132].map(function (o) { var Y = y + o; return "<path d='M0 " + Y + "C60 " + (Y - 44) + " 120 " + (Y - 44) + " 180 " + Y + "S300 " + (Y + 44) + " 360 " + Y + "' fill='none' stroke='rgba(" + rgb + "," + (a * k).toFixed(3) + ")' stroke-width='" + w + "'/>"; }).join(""); };
    return 'url("data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='360' height='132'>" + p(22, 1.5, .13) + p(44, 3, .09) + p(66, 1.5, .13) + p(88, 6, .06) + p(110, 1.5, .13) + "</svg>") + '")';
  };
  var css = document.createElement("style");
  css.textContent =
    "html.auth-wait body > *:not(#authGate) { display:none !important; }" +
    "html.auth-wait body { margin:0; }" +
    "#authGate { --a-card:#fff; --a-line:#D5DDE5; --a-field:#B9C5D0; --a-ink:#10283B; --a-ink2:#3D5568; --a-in:#fff; --a-btn:#0B1626; --a-btnt:#fff; --a-gold:#8C6110; --a-eb:#FDE1DF; --a-e:#8F1D1D; --a-ob:#DDF3E6; --a-o:#0F5B3A;" +
    " min-height:100vh; min-height:100dvh; box-sizing:border-box; display:grid; place-items:center; padding:20px; color:var(--a-ink); font:15px/1.45 'Archivo',system-ui,-apple-system,'Segoe UI',sans-serif; background:#E0E7EE " + wave("16,40,59", .75) + "; }" +
    "html[data-theme='dark'] #authGate { --a-card:#111B2E; --a-line:#24334D; --a-field:#44587E; --a-ink:#E8EEF6; --a-ink2:#B4C2D3; --a-in:#0D1628; --a-btn:#E0B45A; --a-btnt:#0A1120; --a-gold:#E0B45A; --a-eb:#3A1B21; --a-e:#FF9EA1; --a-ob:#12302A; --a-o:#55D9A0; background:#0A1120 " + wave("150,180,225", .5) + "; }" +
    "#authGate * { box-sizing:border-box; }" +
    "#authGate .a-card { width:100%; max-width:400px; background:var(--a-card); border:1px solid var(--a-line); border-radius:22px; padding:34px 30px; box-shadow:0 20px 60px rgba(11,22,38,.18); }" +
    "#authGate .a-logo { width:58px; height:58px; border-radius:16px; background:#E0B45A; color:#0A1120; display:grid; place-items:center; margin-bottom:18px; }" +
    "#authGate h1 { margin:0; font-size:25px; font-weight:800; font-stretch:85%; line-height:1.2; }" +
    "#authGate p { margin:4px 0 22px; color:var(--a-ink2); }" +
    "#authGate label { display:block; font-weight:600; font-size:13.5px; margin:0 0 6px; }" +
    "#authGate .a-f { position:relative; margin-bottom:16px; }" +
    "#authGate input { width:100%; height:48px; font:inherit; font-size:16px; color:var(--a-ink); background:var(--a-in); border:1px solid var(--a-field); border-radius:12px; padding:0 14px; }" +
    "#authGate #authPass { padding-right:78px; }" +
    "#authGate button { font:inherit; cursor:pointer; border:0; }" +
    "#authGate .a-show { position:absolute; right:4px; top:4px; height:40px; padding:0 10px; background:none; color:var(--a-gold); font-size:13px; font-weight:600; }" +
    "#authGate .a-btn { width:100%; min-height:50px; border-radius:12px; background:var(--a-btn); color:var(--a-btnt); font-weight:700; font-size:16px; margin-top:6px; }" +
    "#authGate .a-btn:disabled { opacity:.6; cursor:wait; }" +
    "#authGate .a-link { display:block; margin:14px auto 0; min-height:40px; padding:0 12px; background:none; color:var(--a-ink2); font-size:13.5px; font-weight:600; }" +
    "#authGate .a-msg { border-radius:10px; padding:10px 12px; font-size:13.5px; margin-bottom:16px; background:var(--a-eb); color:var(--a-e); }" +
    "#authGate .a-msg.ok { background:var(--a-ob); color:var(--a-o); }" +
    "#authGate :focus-visible { outline:2px solid #E0B45A; outline-offset:2px; }";
  // Sadece görüntüleme yetkisi (app.js "ro" sınıfını ekler): düzenleme düğmeleri gizli
  css.textContent += "html.ro [data-action='newProforma'],html.ro [data-action='newProformaFor'],html.ro [data-action='editProforma'],html.ro [data-action='addContainer'],html.ro [data-action='archive'],html.ro [data-action='restore'],html.ro [data-action='deleteProforma'],html.ro [data-action='deleteContainer'],html.ro [data-action='openOrder'],html.ro [data-action='openStatus'],html.ro [data-action='openArrival'],html.ro [data-action='openWarehouse'],html.ro [data-action='revert'],html.ro [data-action='openCompanies'],html.ro [data-action='removeCompany'],html.ro [data-action='openColors'],html.ro [data-action='pickColor'],html.ro [data-action='newColorFor'],html.ro [data-action='delColor'],html.ro .crow .menu-wrap,html.ro .pf-right .menu-wrap { display:none !important; } html.ro [data-action='openRestore'] { display:none !important; } html.ro [data-action='openDocs'] { pointer-events:none; }";
  document.head.appendChild(css);

  var LOGO = '<div class="a-logo" aria-hidden="true"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="18" height="8" rx="1"/></svg></div><h1>İplik Takip Masası</h1>';
  var auth = null, db = null, started = false, leaving = false;

  function gate(html) {
    var g = document.getElementById("authGate");
    if (!g) { g = document.createElement("main"); g.id = "authGate"; document.body.insertBefore(g, document.body.firstChild); }
    g.innerHTML = '<div class="a-card">' + LOGO + html + "</div>";
    root.classList.add("auth-wait");
    return g;
  }
  function openPage() {
    var g = document.getElementById("authGate"); if (g) g.remove();
    root.classList.remove("auth-wait");
  }
  function info(text, btn, fn, link) {
    var g = gate('<p class="a-info"></p><button type="button" class="a-btn"></button>' + (link ? '<button type="button" class="a-link">Çıkış yap</button>' : ""));
    g.querySelector(".a-info").textContent = text;
    var b = g.querySelector(".a-btn"); b.textContent = btn; b.addEventListener("click", fn);
    if (link) g.querySelector(".a-link").addEventListener("click", function () { signOut(true); });
  }
  function errText(e) {
    switch (e && e.code) {
      case "auth/network-request-failed": return "İnternet bağlantısı yok. Bağlantıyı kontrol edip tekrar deneyin.";
      case "auth/too-many-requests": return "Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin.";
      case "auth/user-disabled": return "Bu hesap kapatılmış. Yöneticinize başvurun.";
      case "auth/operation-not-allowed": case "auth/configuration-not-found": return "Giriş henüz Firebase'de açılmamış (Email/Password).";
      default: return "E-posta veya şifre hatalı.";
    }
  }
  function loginForm() {
    var g = gate('<p>Devam etmek için giriş yapın</p><form novalidate><div class="a-msg" role="alert" hidden></div>' +
      '<label for="authMail">E-posta</label><div class="a-f"><input id="authMail" name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false"></div>' +
      '<label for="authPass">Şifre</label><div class="a-f"><input id="authPass" name="password" type="password" autocomplete="current-password"><button type="button" class="a-show">Göster</button></div>' +
      '<button type="submit" class="a-btn">Giriş yap</button><button type="button" class="a-link">Şifremi unuttum</button></form>');
    var mail = g.querySelector("#authMail"), pass = g.querySelector("#authPass"), msg = g.querySelector(".a-msg"), btn = g.querySelector(".a-btn"), show = g.querySelector(".a-show");
    var say = function (t, ok) { msg.textContent = t; msg.className = "a-msg" + (ok ? " ok" : ""); msg.hidden = !t; };
    show.addEventListener("click", function () { var h = pass.type === "password"; pass.type = h ? "text" : "password"; show.textContent = h ? "Gizle" : "Göster"; });
    g.querySelector("form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!mail.value.trim() || !pass.value) { say("E-posta ve şifreyi yazın."); return; }
      say(""); btn.disabled = true; btn.textContent = "Giriş yapılıyor…";
      auth.signInWithEmailAndPassword(mail.value.trim(), pass.value).catch(function (e) {
        btn.disabled = false; btn.textContent = "Giriş yap"; say(errText(e)); pass.select();
      });
    });
    g.querySelector(".a-link").addEventListener("click", function () {
      if (!mail.value.trim()) { say("Önce e-posta adresinizi yazın, sonra “Şifremi unuttum”a basın."); mail.focus(); return; }
      auth.sendPasswordResetEmail(mail.value.trim()).then(function () { sent(); }, function (e) {
        if (e && (e.code === "auth/network-request-failed" || e.code === "auth/too-many-requests")) say(errText(e)); else if (e && e.code === "auth/invalid-email") say("E-posta adresi geçerli değil."); else sent();
      });
      function sent() { say("Bu e-posta kayıtlıysa şifre yenileme bağlantısı gönderildi. Gereksiz (spam) klasörüne de bakın.", true); }
    });
    mail.focus();
  }

  /* Yetki: edit | view | none | offline */
  function can(path) {
    return db.doc(path).get({ source: "server" }).then(function () { return true; }, function (e) { if (e && e.code === "permission-denied") return false; throw e; });
  }
  function findRole() {
    return can("yarn_access/edit").then(function (ok) {
      if (ok) return "edit";
      return can("yarn_access/view").then(function (ok2) {
        if (ok2) return "view";
        // Kurallar henüz kilitlenmemiş olabilir (geçiş dönemi): veri okunabiliyorsa eskisi gibi çalışır
        return db.collection("yarn_companies").limit(1).get({ source: "server" }).then(function () { return "edit"; }, function (e) { if (e && e.code === "permission-denied") return "none"; throw e; });
      });
    }).catch(function (e) { console.warn("Yetki okunamadı:", e); return "offline"; });
  }
  function savedRole(uid) { try { var r = JSON.parse(localStorage.getItem("auth_role") || "null"); return r && r.uid === uid ? r.role : ""; } catch (e) { return ""; } }
  function keepRole(uid, role) { try { if (role) localStorage.setItem("auth_role", JSON.stringify({ uid: uid, role: role })); else localStorage.removeItem("auth_role"); } catch (e) {} }

  function denied() {
    if (leaving) return;
    keepRole("", "");
    info("Bu hesabın verileri görme yetkisi yok. Yöneticinize başvurun.", "Tekrar dene", function () { location.reload(); }, true);
  }
  function wipeLocal() {
    try { ["app_companies_v1", "app_companies_v2", "app_proformas_v1", "app_containers_v1", "app_activity_v1", "app_colors_v1", "auth_role"].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
  }
  /* Çıkış: bekleyen kayıt varsa önce gönderilir, sonra cihazdaki kopya silinir */
  function signOut(force) {
    if (leaving || !auth) return;
    var wait = force ? Promise.resolve(true) : Promise.race([db.waitForPendingWrites().then(function () { return true; }), new Promise(function (r) { setTimeout(function () { r(false); }, 6000); })]);
    wait.then(function (ok) {
      if (!ok) { alert("Henüz buluta gönderilmemiş kayıtlar var. İnternete bağlanıp tekrar deneyin."); return; }
      leaving = true;
      return auth.signOut().then(function () { wipeLocal(); return db.terminate(); }).then(function () { return db.clearPersistence(); }).catch(function (e) { console.warn(e); }).then(function () { location.reload(); });
    });
  }
  /* Kalıcı silmeden önce hesap şifresi sorulur */
  function checkPassword(pass) {
    var u = auth && auth.currentUser;
    if (!u) return Promise.reject(new Error("no-user"));
    return u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, pass));
  }

  /* Bildirimlerde görünen ad: Firebase'deki ad varsa o, yoksa e-postanın @ öncesi */
  var NAMES = { sener: "Şener", mfatih: "M. Fatih" };
  function userName() {
    var u = auth && auth.currentUser; if (!u) return "";
    if (u.displayName) return u.displayName;
    var n = String(u.email || "").split("@")[0].toLowerCase();
    return NAMES[n] || n.charAt(0).toLocaleUpperCase("tr-TR") + n.slice(1);
  }

  /* onReady(role) giriş ve yetki tamamlanınca bir kez çağrılır. role: "edit" veya "view" */
  function start(onReady) {
    try { db = firebase.firestore(); auth = firebase.auth(); } catch (e) {
      console.warn(e);
      info("Bağlantı kurulamadı. İnternet bağlantısını kontrol edin.", "Tekrar dene", function () { location.reload(); });
      return;
    }
    function enter(role) {
      if (role === "none") { denied(); return; }
      if (started) return;
      started = true; openPage(); onReady(role);
    }
    auth.onAuthStateChanged(function (user) {
      if (leaving) return;
      if (!user) { if (started) { leaving = true; wipeLocal(); location.reload(); } else loginForm(); return; }
      var old = savedRole(user.uid);
      if (old) enter(old);   // hızlı açılış ve çevrimdışı çalışma; yetki arkada yeniden doğrulanır
      else { var b = document.querySelector("#authGate .a-btn"); if (!b) gate("<p>Açılıyor…</p>"); }
      findRole().then(function (role) {
        if (leaving || !auth.currentUser) return;
        if (role === "offline") { if (!old) info("İnternet bağlantısı yok veya sunucuya ulaşılamadı.", "Tekrar dene", function () { location.reload(); }, true); return; }
        if (role === "none") { wipeLocal(); denied(); return; }
        keepRole(user.uid, role);
        if (old && old !== role) { leaving = true; location.reload(); return; }
        enter(role);
      });
    });
  }
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("[data-auth-out]")) signOut(); });
  return { start: start, denied: denied, checkPassword: checkPassword, errText: errText, userName: userName };
})();
