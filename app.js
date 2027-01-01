/* İplik Takip Masası — app.js (v3)
   Veri: Firebase Firestore (tek doğru kaynak) + çevrimdışı önbellek.
   Koleksiyon adları ve konteyner alanları eski sürümle uyumludur. */

// =====================================================
// 1. AYARLAR VE SABİTLER
// =====================================================
const WAREHOUSES = ["RÜYA", "KARAMAN", "ACAR"];          // depo listesi: buradan değiştirilir

// Konteyner kapasitesi (ton): normal aralık ve mutlak üst sınır. Buradan değiştirilir.
const CAPACITY = { min: 21, max: 24.5, hard: 25 };
const DEFAULT_PLAN_TON = 22;   // siparişte konteynere yazılan hedef ton

const STAGE_ORDER = ["white", "yellow", "green", "red", "blue"];
const STAGE = {
  white:  { label: "Sipariş bekleyen" },
  yellow: { label: "Siparişte" },
  green:  { label: "Yolda" },
  red:    { label: "Limanda" },
  blue:   { label: "Depoda" }
};

const INCOTERMS = {
  FOB: { hint: "Mal yükleme limanında teslim edilir. Navlun alıcıya aittir.", freight: "Navlun alıcıda" },
  CNF: { hint: "Varış limanına kadar navlun satıcıya aittir. Sigorta alıcıdadır.", freight: "Navlun satıcıda" },
  CIF: { hint: "Navlun ve sigorta varış limanına kadar satıcıya aittir.", freight: "Navlun satıcıda" },
  EXW: { hint: "Mal satıcının deposunda teslim edilir. Tüm nakliye alıcıya aittir.", freight: "Navlun alıcıda" }
};

// =====================================================
// 2. YARDIMCILAR
// =====================================================
const $ = id => document.getElementById(id);

// Ekrana basılan her kullanıcı metni buradan geçer
function esc(s) {
  return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function todayISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function fmtDate(iso) {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? m[3] + "." + m[2] + "." + m[1] : iso;
}
function fmtShort(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? m[3] + "." + m[2] : (iso || "");
}
function daysUntil(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3]);
  const n = new Date();
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  return Math.round((t - today) / 86400000);
}
function relDays(d) {
  if (d === 0) return "bugün";
  return d > 0 ? d + " gün kaldı" : Math.abs(d) + " gün gecikti";
}
function relClass(d) { return d < 0 ? "late" : (d <= 3 ? "soon" : ""); }

function fmtNum(n) { return Number(n || 0).toLocaleString("tr-TR"); }
function fmtTon(kg) { return (Number(kg || 0) / 1000).toLocaleString("tr-TR", { maximumFractionDigits: 2 }) + " t"; }
function fmtTonRaw(t) { return Number(t || 0).toLocaleString("tr-TR", { maximumFractionDigits: 3 }); }
function nowStr() { return new Date().toLocaleString("tr-TR"); }

// "58.750 $", "58,750.50", "24500" gibi yazımları sayıya çevirir
function parseMoney(t) {
  if (t === null || t === undefined) return 0;
  let s = String(t).replace(/[^\d.,]/g, "");
  if (!s) return 0;
  const hasDot = s.includes("."), hasCom = s.includes(",");
  if (hasDot && hasCom) {
    const dec = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const thou = dec === "." ? "," : ".";
    s = s.split(thou).join("").replace(dec, ".");
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  } else if (hasCom) {
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".");
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
function fmtMoney(n) {
  const v = Number(n);
  if (n === "" || n === null || n === undefined || isNaN(v)) return "—";
  return (v || 0).toLocaleString("tr-TR", { maximumFractionDigits: 2 }) + " $";   // 0 da "0 $" görünür
}
function round2(n) { return Math.round(n * 100) / 100; }
function fmtPriceVal(n) { return Number(n || 0).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }

// Konteyner ağırlığının (kg) kapasiteye göre durumu
function capState(kg) {
  if (!kg) return null;
  const t = kg / 1000;
  if (t < CAPACITY.min) return { cls: "low", short: "Kapasite altı", text: "kapasite altı (en az " + fmtTonRaw(CAPACITY.min) + " t)" };
  if (t <= CAPACITY.max) return { cls: "ok", short: "Normal", text: "normal aralıkta" };
  if (t <= CAPACITY.hard) return { cls: "edge", short: "Üst sınırda", text: "üst sınırda (" + fmtTonRaw(CAPACITY.max) + " t üstü)" };
  return { cls: "over", short: "Kapasite aşıldı", text: "kapasite aşıldı (en çok " + fmtTonRaw(CAPACITY.hard) + " t)" };
}
function capTag(c) {
  if (stageOf(c) === "white") return "";
  const cs = capState(bestKg(c));
  return cs && cs.cls !== "ok" ? '<span class="cap cap-' + cs.cls + '">' + esc(cs.short) + "</span>" : "";
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  box: '<rect x="3" y="7" width="18" height="11" rx="1"/><path d="M7 7v11M11 7v11M15 7v11M19 7v11"/>',
  stack: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="18" height="8" rx="1"/>',
  ship: '<path d="M3 17l2 3h14l2-3H3z"/><path d="M6 17v-6h12v6M9 11V7h6v4"/>',
  anchor: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M5 12H3a9 9 0 0 0 18 0h-2M8 12h8"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  dots: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8M10 12h4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  warehouse: '<path d="M3 21V9l9-5 9 5v12M9 21v-6h6v6"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'
};
function ic(name) {
  return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
}

// =====================================================
// 3. FIREBASE
// =====================================================
const firebaseConfig = {
  apiKey: "AIzaSyCwwSwyzbCKYj2D7JEwtQe13rT_8IPg7O8",
  authDomain: "yarn-tracking-65734.firebaseapp.com",
  projectId: "yarn-tracking-65734",
  storageBucket: "yarn-tracking-65734.firebasestorage.app",
  messagingSenderId: "493441372255",
  appId: "1:493441372255:web:14bc6e52f15feca8724bea"
};

// Sadece görüntüleme yetkisi: düzenleme düğmeleri gizlenir, yazma yapılmaz (asıl engel Firestore kurallarındadır)
let readOnly = false;
const EDIT_ACTIONS = new Set(["newProforma", "newProformaFor", "editProforma", "addContainer", "archive", "restore", "deleteProforma", "deleteContainer", "openOrder", "openStatus", "openArrival", "openWarehouse", "revert", "openCompanies", "removeCompany", "openColors", "pickColor", "newColorFor", "delColor", "openDocs", "openRestore"]);

let db = null;
let companiesCol, proformasCol, containersCol, activityCol, colorsCol;

try {
  firebase.initializeApp(firebaseConfig);
  db = firebase.firestore();
  db.enablePersistence({ synchronizeTabs: true }).catch(err => console.warn("Persistence:", err.code));
  companiesCol = db.collection("yarn_companies");
  proformasCol = db.collection("yarn_proformas");
  containersCol = db.collection("yarn_containers");
  activityCol = db.collection("yarn_activity");
  colorsCol = db.collection("yarn_colors");
} catch (err) {
  db = null;
  console.warn("Firebase kullanılamıyor, yerel mod:", err);
}

const serverTs = () => (db ? firebase.firestore.FieldValue.serverTimestamp() : null);
function warnWrite(e) { console.warn("Yazma hatası:", e); }
function remoteSet(col, id, data) { if (col && !readOnly) col.doc(id).set(data, { merge: true }).catch(warnWrite); }
function remoteDelete(col, id) { if (col && !readOnly) col.doc(id).delete().catch(warnWrite); }
function remoteBatch(fn) {
  if (!db || readOnly) return;
  const b = db.batch();
  fn(b);
  b.commit().catch(warnWrite);
}

// =====================================================
// 4. DURUM
// =====================================================
function loadData(key, def) {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : def; } catch (e) { return def; }
}
function saveData(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

function companyId(name) { return String(name).replace(/\//g, "_"); }
function companyTime(c) {
  if (typeof c.order === "number") return c.order;
  if (c.createdAt && c.createdAt.seconds) return c.createdAt.seconds * 1000;
  return 0;
}
function loadCompanyDocs() {
  const v2 = loadData("app_companies_v2", null);
  if (v2) return v2;
  const v1 = loadData("app_companies_v1", ["DODHIA", "HARMONY", "AYM"]);
  return v1.map((n, i) => ({ id: companyId(n), name: n, order: i }));
}

let companyDocs = [];
let companies = [];
let proformas = loadData("app_proformas_v1", []);
let containers = loadData("app_containers_v1", []);
let activity = loadData("app_activity_v1", []);
let colors = loadData("app_colors_v1", []);   // firma bazlı renk / kod listesi
const DEVICE = (() => { let d = loadData("app_device_id", ""); if (!d) { d = "d" + Math.random().toString(36).slice(2, 8); saveData("app_device_id", d); } return d; })();

function setCompanies(docs) {
  companyDocs = docs.slice().sort((a, b) => (companyTime(a) - companyTime(b)) || String(a.name).localeCompare(String(b.name), "tr"));
  companies = companyDocs.map(c => c.name);
}
setCompanies(loadCompanyDocs());

function cacheAll() {
  saveData("app_companies_v2", companyDocs);
  saveData("app_proformas_v1", proformas);
  saveData("app_containers_v1", containers);
  saveData("app_activity_v1", activity);
  saveData("app_colors_v1", colors);
}

// Ekran durumu (filtreler, açık/kapalı bölümler)
const ui = { tab: "active", company: "all", stage: "all", q: "", expanded: new Set() };

function pfTime(p) {
  return p.timestamp || (p.createdAt && p.createdAt.seconds ? p.createdAt.seconds * 1000 : 0) || parseInt(String(p.id).replace("pf_", ""), 10) || 0;
}
// Proformalar tarihe göre: en eski üstte, en yeni altta
function pfOrder(a, b) {
  return String(a.date || "9999-99-99").localeCompare(String(b.date || "9999-99-99")) || (pfTime(a) - pfTime(b));
}
function stageOf(c) { return STAGE[c.status] ? c.status : "white"; }
function stagePriority(st) { return { white: 1, yellow: 1, green: 2, red: 3, blue: 4 }[st] || 1; }
function cntSort(a, b) {
  const pa = stagePriority(stageOf(a)), pb = stagePriority(stageOf(b));
  if (pa !== pb) return pa - pb;
  return (a.orderIndex || 0) - (b.orderIndex || 0);
}
function byIndex(a, b) { return (a.orderIndex || 0) - (b.orderIndex || 0); }
const findC = id => containers.find(c => c.id === id);
const findPf = id => proformas.find(p => p.id === id);

function orderKg(c) { return c.weightTon ? Math.round(c.weightTon * 1000) : 0; }
// Birim fiyat proformadan gelir; tutar = net kilo x birim fiyat (elle girilmez)
// İplik kodu karşılaştırma anahtarı: büyük harf, fazla boşluksuz; İ ile I aynı sayılır (KADİFE = KADIFE)
const normCode = x => String(x || "").trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " ");
const upTR = x => String(x || "").trim().toLocaleUpperCase("tr-TR");
// Fiyat kodu ile iplik kodu eşleşir mi: aynıysa veya biri diğerinin başındaki koddan ibaretse ("HE-559" = "HE-559 LACİVERT")
function codeMatch(a, b) { return !!a && !!b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " ")); }
// Proformada bazı iplikler için farklı fiyat varsa: pf.prices = [{code, price}]
const specialPrices = pf => ((pf && pf.prices) || []).filter(x => normCode(x.code) && Number(x.price) > 0);
function priceFor(pf, code) {
  const k = normCode(code);
  const sp = k ? specialPrices(pf) : [];
  const r = sp.find(x => normCode(x.code) === k) ||
    sp.filter(x => codeMatch(normCode(x.code), k)).sort((a, b) => normCode(b.code).length - normCode(a.code).length)[0];
  return r ? Number(r.price) : (pf ? Number(pf.pricePerKg) || 0 : 0);
}
// Kalem kalem tutar: her iplik kendi fiyatıyla; kalemlerde olmayan kalan kilo genel fiyatla
function costLines(pf, items, totalKg) {
  const base = pf ? Number(pf.pricePerKg) || 0 : 0;
  const lines = []; let used = 0, sum = 0;
  (items || []).forEach(it => {
    const kg = Number(it.kg) || 0; if (kg <= 0) return;
    const price = priceFor(pf, it.code);
    lines.push({ code: it.code || "", kg, price, amt: round2(kg * price), special: !!price && price !== base });
    used += kg; sum += kg * price;
  });
  const rest = totalKg - used;
  if (rest > 0.5) { lines.push({ code: "", kg: rest, price: base, amt: round2(rest * base), rest: true }); sum += rest * base; }
  return { lines, total: round2(sum) };
}
function unitOf(c) {
  const pf = findPf(c.pfId), kg = Number(c.weightKg) || 0;
  if (kg && specialPrices(pf).length) { const t = costLines(pf, c.loadedItems, kg).total; if (t) return t / kg; }
  return (pf && Number(pf.pricePerKg)) || Number(c.unitPrice) || 0;
}
function costOf(c) {
  const pf = findPf(c.pfId), kg = Number(c.weightKg) || 0;
  if (kg && specialPrices(pf).length) { const t = costLines(pf, c.loadedItems, kg).total; if (t) return t; }
  const u = unitOf(c); return kg && u ? round2(kg * u) : parseMoney(c.totalCost);
}
// Sipariş aşamasında tahmini tutar (iplik bazlı fiyatlarla)
function estOf(c) {
  const pf = findPf(c.pfId); if (!pf) return 0;
  const kg = orderKg(c);
  if (specialPrices(pf).length && (c.orderItems || []).length) return costLines(pf, c.orderItems.map(o => ({ code: o.code, kg: (Number(o.ton) || 0) * 1000 })), kg).total;
  return pf.pricePerKg ? kg * pf.pricePerKg : 0;
}
function specialChips(pf) {
  return specialPrices(pf).map(x => '<span class="pf-price sp-price">' + esc(x.code) + ": " + fmtPriceVal(Number(x.price)) + " $/kg</span>").join("");
}
// Ön ödeme (avans): firmaya önceden yatırılan, konteyner bedelinden düşülür
const advanceOf = c => Number(c.advance) || 0;
const balanceOf = c => { const v = costOf(c); return v ? round2(v - advanceOf(c)) : 0; };
function cartonsOf(c) { return (c.loadedItems || []).reduce((a, it) => a + (Number(it.cartons) || 0), 0); }
function docLabel(c) { const d = c.docsStatus || "pending"; return d === "received" ? "Tamam" : d === "partial" ? "Eksik" : "Bekleniyor"; }
function bestKg(c) {
  const st = stageOf(c);
  if (st === "white" || st === "yellow") return orderKg(c);
  return c.weightKg || orderKg(c);
}

function updateContainer(id, patch) {
  const c = findC(id);
  if (!c) return;
  Object.assign(c, patch);
  cacheAll();
  remoteSet(containersCol, id, patch);
}

// =====================================================
// Değişiklik kaydı (bildirimler) ve konteyner detayı
// =====================================================
function logAct(text, kind) {
  const at = Date.now();
  const e = { id: "act_" + at + "_" + Math.random().toString(36).slice(2, 5), at, text, kind: kind || "", by: DEVICE, user: KaleAuth.userName() };
  activity.unshift(e);
  activity = activity.slice(0, 200);
  saveData("app_activity_v1", activity);
  remoteSet(activityCol, e.id, e);
  renderBell();
}
const pad2 = n => String(n).padStart(2, "0");
function fmtDateTime(ts) { const d = new Date(ts); return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
function unseenCount() { const seen = loadData("app_act_seen", 0); return activity.filter(e => e.at > seen && e.by !== DEVICE).length; }
function renderBell() {
  const b = $("bellN"); if (!b) return;
  const n = unseenCount();
  b.hidden = !n; b.textContent = n > 99 ? "99+" : n;
}
function openActivity() {
  const prev = loadData("app_act_seen", 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dayLabel = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); const diff = Math.round((today - d) / 86400000); return diff === 0 ? "Bugün" : diff === 1 ? "Dün" : fmtDateTime(ts).slice(0, 10); };
  let html = "", last = "";
  activity.slice(0, 80).forEach(e => {
    const dl = dayLabel(e.at);
    if (dl !== last) { html += '<div class="act-day">' + esc(dl) + "</div>"; last = dl; }
    const isNew = e.at > prev && e.by !== DEVICE;
    html += '<div class="act-i k-' + esc(e.kind || "x") + (isNew ? " new" : "") + '"><span class="act-t">' + esc(fmtDateTime(e.at).slice(11)) + '</span><span class="act-x">' + esc(e.text) + (e.user ? '<span class="act-u">' + esc(e.user) + "</span>" : "") + "</span>" + (isNew ? '<span class="act-new">yeni</span>' : "") + "</div>";
  });
  $("activityList").innerHTML = html || '<p class="sheet-sub">Henüz kayıtlı değişiklik yok. Bundan sonraki ekleme ve değişiklikler burada tarihiyle görünür.</p>';
  saveData("app_act_seen", Date.now());
  renderBell();
  showModal("modalActivity");
}

function detailHtml(c) {
  const st = stageOf(c), pf = findPf(c.pfId) || {};
  const loaded = st === "green" || st === "red" || st === "blue";
  const rows = [];
  const R = (l, v) => { if (v !== "" && v != null) rows.push('<div class="dt-r"><span>' + esc(l) + "</span><b>" + v + "</b></div>"); };
  R("Aşama", '<span class="stchip">' + STAGE[st].label + "</span>");
  R("Konteyner no", c.no ? esc(c.no) : "");
  R("Hat / nakliye", esc(c.shippingLine || ""));
  R("B/L no", esc(c.blNo || ""));
  const kg = loaded ? Number(c.weightKg) || 0 : orderKg(c);
  R(loaded ? "Net kilo" : "Planlanan miktar", kg ? (loaded ? fmtNum(kg) + " kg" : fmtTon(kg)) : "");
  R("Karton", cartonsOf(c) ? fmtNum(cartonsOf(c)) : "");
  const cost = loaded ? costOf(c) : 0, u = unitOf(c), extra = Number(c.extraCost) || 0;
  R("Kilo fiyatı", u ? fmtPriceVal(u) + " $/kg" : "");
  R("Toplam tutar", cost ? fmtMoney(cost) : "");
  R("Ek masraf", extra ? fmtMoney(extra) : "");
  if (loaded && advanceOf(c)) { R("Ön ödeme", fmtMoney(advanceOf(c))); R("Kalan ödeme", fmtMoney(balanceOf(c))); }
  R("Hesap notu", esc(c.calcNote || ""));
  R("Sipariş tarihi", c.orderDate ? esc(fmtDate(c.orderDate)) : "");
  R("Yükleme tarihi", c.loadingDate ? esc(fmtDate(c.loadingDate)) : "");
  if (c.arrivalDate) { const d = daysUntil(c.arrivalDate); R(st === "green" ? "Tahmini varış" : "Varış", esc(fmtDate(c.arrivalDate)) + (st === "green" && d !== null ? ' <span class="' + relClass(d) + '">(' + esc(relDays(d)) + ")</span>" : "")); }
  else if (st === "green") R("Tahmini varış", '<span class="muted">girilmedi</span>');
  if (st === "blue") R("Depo teslimi", esc((c.warehouseName || "") + " " + fmtDate(c.warehouseDate)));
  if (loaded) R("Evrak", esc(docLabel(c)) + (c.docsDate ? " · " + esc(fmtDate(c.docsDate)) : ""));
  R("Evrak notu", esc(c.docsNote || ""));
  const items = loaded && c.loadedItems && c.loadedItems.length ? c.loadedItems.map(i => [i.code, fmtNum(i.kg) + " kg", i.cartons ? fmtNum(i.cartons) + " karton" : ""])
    : (c.orderItems || []).map(i => [i.code, fmtTonRaw(i.ton) + " t", ""]);
  const tbl = items.length ? '<div class="dt-h">İplik kalemleri</div><table class="dt-items">' + items.map(i => "<tr><td>" + esc(i[0]) + "</td><td>" + esc(i[1]) + "</td><td>" + esc(i[2]) + "</td></tr>").join("") + "</table>" : "";
  return '<div class="dt s-' + st + '">' + rows.join("") + tbl + "</div>";
}
function showCntDetail(id) {
  const c = findC(id); if (!c) return;
  const pf = findPf(c.pfId) || {};
  $("detailTitle").textContent = "Konteyner " + c.order + (c.no ? " · " + c.no : "");
  $("detailSub").textContent = (pf.supplier || c.supplier || "") + " / " + (pf.no || c.pfNo || "") + (pf.incoterm ? " · " + pf.incoterm : "");
  $("detailBody").innerHTML = detailHtml(c) + '<button class="btn btn-ghost btn-block" style="margin-top:14px;" data-action="goRow" data-id="' + esc(c.id) + '">Listede göster</button>';
  showModal("modalDetail");
}
function goRow(id) {
  hideModal("modalDetail");
  ui.tab = "active"; ui.stage = "all"; ui.q = ""; ui.company = "all"; $("searchInput").value = "";
  renderAll();
  const row = document.querySelector('.crow[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
  if (row) { row.scrollIntoView({ behavior: "smooth", block: "center" }); row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 2200); }
}

function blankContainer(pf, idx, total, stamp) {
  return {
    id: "cnt_" + stamp + "_" + idx,
    pfId: pf.id, supplier: pf.supplier, pfNo: pf.no, pfDate: pf.date || "",
    order: idx + " / " + total, orderIndex: idx,
    no: "", shippingLine: "", blNo: "", weightTon: 0, weightKg: 0, totalCost: "", unitPrice: 0, extraCost: 0, advance: 0, calcNote: "", docsStatus: "pending", docsDate: "", docsNote: "",
    orderDate: "", orderItems: [], loadedItems: [], details: "",
    status: "white", loadingDate: "", arrivalDate: "", warehouseDate: "", warehouseName: "",
    statusBeforeWarehouse: ""
  };
}

// Bir proformanın konteyner sıra numaralarını 1..n olarak yeniden yazar
function renumber(pfId) {
  const list = containers.filter(c => c.pfId === pfId).sort(byIndex);
  list.forEach((c, i) => { c.orderIndex = i + 1; c.order = (i + 1) + " / " + list.length; });
  return list;
}

function setBadge(online) {
  const b = $("syncBadge");
  if (!b) return;
  if (!db) { b.className = "sync"; b.innerText = "Yerel mod"; return; }
  b.className = "sync" + (online ? " online" : "");
  b.innerText = online ? "Bulut senkron" : "Çevrimdışı";
}

// =====================================================
// 5. PENCERELER, BİLDİRİM, ONAY, PIN
// =====================================================
const formSnap = {};
function formState(id) {
  return JSON.stringify([...$(id).querySelectorAll("input, select, textarea")].filter(i => i.type !== "search").map(i => i.type === "checkbox" ? i.checked : i.value));
}
function showModal(id) {
  $(id).classList.add("open");
  if (SAVE_LABELS[id]) formSnap[id] = formState(id);   // açılıştaki hali: kapatırken değişiklik var mı diye bakılır
}
function hideModal(id) { $(id).classList.remove("open"); }
function closeAllModals() { document.querySelectorAll(".modal.open").forEach(m => m.classList.remove("open")); }

function toast(msg, kind) {
  const t = document.createElement("div");
  t.className = "toast" + (kind ? " " + kind : "");
  t.textContent = msg;
  $("toasts").appendChild(t);
  requestAnimationFrame(() => t.classList.add("in"));
  setTimeout(() => { t.classList.remove("in"); setTimeout(() => t.remove(), 300); }, kind === "err" ? 4200 : 2600);
}

let confirmResolve = null;
function askConfirm(opt) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    $("confirmTitle").textContent = opt.title;
    $("confirmText").textContent = opt.text || "";
    const ok = $("confirmOk");
    ok.textContent = opt.okText || "Onayla";
    ok.className = "btn " + (opt.danger ? "btn-danger" : "btn-primary");
    showModal("modalConfirm");
  });
}
function resolveConfirm(v) {
  hideModal("modalConfirm");
  if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(v); }
}

// ---- Kaydetme onayı: Kaydet / Kaydetme / İptal ----
let saveResolve = null;
const SAVE_LABELS = { modalProforma: "Proforma bilgileri", modalOrder: "Sipariş bilgileri", modalStatus: "Yükleme bilgileri", modalArrival: "Varış bilgisi", modalWarehouse: "Depo teslim bilgisi", modalDocs: "Evrak durumu" };
function askSave(label, text) {
  return new Promise(resolve => {
    if (saveResolve) { resolve("cancel"); return; }   // zaten soruluyor
    saveResolve = resolve;
    $("saveText").textContent = text || (label + " kaydedilecek. “Kaydetme” derseniz yaptığınız değişiklikler atılır ve pencere kapanır.");
    showModal("modalSave");
    setTimeout(() => { const b = $("saveYes"); if (b) b.focus(); }, 30);
  });
}
function resolveSave(v) {
  hideModal("modalSave");
  if (saveResolve) { const r = saveResolve; saveResolve = null; r(v); }
}
// Doğrulama geçtikten sonra, kayıttan hemen önce çağrılır. true = kaydet.
let saveAlreadyAsked = false;   // kapatırken "Kaydet" dendiyse aynı soru ikinci kez sorulmaz
async function confirmSave(modalId) {
  if (saveAlreadyAsked) { saveAlreadyAsked = false; return true; }
  const r = await askSave(SAVE_LABELS[modalId] || "Değişiklikler");
  if (r === "save") return true;
  if (r === "discard") { hideModal(modalId); toast("Değişiklikler kaydedilmedi"); }
  return false;   // iptal: pencere açık kalır
}

// ✕ veya Esc: değişiklik yapıldıysa önce sorulur
const SUBMITS = { modalProforma: () => saveProforma(), modalOrder: () => submitOrder(), modalStatus: () => submitStatus(), modalArrival: () => submitArrival(), modalWarehouse: () => submitWarehouse(), modalDocs: () => submitDocs() };
async function requestClose(id) {
  if (!SAVE_LABELS[id] || formSnap[id] === undefined || formState(id) === formSnap[id]) { hideModal(id); return; }
  const r = await askSave(SAVE_LABELS[id], "Bu pencerede kaydedilmemiş değişiklikler var. Kaydedilsin mi? “Kaydetme” derseniz değişiklikler atılır ve pencere kapanır.");
  if (r === "discard") { hideModal(id); toast("Değişiklikler kaydedilmedi"); }
  else if (r === "save") {
    saveAlreadyAsked = true;
    try { await SUBMITS[id](); } finally { saveAlreadyAsked = false; }
  }
}

let pendingDeletionAction = null;
function requestPinProtectedAction(cb) {
  pendingDeletionAction = cb;
  const pin = $("inputPinCode");
  pin.value = "";
  $("pinErrorMsg").style.display = "none";
  showModal("modalPinAuth");
  setTimeout(() => pin.focus(), 100);
}
let pinChecking = false;
// Kalıcı silme, giriş yapan hesabın şifresiyle onaylanır (şifre Firebase'de doğrulanır)
async function validateAndExecutePin() {
  const err = $("pinErrorMsg"), pass = $("inputPinCode").value, action = pendingDeletionAction;
  if (pinChecking) return;
  if (!pass) { err.textContent = "Şifrenizi yazın."; err.style.display = "block"; return; }
  pinChecking = true;
  err.style.display = "none";
  try {
    await KaleAuth.checkPassword(pass);
  } catch (e) {
    const t = KaleAuth.errText(e);
    err.textContent = t.startsWith("E-posta") ? "Şifre yanlış." : t;
    err.style.display = "block";
    return;
  } finally { pinChecking = false; }
  $("inputPinCode").value = "";
  // Kontrol sürerken pencere kapatıldıysa (Vazgeç / Esc) silme yapılmaz
  if (!$("modalPinAuth").classList.contains("open") || pendingDeletionAction !== action) return;
  hideModal("modalPinAuth");
  pendingDeletionAction = null;
  if (typeof action === "function") action();
}

// =====================================================
// 6. FİRMALAR
// =====================================================
function openCompanies() { updateCompanyList(); showModal("modalCompany"); setTimeout(() => $("inputCompName").focus(), 80); }

function addCompany() {
  const inp = $("inputCompName");
  const val = inp.value.trim().toLocaleUpperCase("tr-TR");
  if (!val) { toast("Firma adını yazın.", "err"); return; }
  if (companies.includes(val)) { toast("Bu firma zaten kayıtlı.", "err"); return; }

  const id = companyId(val);
  const order = Date.now();
  setCompanies(companyDocs.concat([{ id, name: val, order }]));
  cacheAll();
  inp.value = "";
  updateCompanyList();
  renderAll();
  toast(val + " eklendi");
  logAct("Firma eklendi — " + val, "pf");
  remoteSet(companiesCol, id, { name: val, order, createdAt: serverTs() });
}

async function removeCompany(name) {
  if (proformas.some(p => p.supplier === name && !p.isArchived)) {
    toast(name + " firmasının aktif proforması var. Önce arşivleyin.", "err");
    return;
  }
  const ok = await askConfirm({ title: name + " silinsin mi?", text: "Firma listeden kalkar. Arşivdeki kayıtları etkilenmez.", okText: "Evet, sil", danger: true });
  if (!ok) return;
  const doc = companyDocs.find(c => c.name === name);
  setCompanies(companyDocs.filter(c => c.name !== name));
  if (ui.company === name) ui.company = "all";
  cacheAll();
  updateCompanyList();
  renderAll();
  logAct("Firma silindi — " + name, "del");
  if (doc) remoteDelete(companiesCol, doc.id);
}

function updateCompanyList() {
  $("companyList").innerHTML = companies.map(c =>
    '<div class="list-row"><span>' + esc(c) + '</span><button class="btn btn-ghost btn-sm" data-action="removeCompany" data-name="' + esc(c) + '">Sil</button></div>'
  ).join("") || '<p class="sheet-sub">Henüz firma yok.</p>';
}

// =====================================================
// 7. PROFORMA (OLUŞTUR / DÜZENLE / KONTEYNER EKLE / ARŞİV / SİL)
// =====================================================
let editingPfId = null;

function updateIncotermHelp() {
  const v = $("pfIncoterm").value;
  $("pfIncotermHelp").textContent = v && INCOTERMS[v] ? INCOTERMS[v].hint : "";
}

function addPriceRow(code, price) {
  $("pfPriceRows").appendChild(buildYarnRow("pf-pcode", "pf-pprice", "$/kg", "0.0001", code, price, updatePfEstimate));
}
function readPriceRows() {
  const out = [];
  document.querySelectorAll("#pfPriceRows .yarn-row").forEach(r => {
    const code = r.querySelector(".pf-pcode").value.trim(), price = parseFloat(r.querySelector(".pf-pprice").value) || 0;
    if (code || price) out.push({ code, price });
  });
  return out;
}
function updatePfEstimate() {
  const n = parseInt($("pfTotal").value, 10) || 0;
  const plan = parseFloat($("pfPlanTon").value) || 0;
  const price = parseFloat($("pfPriceKg").value) || 0;
  const parts = [];
  if (n && plan) parts.push(n + " konteyner × " + fmtTonRaw(plan) + " t = " + fmtTonRaw(n * plan) + " t");
  if (n && plan && price && !readPriceRows().length) parts.push("tahmini " + fmtMoney(n * plan * 1000 * price));
  let txt = parts.join(" → ");
  const cs = capState(plan * 1000);
  if (cs && cs.cls !== "ok") txt += (txt ? " · " : "") + "plan " + cs.text;
  $("pfEstimate").textContent = txt;
}

function openProformaModal(pfId, presetSupplier) {
  if (!companies.length) {
    toast("Önce bir firma ekleyin.", "err");
    openCompanies();
    return;
  }
  editingPfId = pfId || null;
  const sel = $("pfSupplierSelect");
  sel.innerHTML = companies.map(c => '<option value="' + esc(c) + '">' + esc(c) + "</option>").join("");
  $("pfError").style.display = "none";

  if (editingPfId) {
    const p = findPf(editingPfId);
    if (!p) return;
    $("pfModalTitle").textContent = "Proformayı düzenle";
    $("pfModalSub").textContent = p.supplier + " firması. Konteyner sayısını artırabilir veya boş konteynerleri azaltabilirsiniz.";
    if (!companies.includes(p.supplier)) sel.innerHTML += '<option value="' + esc(p.supplier) + '">' + esc(p.supplier) + "</option>";
    sel.value = p.supplier;
    sel.disabled = true;
    $("pfNumber").value = p.no || "";
    $("pfDate").value = p.date || "";
    $("pfIncoterm").value = p.incoterm || "";
    $("pfTotal").value = containers.filter(c => c.pfId === p.id).length || p.total;
    $("pfTotal").disabled = false;
    $("pfPriceKg").value = p.pricePerKg || "";
    $("pfPriceRows").innerHTML = ""; (p.prices || []).forEach(x => addPriceRow(x.code, x.price));
    $("pfPlanTon").value = p.planTon || DEFAULT_PLAN_TON;
    $("pfNote").value = p.note || "";
    $("pfSaveBtn").textContent = "Değişiklikleri kaydet";
  } else {
    $("pfModalTitle").textContent = "Yeni proforma";
    $("pfModalSub").textContent = "Konteynerler otomatik oluşturulur";
    sel.disabled = false;
    if (presetSupplier && companies.includes(presetSupplier)) sel.value = presetSupplier;
    else if (ui.company !== "all" && companies.includes(ui.company)) sel.value = ui.company;
    $("pfNumber").value = "";
    $("pfDate").value = todayISO();
    $("pfIncoterm").value = "";
    $("pfTotal").value = 3;
    $("pfTotal").disabled = false;
    $("pfPriceKg").value = "";
    $("pfPriceRows").innerHTML = "";
    $("pfPlanTon").value = DEFAULT_PLAN_TON;
    $("pfNote").value = "";
    $("pfSaveBtn").textContent = "Proformayı kaydet";
  }
  updateIncotermHelp();
  updatePfEstimate();
  showModal("modalProforma");
}

async function saveProforma() {
  const supplier = $("pfSupplierSelect").value;
  const no = $("pfNumber").value.trim().toUpperCase();
  const date = $("pfDate").value;
  const incoterm = $("pfIncoterm").value;
  const total = parseInt($("pfTotal").value, 10);
  const pricePerKg = parseFloat($("pfPriceKg").value) || 0;
  const planTon = parseFloat($("pfPlanTon").value) || DEFAULT_PLAN_TON;
  const note = $("pfNote").value.trim();
  const prices = readPriceRows().map(x => ({ code: x.code, price: x.price }));
  const err = $("pfError");

  const fail = msg => { err.textContent = msg; err.style.display = "block"; };
  if (!supplier) return fail("Firma seçin.");
  if (!no) return fail("Proforma numarasını yazın.");
  if (!incoterm) return fail("Teslim şeklini seçin (FOB, CNF...).");
  if (!total || total < 1) return fail("Konteyner sayısı en az 1 olmalı.");
  for (const x of prices) { if (!x.code || !(x.price > 0)) return fail("Farklı fiyatlı iplik satırında hem iplik kodu hem fiyat olmalı."); }
  if (new Set(prices.map(x => normCode(x.code))).size !== prices.length) return fail("Aynı iplik kodu iki kez yazılmış.");
  if (!pricePerKg && !prices.length) { /* fiyat girilmeyebilir */ }
  err.style.display = "none";

  if (editingPfId) {
    const p = findPf(editingPfId);
    if (!p) return;
    const mine = containers.filter(c => c.pfId === p.id).sort(byIndex);
    const diff = total - mine.length;
    let removed = [];
    if (diff < 0) {
      // Sadece detayı hiç girilmemiş (beyaz) konteynerler, sondan başlayarak silinir
      const empties = mine.filter(c => stageOf(c) === "white").sort((a, b) => (b.orderIndex || 0) - (a.orderIndex || 0));
      if (empties.length < -diff) return fail("Detayı girilmiş konteynerler silinemez. Konteyner sayısı en az " + (mine.length - empties.length) + " olmalı.");
      removed = empties.slice(0, -diff);
      const ok = await askConfirm({ title: removed.length + " boş konteyner silinsin mi?", text: "Sipariş detayı girilmemiş son konteynerler kaldırılacak.", okText: "Evet, sil", danger: true });
      if (!ok) return;
    }
    if (!(await confirmSave("modalProforma"))) return;
    err.style.display = "none";
    const relabel = p.no !== no || (p.date || "") !== (date || "");
    const patch = { no, date, incoterm, pricePerKg, prices, planTon, note };
    Object.assign(p, patch);
    const stampE = Date.now();
    const added = [];
    if (diff > 0) {
      const start = mine.reduce((m, c) => Math.max(m, c.orderIndex || 0), 0);
      for (let k = 1; k <= diff; k++) added.push(blankContainer(p, start + k, 0, stampE + k));
      containers = containers.concat(added);
    }
    if (removed.length) {
      const gone = new Set(removed.map(c => c.id));
      containers = containers.filter(c => !gone.has(c.id));
    }
    const list = renumber(p.id);
    p.total = list.length;
    patch.total = p.total;
    if (relabel) list.forEach(c => { c.pfNo = no; c.pfDate = date; });
    cacheAll();
    hideModal("modalProforma");
    renderAll();
    toast(diff > 0 ? "Proforma güncellendi, " + diff + " konteyner eklendi" : diff < 0 ? "Proforma güncellendi, " + removed.length + " konteyner silindi" : "Proforma güncellendi");
    logAct("Proforma düzenlendi — " + p.supplier + " / " + no + (diff > 0 ? " (+" + diff + " konteyner)" : diff < 0 ? " (−" + removed.length + " konteyner)" : ""), "pf");
    remoteBatch(b => {
      b.set(proformasCol.doc(p.id), patch, { merge: true });
      removed.forEach(c => b.delete(containersCol.doc(c.id)));
      list.forEach(c => {
        if (added.some(a => a.id === c.id)) b.set(containersCol.doc(c.id), Object.assign({}, c, { createdAt: serverTs() }));
        else b.set(containersCol.doc(c.id), relabel ? { orderIndex: c.orderIndex, order: c.order, pfNo: no, pfDate: date } : { orderIndex: c.orderIndex, order: c.order }, { merge: true });
      });
    });
    return;
  }

  if (!(await confirmSave("modalProforma"))) return;
  const stamp = Date.now();
  const pf = { id: "pf_" + stamp, supplier, no, date, incoterm, total, pricePerKg, prices, planTon, note, isArchived: false, timestamp: stamp };
  const list = [];
  for (let i = 1; i <= total; i++) list.push(blankContainer(pf, i, total, stamp));

  proformas.unshift(pf);
  containers = containers.concat(list);
  cacheAll();
  hideModal("modalProforma");
  ui.tab = "active";
  renderAll();
  toast(no + " oluşturuldu, " + total + " konteyner eklendi");
  logAct("Yeni proforma — " + supplier + " / " + no + " (" + total + " konteyner)", "pf");

  remoteBatch(b => {
    b.set(proformasCol.doc(pf.id), Object.assign({}, pf, { createdAt: serverTs() }));
    list.forEach(c => b.set(containersCol.doc(c.id), Object.assign({}, c, { createdAt: serverTs() })));
  });
}

function addContainerToProforma(pfId) {
  const pf = findPf(pfId);
  if (!pf) return;
  const existing = containers.filter(c => c.pfId === pfId);
  const idx = existing.reduce((m, c) => Math.max(m, c.orderIndex || 0), 0) + 1;
  const stamp = Date.now();
  const fresh = blankContainer(pf, idx, existing.length + 1, stamp);
  containers.push(fresh);
  const list = renumber(pfId);
  pf.total = list.length;
  cacheAll();
  renderAll();
  toast("Konteyner eklendi (" + list.length + " adet)");
  logAct("Konteyner eklendi — " + pf.supplier + " / " + pf.no + " (" + list.length + " adet)", "pf");
  remoteBatch(b => {
    b.set(proformasCol.doc(pf.id), { total: pf.total }, { merge: true });
    list.forEach(c => {
      if (c.id === fresh.id) b.set(containersCol.doc(c.id), Object.assign({}, c, { createdAt: serverTs() }));
      else b.set(containersCol.doc(c.id), { orderIndex: c.orderIndex, order: c.order }, { merge: true });
    });
  });
}

async function toggleArchive(pfId, archive) {
  const p = findPf(pfId);
  if (!p) return;
  const ok = await askConfirm(archive
    ? { title: p.no + " arşive taşınsın mı?", text: "Tüm konteynerleriyle birlikte arşive gider. İstediğiniz zaman geri alabilirsiniz.", okText: "Arşive taşı" }
    : { title: p.no + " panoya dönsün mü?", text: "Proforma aktif listeye geri gelir.", okText: "Panoya al" });
  if (!ok) return;
  p.isArchived = archive;
  cacheAll();
  renderAll();
  toast(archive ? "Arşive taşındı" : "Panoya alındı");
  logAct((archive ? "Arşive taşındı" : "Panoya alındı") + " — " + p.supplier + " / " + p.no, "pf");
  remoteSet(proformasCol, pfId, { isArchived: archive });
}

function permanentDeleteProforma(id) {
  requestPinProtectedAction(() => {
    const pfx = findPf(id);
    if (!pfx) return;
    const cntIds = containers.filter(c => c.pfId === id).map(c => c.id);
    proformas = proformas.filter(p => p.id !== id);
    containers = containers.filter(c => c.pfId !== id);
    cacheAll();
    renderAll();
    toast("Proforma kalıcı olarak silindi");
    logAct("Proforma silindi — " + pfx.supplier + " / " + pfx.no, "del");
    remoteBatch(b => {
      b.delete(proformasCol.doc(id));
      cntIds.forEach(cid => b.delete(containersCol.doc(cid)));
    });
  });
}

function permanentDeleteContainer(id) {
  requestPinProtectedAction(() => {
    const c = findC(id);
    if (!c) return;
    const pf = findPf(c.pfId);
    const lbl = cntLabel(c);
    containers = containers.filter(x => x.id !== id);
    const remaining = renumber(c.pfId);
    const pfGone = pf && remaining.length === 0;
    if (pfGone) proformas = proformas.filter(p => p.id !== pf.id);
    else if (pf) pf.total = remaining.length;
    cacheAll();
    renderAll();
    toast("Konteyner kalıcı olarak silindi");
    logAct("Konteyner silindi — " + lbl, "del");
    remoteBatch(b => {
      b.delete(containersCol.doc(id));
      if (pfGone) b.delete(proformasCol.doc(pf.id));
      else if (pf) {
        b.set(proformasCol.doc(pf.id), { total: pf.total }, { merge: true });
        remaining.forEach(x => b.set(containersCol.doc(x.id), { orderIndex: x.orderIndex, order: x.order }, { merge: true }));
      }
    });
  });
}

// =====================================================
// 8. KONTEYNER AŞAMALARI
// =====================================================
function cntLabel(c) {
  const pf = findPf(c.pfId);
  return (pf ? pf.supplier + " / " + pf.no : c.pfNo || "") + " / Konteyner " + c.order;
}

function buildYarnRow(codeClass, valClass, placeholder, step, code, val, onChange, third) {
  const div = document.createElement("div");
  div.className = "yarn-row";
  const i1 = document.createElement("input");
  i1.type = "text"; i1.placeholder = "İplik / renk kodu"; i1.className = codeClass; i1.value = code || "";
  const i2 = document.createElement("input");
  i2.type = "number"; i2.step = step; i2.placeholder = placeholder; i2.className = valClass; i2.value = val ? val : "";
  let i3 = null;
  if (third) {
    i3 = document.createElement("input");
    i3.type = "number"; i3.step = "1"; i3.min = "0"; i3.placeholder = third.ph; i3.className = third.cls; i3.value = third.val ? third.val : "";
  }
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "icon-btn"; btn.textContent = "✕"; btn.setAttribute("aria-label", "Satırı sil");
  btn.addEventListener("click", () => { div.remove(); onChange(); });
  div.append.apply(div, i3 ? [i1, i2, i3, btn] : [i1, i2, btn]);
  return div;
}

function addOrderRow(code, ton, locked) {
  const row = buildYarnRow("order-code-input", "order-ton-input", "Ton", "0.01", code, ton, () => { updateOrderTotal(); renderOrderChips(); });
  const ci = row.querySelector(".order-code-input");
  if (locked) { ci.readOnly = true; ci.classList.add("locked"); }
  $("orderItemsContainer").appendChild(row);
  updateOrderTotal();
  renderOrderChips();
  return row;
}

// ---- Renk listesi (firma bazlı) ----
const colorLabel = col => (col.code + " " + (col.name || "")).trim();
function colorsOf(supplier) {
  return colors.filter(c => c.supplier === supplier).sort((a, b) => String(a.code).localeCompare(String(b.code), "tr", { numeric: true }));
}
function orderSupplier() { const c = findC($("orderCntId").value); return c ? c.supplier : ""; }
function renderOrderChips() {
  const box = $("orderChips"); if (!box) return;
  const list = colorsOf(orderSupplier());
  const q = ($("orderChipSearch").value || "").trim().toLocaleLowerCase("tr-TR");
  const used = new Set([...document.querySelectorAll("#orderItemsContainer .order-code-input")].map(i => i.value.trim().toUpperCase()));
  $("orderChipSearch").hidden = list.length <= 12;
  const shown = q ? list.filter(c => colorLabel(c).toLocaleLowerCase("tr-TR").includes(q)) : list;
  box.innerHTML = shown.map(c => '<button type="button" class="pick' + (used.has(colorLabel(c).toUpperCase()) ? " on" : "") + '" data-action="pickColor" data-id="' + esc(c.id) + '"><b>' + esc(c.code) + "</b>" + (c.name ? "<span>" + esc(c.name) + "</span>" : "") + "</button>").join("") +
    '<button type="button" class="pick add" data-action="newColorFor">+ ' + (list.length ? "Yeni renk" : "Renk listesi oluştur") + "</button>";
  $("orderChipNote").textContent = list.length ? "" : "Bu firma için henüz renk listesi yok. “Renk listesi oluştur” ile bir kez ekleyin, sonra sadece dokunursunuz.";
}
function pickColor(id) {
  const col = colors.find(c => c.id === id); if (!col) return;
  const label = colorLabel(col).toUpperCase();
  let found = null;
  document.querySelectorAll("#orderItemsContainer .yarn-row").forEach(r => { if (r.querySelector(".order-code-input").value.trim().toUpperCase() === label) found = r; });
  if (found) { const t = found.querySelector(".order-ton-input"); t.focus(); t.select(); return; }
  // boş bırakılmış (kodsuz) satır varsa önce onu temizle
  document.querySelectorAll("#orderItemsContainer .yarn-row").forEach(r => { if (!r.querySelector(".order-code-input").value.trim() && !(parseFloat(r.querySelector(".order-ton-input").value) > 0)) r.remove(); });
  let sum = 0; document.querySelectorAll("#orderItemsContainer .order-ton-input").forEach(i => { sum += parseFloat(i.value) || 0; });
  const c = findC($("orderCntId").value), pf = c && findPf(c.pfId);
  const rem = Math.round(((pf && pf.planTon || DEFAULT_PLAN_TON) - sum) * 100) / 100;
  const row = addOrderRow(colorLabel(col), rem > 0 ? rem : "", true);
  const t = row.querySelector(".order-ton-input"); t.focus(); t.select();
}

// ---- Renkler penceresi ----
function openColors(supplier) {
  const sel = $("colSupplier");
  sel.innerHTML = companies.map(c => '<option value="' + esc(c) + '">' + esc(c) + "</option>").join("");
  sel.value = supplier && companies.includes(supplier) ? supplier : (ui.company !== "all" && companies.includes(ui.company) ? ui.company : companies[0] || "");
  renderColors();
  showModal("modalColors");
}
function renderColors() {
  const sup = $("colSupplier").value;
  const list = colorsOf(sup);
  $("colList").innerHTML = list.map(c => '<div class="list-row"><span><b class="mono">' + esc(c.code) + "</b> " + esc(c.name || "") + '</span><button class="btn btn-ghost btn-sm" data-action="delColor" data-id="' + esc(c.id) + '">Sil</button></div>').join("") ||
    '<p class="sheet-sub">' + (sup ? esc(sup) + " için henüz renk yok." : "Önce bir firma ekleyin.") + "</p>";
  if ($("modalOrder").classList.contains("open")) renderOrderChips();
}
function addColorRecord(supplier, code, name) {
  code = String(code || "").trim().toLocaleUpperCase("tr-TR"); name = String(name || "").trim().toLocaleUpperCase("tr-TR");
  if (!supplier || !code) return null;
  if (colors.some(c => c.supplier === supplier && String(c.code).toUpperCase() === code)) return false;
  const rec = { id: "col_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6), supplier, code, name, at: Date.now() };
  colors.push(rec);
  remoteSet(colorsCol, rec.id, rec);
  return rec;
}
function addColor() {
  const sup = $("colSupplier").value, code = $("colCode").value, name = $("colName").value;
  if (!sup) { toast("Önce firma seçin.", "err"); return; }
  if (!code.trim()) { toast("Kodu yazın.", "err"); return; }
  const r = addColorRecord(sup, code, name);
  if (r === false) { toast("Bu kod bu firmada zaten var.", "err"); return; }
  cacheAll();
  logAct("Renk eklendi — " + sup + ": " + colorLabel(r), "pf");
  $("colCode").value = ""; $("colName").value = ""; $("colCode").focus();
  renderColors();
}
function addColorsBulk() {
  const sup = $("colSupplier").value;
  if (!sup) { toast("Önce firma seçin.", "err"); return; }
  let added = 0, dup = 0;
  $("colBulk").value.split(/\r?\n/).forEach(line => {
    const l = line.trim(); if (!l) return;
    let parts = l.split(/\t|;|,|\s+[-–—]\s+/).map(x => x.trim()).filter(Boolean);
    if (parts.length < 2) { const m = l.match(/^(\S+)\s+(.+)$/); parts = m ? [m[1], m[2]] : [l]; }
    const r = addColorRecord(sup, parts[0], parts.slice(1).join(" "));
    if (r === false) dup++; else if (r) added++;
  });
  if (added) { cacheAll(); logAct("Renk listesine " + added + " renk eklendi — " + sup, "pf"); }
  $("colBulk").value = "";
  renderColors();
  toast(added + " renk eklendi" + (dup ? ", " + dup + " tanesi zaten vardı" : ""), added ? "" : "err");
}
async function removeColor(id) {
  const col = colors.find(c => c.id === id); if (!col) return;
  const ok = await askConfirm({ title: colorLabel(col) + " silinsin mi?", text: "Sadece renk listesinden kalkar; daha önce girdiğiniz siparişler etkilenmez.", okText: "Evet, sil", danger: true });
  if (!ok) return;
  colors = colors.filter(c => c.id !== id);
  remoteDelete(colorsCol, id);
  cacheAll();
  logAct("Renk silindi — " + col.supplier + ": " + colorLabel(col), "del");
  renderColors();
}
function addLoadedRow(code, kg, cartons) {
  $("loadedItemsContainer").appendChild(buildYarnRow("loaded-code-input", "loaded-kg-input", "Kg", "1", code, kg,
    () => { syncAutoWeight(); refreshStatusCalc(); }, { cls: "loaded-ctn-input", ph: "Karton", val: cartons }));
  updateWeightCheck();
}

function updateOrderTotal() {
  let tons = 0;
  document.querySelectorAll("#orderItemsContainer .order-ton-input").forEach(i => { tons += parseFloat(i.value) || 0; });
  const c = findC($("orderCntId").value);
  const pf = c && findPf(c.pfId);
  const plan = (pf && pf.planTon) || DEFAULT_PLAN_TON;
  const cs = capState(tons * 1000);
  const el = $("orderTotalInfo");
  el.textContent = "Toplam: " + fmtTonRaw(tons) + " ton" + (cs ? " · " + cs.text : "");
  el.className = "total-line" + (cs ? " cap-" + cs.cls : "");
  $("orderTarget").textContent = "Hedef " + fmtTonRaw(plan) + " t · kapasite " + fmtTonRaw(CAPACITY.min) + " – " + fmtTonRaw(CAPACITY.max) + " t (en çok " + fmtTonRaw(CAPACITY.hard) + " t)";
  if (pf && (pf.pricePerKg || specialPrices(pf).length) && tons) {
    const items = [];
    document.querySelectorAll("#orderItemsContainer .yarn-row").forEach(r => items.push({ code: r.querySelector(".order-code-input").value, kg: (parseFloat(r.querySelector(".order-ton-input").value) || 0) * 1000 }));
    $("orderTarget").textContent += " · tahmini " + fmtMoney(costLines(pf, items, tons * 1000).total);
  }
}
function loadedSum() {
  let s = 0;
  document.querySelectorAll("#loadedItemsContainer .loaded-kg-input").forEach(i => { s += parseFloat(i.value) || 0; });
  return s;
}
// Toplam kilo elle yazılmadıysa kalemlerin toplamı otomatik gelir
function syncAutoWeight() {
  const w = $("statusWeightKg");
  if (w.dataset.manual !== "1") { const s = loadedSum(); w.value = s || ""; }
}
function updateWeightCheck() {
  const sum = loadedSum();
  const total = parseFloat($("statusWeightKg").value) || 0;
  const cap = $("capCheck");
  const el = $("weightCheck");
  const cs = capState(total || sum);
  if (cs) {
    cap.className = "wcheck " + (cs.cls === "ok" ? "ok" : cs.cls === "over" ? "bad" : "warn");
    cap.textContent = "Konteyner ağırlığı " + fmtTonRaw((total || sum) / 1000) + " t: " + cs.text + ".";
  } else { cap.className = "wcheck"; cap.textContent = ""; }
  if (!sum && !total) { el.className = "wcheck"; el.textContent = ""; return; }
  const diff = total - sum;
  if (Math.abs(diff) < 0.5) {
    el.className = "wcheck ok";
    el.textContent = "Kalemlerin toplamı (" + fmtNum(sum) + " kg) toplam net kiloyla aynı.";
  } else {
    el.className = "wcheck bad";
    el.textContent = "Kalemler " + fmtNum(sum) + " kg, toplam net kilo " + fmtNum(total) + " kg. Fark: " + fmtNum(Math.abs(diff)) + " kg.";
  }
}

// ---- Hesap bölümü: kilo x birim fiyat = tutar ----
function calcNums() {
  const kg = parseFloat($("statusWeightKg").value) || 0;
  const c = findC($("statusCntId").value);
  const pf = c ? findPf(c.pfId) : null;
  const extra = parseFloat($("statusExtraCost").value) || 0, advance = parseFloat($("statusAdvance").value) || 0;
  if (kg && specialPrices(pf).length) {
    const items = [];
    document.querySelectorAll("#loadedItemsContainer .yarn-row").forEach(r => items.push({ code: r.querySelector(".loaded-code-input").value, kg: parseFloat(r.querySelector(".loaded-kg-input").value) || 0 }));
    const cl = costLines(pf, items, kg);
    return { kg, unit: cl.total ? cl.total / kg : 0, extra, advance, calc: cl.total, lines: cl.lines, special: true };
  }
  const unit = c ? unitOf(c) : 0;
  return { kg, unit, extra, advance, calc: kg && unit ? round2(kg * unit) : 0 };
}
function updateCalc() {
  const n = calcNums();
  const c = findC($("statusCntId").value);
  const R = (l, v, cls) => '<div class="calc-row' + (cls ? " " + cls : "") + '"><span>' + esc(l) + "</span><b>" + esc(v) + "</b></div>";
  // bilgi satırları
  let info = "";
  if (n.unit) info += R(n.special ? "Ortalama kilo fiyatı" : "Kilo fiyatı (proformadan)", fmtPriceVal(n.unit) + " $/kg");
  else info += R("Kilo fiyatı", "proformada girilmemiş", "bad");
  const planKg = c ? orderKg(c) : 0;
  if (planKg && n.kg) {
    const d = n.kg - planKg;
    info += R("Plana göre", fmtTonRaw(n.kg / 1000) + " t, plan " + fmtTonRaw(planKg / 1000) + " t (" + (d >= 0 ? "+" : "−") + fmtTonRaw(Math.abs(d) / 1000) + " t)");
  }
  let ctn = 0;
  document.querySelectorAll("#loadedItemsContainer .loaded-ctn-input").forEach(i => { ctn += parseFloat(i.value) || 0; });
  if (ctn) info += R("Toplam karton", fmtNum(ctn) + (n.kg ? " (ort. " + fmtNum(Math.round(n.kg / ctn * 100) / 100) + " kg/karton)" : ""));
  let h = '<div class="cb cb-info">' + info + "</div>";
  if (!n.calc) {
    h += '<div class="cb cb-total"><div class="cb-h">Ödenecek toplam</div><div class="cb-big">—</div></div>';
    $("calcSummary").innerHTML = h; return;
  }
  const rest = round2(n.calc - n.advance);
  const pay = round2(rest + n.extra);
  // 1) Mal değeri
  h += '<div class="cb cb-firm"><div class="cb-h"><i>1</i> Mal değeri</div>' +
    (n.special ? n.lines.map(l => R((l.code || "Diğer / kalemsiz") + (l.code && !l.special ? " (genel fiyat)" : "") + ": " + fmtNum(l.kg) + " kg × " + fmtPriceVal(l.price) + " $", fmtMoney(l.amt))).join("") + R("Mal değeri toplamı", fmtMoney(n.calc), "sub")
      : R(fmtNum(n.kg) + " kg × " + fmtPriceVal(n.unit) + " $", fmtMoney(n.calc), "sub")) +
    (n.advance ? R("Ön ödeme (düşülür)", "− " + fmtMoney(n.advance)) + R("Firmaya kalan", fmtMoney(rest), "sub" + (rest < 0 ? " bad" : "")) : "") + "</div>";
  // 2) Ek masraf
  h += '<div class="cb cb-extra"><div class="cb-h"><i>2</i> Ek masraf (sigorta, navlun...)</div>' +
    R("Tutar", n.extra ? fmtMoney(n.extra) : "yok", "sub") + "</div>";
  // Toplam
  h += '<div class="cb cb-total"><div class="cb-h">Bu konteyner için ÖDENECEK TOPLAM</div><div class="cb-big">' + esc(fmtMoney(pay)) + "</div>" +
    '<div class="cb-eq">' + esc(fmtMoney(rest) + " (mal) + " + fmtMoney(n.extra) + " (ek masraf)") + "</div></div>";
  // Maliyet
  h += '<div class="cb cb-cost"><div class="cb-h">Maliyet (bilgi)</div>' +
    R("Toplam maliyet (mal + ek masraf)", fmtMoney(n.calc + n.extra)) +
    (n.kg ? R("Kilo başına maliyet", fmtPriceVal((n.calc + n.extra) / n.kg) + " $/kg", "strong") : "") + "</div>";
  $("calcSummary").innerHTML = h;
}
function refreshStatusCalc() { updateWeightCheck(); updateCalc(); }

document.addEventListener("change", e => { if (e.target.id === "colSupplier") renderColors(); });
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "statusWeightKg") { t.dataset.manual = t.value ? "1" : ""; refreshStatusCalc(); }
  else if (t.id === "statusExtraCost" || t.id === "statusAdvance") refreshStatusCalc();
  else if (t.id === "pfTotal" || t.id === "pfPlanTon" || t.id === "pfPriceKg" || (t.matches && t.matches(".pf-pcode, .pf-pprice"))) updatePfEstimate();
  else if (t.matches && t.matches(".loaded-kg-input")) { syncAutoWeight(); refreshStatusCalc(); }
  else if (t.matches && t.matches(".loaded-ctn-input")) updateCalc();
  else if (t.matches && t.matches(".order-ton-input")) updateOrderTotal();
  else if (t.id === "orderChipSearch") renderOrderChips();
  else if (t.id === "pfIncoterm") updateIncotermHelp();
});
document.addEventListener("change", e => {
  if (e.target.id === "pfIncoterm") updateIncotermHelp();
  if (e.target.id === "docsStatus") { const d = $("docsDate"); if (e.target.value === "pending") d.value = ""; else if (!d.value) d.value = todayISO(); }
});

function openOrderModal(id) {
  const c = findC(id);
  if (!c) return;
  $("orderCntId").value = c.id;
  $("orderSub").textContent = cntLabel(c);
  $("orderDateInput").value = c.orderDate || todayISO();
  $("orderItemsContainer").innerHTML = "";
  $("orderChipSearch").value = "";
  const known = new Set(colorsOf(c.supplier).map(x => colorLabel(x).toUpperCase()));
  if (c.orderItems && c.orderItems.length) c.orderItems.forEach(it => addOrderRow(it.code, it.ton, known.has(String(it.code).toUpperCase())));
  else if (!known.size) { const pf0 = findPf(c.pfId); addOrderRow("", (pf0 && pf0.planTon) || DEFAULT_PLAN_TON); }
  renderOrderChips();
  updateOrderTotal();
  showModal("modalOrder");
}

async function submitOrder() {
  const id = $("orderCntId").value;
  const orderDate = $("orderDateInput").value;
  const items = [];
  let totalTon = 0;
  document.querySelectorAll("#orderItemsContainer .yarn-row").forEach(row => {
    const code = upTR(row.querySelector(".order-code-input").value);
    const ton = parseFloat(row.querySelector(".order-ton-input").value) || 0;
    if (code && ton > 0) { items.push({ code, ton }); totalTon += ton; }   // miktarı girilmeyen satır sayılmaz
  });
  if (!items.length) { toast("En az bir iplik / renk ve miktar (ton) girin.", "err"); return; }
  const cs = capState(totalTon * 1000);
  if (cs && (cs.cls === "over" || cs.cls === "low")) {
    const ok = await askConfirm({ title: "Kapasite dışı", text: "Toplam " + fmtTonRaw(totalTon) + " ton: " + cs.text + ". Yine de kaydedilsin mi?", okText: "Yine de kaydet" });
    if (!ok) return;
  }

  if (!(await confirmSave("modalOrder"))) return;
  const c = findC(id);
  if (!c) return;
  const patch = { orderItems: items, weightTon: Math.round(totalTon * 1000) / 1000, orderDate };
  if (stageOf(c) === "white") patch.status = "yellow";   // ilerlemiş konteyner aşamasını korur
  updateContainer(id, patch);
  logAct("Sipariş girildi — " + cntLabel(c) + " · " + items.map(i => i.code + " " + fmtTonRaw(i.ton) + " t").join(", "), "order");
  hideModal("modalOrder");
  renderAll();
  toast("Sipariş kaydedildi");
}

function openStatusModal(id) {
  const c = findC(id);
  if (!c) return;
  const first = stageOf(c) === "yellow" || stageOf(c) === "white";
  $("statusCntId").value = c.id;
  $("statusSub").textContent = cntLabel(c);
  $("statusCntNo").value = c.no || "";
  $("statusLoadingDate").value = c.loadingDate || todayISO();
  $("statusShippingLine").value = c.shippingLine || "";
  $("statusBl").value = c.blNo || "";
  $("statusArrivalDate").value = c.arrivalDate || "";
  $("statusExtraCost").value = c.extraCost || "";
  $("statusAdvance").value = c.advance || "";
  $("statusCalcNote").value = c.calcNote || "";
  $("statusErrorText").style.display = "none";
  $("statusSaveBtn").textContent = first ? "Yüklemeyi kaydet" : "Değişiklikleri kaydet";

  $("loadedItemsContainer").innerHTML = "";
  const w = $("statusWeightKg");
  w.dataset.manual = c.weightKg ? "1" : "";
  w.value = c.weightKg || "";
  if (c.loadedItems && c.loadedItems.length) c.loadedItems.forEach(it => addLoadedRow(it.code, it.kg, it.cartons));
  else if (c.orderItems && c.orderItems.length) c.orderItems.forEach(it => addLoadedRow(it.code, Math.round(it.ton * 1000)));
  else addLoadedRow("", "");
  syncAutoWeight();
  refreshStatusCalc();
  showModal("modalStatus");
}

async function submitStatus() {
  const id = $("statusCntId").value;
  const no = $("statusCntNo").value.trim().toUpperCase();
  const loadingDate = $("statusLoadingDate").value;
  const shippingLine = $("statusShippingLine").value.trim().toUpperCase();
  const blNo = $("statusBl").value.trim().toUpperCase();
  const weightKg = parseFloat($("statusWeightKg").value) || 0;
  const extraCost = parseFloat($("statusExtraCost").value) || 0;
  const advance = Math.max(0, parseFloat($("statusAdvance").value) || 0);
  const calcNote = $("statusCalcNote").value.trim();
  const arrivalDate = $("statusArrivalDate").value;
  const n = calcNums();
  const errEl = $("statusErrorText");

  if (!no || !loadingDate || !shippingLine || !weightKg) { errEl.textContent = "Kırmızı yıldızlı alanların hepsini doldurun."; errEl.style.display = "block"; return; }
  errEl.style.display = "none";

  const loadedItems = [];
  let sum = 0;
  document.querySelectorAll("#loadedItemsContainer .yarn-row").forEach(row => {
    const code = upTR(row.querySelector(".loaded-code-input").value);
    const kg = parseFloat(row.querySelector(".loaded-kg-input").value) || 0;
    const cartons = parseInt(row.querySelector(".loaded-ctn-input").value, 10) || 0;
    if (code) { loadedItems.push({ code, kg, cartons }); sum += kg; }
  });

  const msgs = [];
  if (loadedItems.length && Math.abs(sum - weightKg) >= 0.5) {
    msgs.push("Kalemler " + fmtNum(sum) + " kg, toplam net kilo " + fmtNum(weightKg) + " kg (fark " + fmtNum(Math.abs(weightKg - sum)) + " kg).");
  }
  const cs = capState(weightKg);
  if (cs && (cs.cls === "over" || cs.cls === "low")) msgs.push("Toplam " + fmtTonRaw(weightKg / 1000) + " t: " + cs.text + ".");
  if (!n.unit) msgs.push("Proformada kilo fiyatı yok, tutar hesaplanamadı.");
  if (advance && n.calc && advance > n.calc) msgs.push("Ön ödeme (" + fmtMoney(advance) + ") toplam tutardan (" + fmtMoney(n.calc) + ") fazla.");
  if (msgs.length) {
    const ok = await askConfirm({ title: "Kontrol edin", text: msgs.join(" ") + " Yine de kaydedilsin mi?", okText: "Yine de kaydet" });
    if (!ok) return;
  }

  if (!(await confirmSave("modalStatus"))) return;
  const c = findC(id);
  if (!c) return;
  const patch = { no, loadingDate, shippingLine, blNo, weightKg, totalCost: n.calc ? String(n.calc) : "", unitPrice: n.unit, extraCost, advance, calcNote, arrivalDate, loadedItems };
  // Sadece ilk yüklemede yeşile geçer; düzenleme mevcut aşamayı bozmaz
  const firstLoad = stageOf(c) === "yellow" || stageOf(c) === "white";
  if (firstLoad) patch.status = "green";
  updateContainer(id, patch);
  logAct((firstLoad ? "Yüklendi, yola çıktı" : "Yükleme bilgisi güncellendi") + " — " + cntLabel(c) + " · " + no + " · " + fmtTonRaw(weightKg / 1000) + " t", "load");
  hideModal("modalStatus");
  renderAll();
  toast("Yükleme kaydedildi");
}

function openArrivalModal(id) {
  const c = findC(id);
  if (!c) return;
  $("arrivalCntId").value = c.id;
  $("arrivalSub").textContent = cntLabel(c);
  $("arrivalDateInput").value = c.arrivalDate || "";
  $("arrivalAtPort").checked = stageOf(c) === "red";
  showModal("modalArrival");
}

async function submitArrival() {
  const id = $("arrivalCntId").value;
  const c = findC(id);
  if (!c) return;
  const atPort = $("arrivalAtPort").checked;
  if (!(await confirmSave("modalArrival"))) return;
  updateContainer(id, { arrivalDate: $("arrivalDateInput").value, status: atPort ? "red" : "green" });
  logAct((atPort ? "Limana ulaştı" : "Tahmini varış girildi (" + fmtDate($("arrivalDateInput").value) + ")") + " — " + cntLabel(c), "port");
  hideModal("modalArrival");
  renderAll();
  toast(atPort ? "Limana ulaştı olarak işaretlendi" : "Varış tarihi kaydedildi");
}

function openWarehouseModal(id) {
  const c = findC(id);
  if (!c) return;
  $("warehouseCntId").value = c.id;
  $("warehouseSub").textContent = cntLabel(c);
  const names = WAREHOUSES.slice();
  if (c.warehouseName && !names.includes(c.warehouseName)) names.push(c.warehouseName);
  $("whNameSelect").innerHTML = names.map(n => '<option value="' + esc(n) + '">' + esc(n) + "</option>").join("");
  $("whNameSelect").value = c.warehouseName || names[0];
  $("whDateInput").value = c.warehouseDate || todayISO();
  showModal("modalWarehouse");
}

async function submitWarehouse() {
  const id = $("warehouseCntId").value;
  const whDate = $("whDateInput").value;
  const whName = $("whNameSelect").value;
  if (!whDate) { toast("Teslim tarihini seçin.", "err"); return; }
  if (!(await confirmSave("modalWarehouse"))) return;
  const c = findC(id);
  if (!c) return;
  const patch = { status: "blue", warehouseDate: whDate, warehouseName: whName };
  if (stageOf(c) !== "blue") patch.statusBeforeWarehouse = c.status;   // geri alınırsa nereye döneceğini hatırla
  updateContainer(id, patch);
  logAct("Depoya teslim edildi — " + cntLabel(c) + " · " + whName + " · " + fmtDate(whDate), "wh");
  hideModal("modalWarehouse");
  renderAll();
  toast("Depoya teslim kaydedildi");
}

// Evrak durumu: bekleniyor / eksik / tamam
function openDocsModal(id) {
  const c = findC(id);
  if (!c) return;
  $("docsCntId").value = c.id;
  $("docsSub").textContent = cntLabel(c);
  $("docsStatus").value = c.docsStatus || "pending";
  $("docsDate").value = c.docsDate || "";
  $("docsNote").value = c.docsNote || "";
  showModal("modalDocs");
}
async function submitDocs() {
  const id = $("docsCntId").value;
  const status = $("docsStatus").value;
  let date = $("docsDate").value;
  if (status === "pending") date = "";
  else if (!date) date = todayISO();
  if (!(await confirmSave("modalDocs"))) return;
  updateContainer(id, { docsStatus: status, docsDate: date, docsNote: $("docsNote").value.trim() });
  { const cc = findC(id); logAct("Evrak durumu: " + (status === "received" ? "Tamam" : status === "partial" ? "Eksik" : "Bekleniyor") + (cc ? " — " + cntLabel(cc) : ""), "docs"); }
  hideModal("modalDocs");
  renderAll();
  toast("Evrak durumu kaydedildi");
}

// Önceki aşamaya alma: menüden, onay penceresiyle. Girilen bilgiler silinmez.
async function revertStage(id) {
  const c = findC(id);
  if (!c) return;
  const st = stageOf(c);
  const map = { yellow: "white", green: "yellow", red: "green" };
  const prev = st === "blue" ? (c.statusBeforeWarehouse || "green") : map[st];
  if (!prev) return;
  const ok = await askConfirm({
    title: "Önceki aşamaya alınsın mı?",
    text: "Konteyner " + c.order + " “" + STAGE[prev].label + "” aşamasına dönecek. Girdiğiniz bilgiler silinmez.",
    okText: "Evet, geri al", danger: true
  });
  if (!ok) return;
  const patch = { status: prev };
  if (st === "blue") { patch.warehouseDate = ""; patch.warehouseName = ""; patch.statusBeforeWarehouse = ""; }
  updateContainer(id, patch);
  logAct("Önceki aşamaya alındı: " + STAGE[prev].label + " — " + cntLabel(c), "docs");
  renderAll();
  toast("“" + STAGE[prev].label + "” aşamasına alındı");
}

// =====================================================
// 9. HESAPLAMALAR
// =====================================================
function activeContainers() {
  const act = new Set(proformas.filter(p => !p.isArchived).map(p => p.id));
  return containers.filter(c => act.has(c.pfId));
}

function pfStats(pf, list) {
  const s = { count: list.length, white: 0, yellow: 0, green: 0, red: 0, blue: 0, orderedKg: 0, loadedKg: 0, deliveredKg: 0, money: 0, extra: 0, advance: 0, costKg: 0, estMoney: 0, cartons: 0 };
  list.forEach(c => {
    const st = stageOf(c);
    s[st]++;
    if (st !== "white") s.orderedKg += orderKg(c) || (c.weightKg || 0);
    if (st === "green" || st === "red" || st === "blue") {
      s.loadedKg += bestKg(c);
      s.cartons += cartonsOf(c);
      const m = costOf(c);
      if (m) { s.money += m; s.extra += Number(c.extraCost) || 0; s.advance += advanceOf(c); s.costKg += bestKg(c); }
    }
    if (st === "yellow") s.estMoney += estOf(c);
    if (st === "blue") s.deliveredKg += bestKg(c);
  });
  return s;
}

function stageMatch(c) { return ui.stage === "all" || stageOf(c) === ui.stage; }
const foldLow = s => String(s || "").toLocaleLowerCase("tr-TR").replace(/ı/g, "i");   // arama: ı ile i aynı
function haystack(parts) { return foldLow(parts.filter(Boolean).join(" ")); }
function pfHit(pf) {
  return haystack([pf.no, pf.supplier, pf.incoterm, pf.note]).includes(ui.q);
}
function cHit(c) {
  const items = (c.orderItems || []).concat(c.loadedItems || []).map(i => i.code);
  return haystack([c.no, c.shippingLine, c.blNo, c.pfNo, c.supplier, c.warehouseName].concat(items)).includes(ui.q);
}
function isFiltering() { return ui.stage !== "all" || !!ui.q; }

// Filtreye uyan konteynerler
function visibleContainers(pf, all) {
  if (!isFiltering()) return all;
  const pfMatch = ui.q ? pfHit(pf) : false;
  return all.filter(c => stageMatch(c) && (!ui.q || pfMatch || cHit(c)));
}

// =====================================================
// 10. ÇİZİM
// =====================================================
function docChip(c, archived) {
  const st = stageOf(c);
  if (st !== "green" && st !== "red" && st !== "blue") return "";
  const d = c.docsStatus || "pending";
  const label = d === "received" ? "Evrak tamam" : d === "partial" ? "Evrak eksik" : "Evrak bekleniyor";
  const cls = "doc doc-" + d + (st === "red" && d !== "received" ? " doc-alert" : "");
  const title = [c.docsDate ? fmtDate(c.docsDate) : "", c.docsNote || ""].filter(Boolean).join(" · ");
  const inner = ic("file") + esc(label) + (d !== "pending" && c.docsDate ? " " + esc(fmtShort(c.docsDate)) : "");
  if (archived) return '<span class="' + cls + '" title="' + esc(title) + '">' + inner + "</span>";
  return '<button class="' + cls + '" data-action="openDocs" data-id="' + esc(c.id) + '" title="' + esc(title || "Evrak durumunu değiştir") + '">' + inner + "</button>";
}

function rowMenu(c) {
  const st = stageOf(c);
  const id = esc(c.id);
  const items = [];
  if (st !== "white") items.push('<button data-action="openOrder" data-id="' + id + '">' + ic("edit") + "Sipariş bilgisini düzenle</button>");
  if (st === "green" || st === "red" || st === "blue") items.push('<button data-action="openStatus" data-id="' + id + '">' + ic("edit") + "Yükleme bilgisini düzenle</button>");
  if (st === "blue") items.push('<button data-action="openWarehouse" data-id="' + id + '">' + ic("edit") + "Depo bilgisini düzenle</button>");
  if (st !== "white") items.push('<hr><button class="danger" data-action="revert" data-id="' + id + '">' + ic("undo") + "Önceki aşamaya al</button>");
  if (!items.length) return "";
  return '<div class="menu-wrap"><button class="icon-btn" data-action="menu" aria-label="Diğer işlemler">' + ic("dots") + '</button><div class="menu">' + items.join("") + "</div></div>";
}

function dateLines(c) {
  const st = stageOf(c);
  const L = [];
  const line = (k, v, rel, relCls) =>
    '<div class="dl"><span class="dk">' + esc(k) + '</span><span class="dv">' + esc(v) + "</span>" +
    (rel ? '<span class="rel ' + (relCls || "") + '">' + esc(rel) + "</span>" : "") + "</div>";
  if (c.orderDate) L.push(line("Sipariş", fmtDate(c.orderDate)));
  if (c.loadingDate && st !== "yellow" && st !== "white") L.push(line("Yükleme", fmtDate(c.loadingDate)));
  if (st === "green") {
    if (c.arrivalDate) { const d = daysUntil(c.arrivalDate); L.push(line("Tahmini varış", fmtDate(c.arrivalDate), relDays(d), relClass(d))); }
    else L.push(line("Tahmini varış", "girilmedi", "", "warn"));
  }
  if (st === "red") L.push(line("Limanda", c.arrivalDate ? fmtDate(c.arrivalDate) : "tarih yok"));
  if (st === "blue") L.push(line("Depo", (c.warehouseName || "") + " " + fmtDate(c.warehouseDate)));
  return L.join("");
}

function renderRow(c, archived) {
  const st = stageOf(c);
  const id = esc(c.id);

  const top = '<span class="stchip">' + STAGE[st].label + "</span>" +
    (c.no ? '<span class="cno">' + esc(c.no) + "</span>" : '<span class="cno cno-empty">' + (st === "white" ? "Detay bekleniyor" : "Konteyner no girilmedi") + "</span>") +
    (c.shippingLine ? '<span class="tag">' + ic("ship") + esc(c.shippingLine) + "</span>" : "") +
    (c.blNo ? '<span class="tag">B/L ' + esc(c.blNo) + "</span>" : "") + capTag(c) + docChip(c, archived);

  let items = "";
  const loaded = st === "green" || st === "red" || st === "blue";
  if (loaded && c.loadedItems && c.loadedItems.length) {
    items = c.loadedItems.map(it => '<span class="yarn"><b>' + esc(it.code) + "</b><span>" + fmtNum(it.kg) + " kg</span>" + (it.cartons ? '<span class="ctn">' + fmtNum(it.cartons) + " karton</span>" : "") + "</span>").join("");
  } else if (c.orderItems && c.orderItems.length && st !== "white") {
    items = c.orderItems.map(it => '<span class="yarn"><b>' + esc(it.code) + "</b><span>" + fmtTonRaw(it.ton) + " t</span></span>").join("");
  }

  let meta = "";
  const kg = bestKg(c);
  if (kg) meta += '<div class="num">' + (st === "white" || st === "yellow" ? fmtTon(kg) : fmtNum(kg) + " kg") + '</div><div class="numl">' + (st === "white" || st === "yellow" ? "sipariş" : "net ağırlık") + "</div>";
  if (loaded && cartonsOf(c)) meta += '<div class="numl">' + fmtNum(cartonsOf(c)) + " karton</div>";
  const costV = costOf(c);
  if (loaded && costV) meta += '<div class="cost">' + esc(fmtMoney(costV)) + (unitOf(c) ? '<span class="unit"> · ' + esc(fmtPriceVal(unitOf(c))) + " $/kg</span>" : "") + "</div>";
  if (loaded && costV && advanceOf(c)) meta += '<div class="adv">Ön ödeme ' + esc(fmtMoney(advanceOf(c))) + " · <b>Kalan " + esc(fmtMoney(balanceOf(c))) + "</b></div>";
  const pfx = findPf(c.pfId);
  if (st === "yellow" && kg && estOf(c)) meta += '<div class="est">≈ ' + esc(fmtMoney(estOf(c))) + " tahmini</div>";

  let actions = "";
  if (!archived) {
    if (st === "white") actions = '<button class="btn btn-primary btn-sm" data-action="openOrder" data-id="' + id + '">Sipariş gir</button>';
    else if (st === "yellow") actions = '<button class="btn btn-primary btn-sm" data-action="openStatus" data-id="' + id + '">Yükleme bilgisi gir</button>';
    else if (st === "green" || st === "red") {
      actions = '<button class="btn btn-ghost btn-sm" data-action="openArrival" data-id="' + id + '">Varış</button>' +
                '<button class="btn btn-primary btn-sm" data-action="openWarehouse" data-id="' + id + '">Depoya teslim</button>';
    }
    actions += rowMenu(c);
  } else {
    actions = '<button class="btn btn-ghost btn-sm" data-action="deleteContainer" data-id="' + id + '">' + ic("trash") + "Sil</button>";
  }

  const idx = String(c.order || "").split("/");
  return '<div class="crow s-' + st + '" data-id="' + id + '">' +
    '<div class="c-idx">' + esc((idx[0] || "").trim()) + "<small>/ " + esc((idx[1] || "").trim()) + "</small></div>" +
    '<div class="c-main"><div class="c-top">' + top + "</div>" + (items ? '<div class="yarns">' + items + "</div>" : "") + (loaded && c.docsNote && (c.docsStatus || "pending") !== "received" ? '<div class="docnote">Evrak notu: ' + esc(c.docsNote) + "</div>" : "") + "</div>" +
    '<div class="c-meta">' + meta + "</div>" +
    '<div class="c-dates">' + dateLines(c) + "</div>" +
    '<div class="c-actions">' + actions + "</div>" +
  "</div>";
}

function yardStrip(list) {
  const blocks = list.map(c => {
    const st = stageOf(c);
    return '<span class="blk s-' + st + '" title="' + esc("Konteyner " + c.order + ": " + STAGE[st].label) + '">' + esc(c.orderIndex || "") + "</span>";
  }).join("");
  const legend = STAGE_ORDER.map(k => {
    const n = list.filter(c => stageOf(c) === k).length;
    return n ? '<span class="s-' + k + '"><i></i>' + n + " " + STAGE[k].label.toLowerCase() + "</span>" : "";
  }).join("");
  return '<div class="yard-wrap"><div class="yard">' + blocks + '</div><div class="legend">' + legend + "</div></div>";
}

function renderPfCard(pf, opt) {
  const all = containers.filter(c => c.pfId === pf.id).sort(byIndex);
  const s = pfStats(pf, all);
  const inc = INCOTERMS[pf.incoterm];
  const archived = !!opt.archived;
  const vis = opt.vis || all;

  const meta = [];
  if (pf.date) meta.push("<span>" + ic("calendar") + esc(fmtDate(pf.date)) + "</span>");
  if (inc) meta.push("<span>" + esc(inc.freight) + "</span>");
  if (pf.planTon) meta.push("<span>Plan: " + fmtTonRaw(pf.planTon) + " t / konteyner</span>");

  const done = s.count > 0 && s.blue === s.count;
  let right = "";
  if (pf.pricePerKg) right += '<span class="pf-price">' + fmtPriceVal(pf.pricePerKg) + " $/kg</span>";
  else if (pf.price) right += '<span class="pf-price">' + esc(pf.price) + "</span>";
  right += specialChips(pf);
  if (archived) {
    right += '<button class="btn btn-ghost btn-sm" data-action="restore" data-id="' + esc(pf.id) + '">' + ic("undo") + "Panoya al</button>" +
             '<button class="btn btn-ghost btn-sm" data-action="deleteProforma" data-id="' + esc(pf.id) + '">' + ic("trash") + "Kalıcı sil</button>";
  } else {
    right += '<div class="menu-wrap"><button class="icon-btn" data-action="menu" aria-label="Proforma işlemleri">' + ic("dots") + '</button><div class="menu">' +
      '<button data-action="editProforma" data-id="' + esc(pf.id) + '">' + ic("edit") + "Proformayı düzenle</button>" +
      '<button data-action="addContainer" data-id="' + esc(pf.id) + '">' + ic("plus") + "Konteyner ekle</button>" +
      '<hr><button data-action="archive" data-id="' + esc(pf.id) + '">' + ic("archive") + "Arşive taşı</button></div></div>";
  }

  const stats = [];
  if (s.orderedKg) stats.push(["Sipariş", fmtTon(s.orderedKg)]);
  if (s.loadedKg) stats.push(["Yüklenen", fmtTon(s.loadedKg)]);
  if (s.cartons) stats.push(["Karton", fmtNum(s.cartons)]);
  if (s.deliveredKg) stats.push(["Depoya girişi", fmtTon(s.deliveredKg)]);
  if (s.money) stats.push(["Yüklenen tutar", fmtMoney(s.money)]);
  if (s.advance) { stats.push(["Ön ödeme", fmtMoney(s.advance)]); stats.push(["Kalan ödeme", fmtMoney(round2(s.money - s.advance))]); }
  if (s.estMoney) stats.push(["Siparişteki tahmini", fmtMoney(s.estMoney)]);
  if (s.money && s.costKg) stats.push(["Ort. maliyet", fmtPriceVal((s.money + s.extra) / s.costKg) + " $/kg"]);

  const contract = "";

  // Satırlar
  let rows = "";
  if (archived) {
    rows = all.map(c => renderRow(c, true)).join("");
  } else {
    const filtering = isFiltering();
    const open = vis.filter(c => stageOf(c) !== "blue").sort(cntSort);
    const delivered = vis.filter(c => stageOf(c) === "blue").sort(byIndex);
    const expanded = ui.expanded.has(pf.id);
    rows = open.map(c => renderRow(c, false)).join("");
    if (delivered.length) {
      if (filtering || expanded) {
        if (!filtering) rows += '<button class="done-row" data-action="toggleDelivered" data-id="' + esc(pf.id) + '">' + ic("check") + "Teslim edilenleri gizle</button>";
        rows += delivered.map(c => renderRow(c, false)).join("");
      } else {
        const kg = delivered.reduce((a, c) => a + bestKg(c), 0);
        rows += '<button class="done-row" data-action="toggleDelivered" data-id="' + esc(pf.id) + '">' + ic("check") +
          delivered.length + " konteyner depoya teslim edildi" + (kg ? " (" + fmtTon(kg) + ")" : "") +
          '<span class="sp">Göster' + ic("chevron") + "</span></button>";
      }
    }
  }

  return '<article class="pf" data-pf="' + esc(pf.id) + '">' +
    '<div class="pf-top"><div class="pf-id"><div class="pf-line1">' +
      (opt.showCompany ? '<span class="pf-co">' + esc(pf.supplier) + "</span>" : "") +
      '<span class="pf-no">' + esc(pf.no) + "</span>" +
      (inc ? '<span class="inc inc-' + esc(pf.incoterm) + '" title="' + esc(inc.hint) + '">' + esc(pf.incoterm) + "</span>" : '<span class="badge" style="background:var(--st-yellow-bg);color:var(--st-yellow-ink)">Teslim şekli yok</span>') +
      (done && !archived ? '<span class="badge ok">Tamamlandı</span>' : "") +
    '</div><div class="pf-meta">' + meta.join("") + '</div></div><div class="pf-right">' + right + "</div></div>" +
    (all.length ? yardStrip(all) : "") +
    (stats.length ? '<div class="stats">' + stats.map(x => '<div class="stat"><b>' + esc(x[1]) + "</b><span>" + esc(x[0]) + "</span></div>").join("") + "</div>" : "") +
    contract +
    (pf.note ? '<p class="pf-note">' + esc(pf.note) + "</p>" : "") +
    '<div class="rows">' + rows + "</div>" +
  "</article>";
}

function renderPipeline() {
  const agg = {};
  STAGE_ORDER.forEach(k => { agg[k] = { n: 0, kg: 0 }; });
  activeContainers().forEach(c => { const k = stageOf(c); agg[k].n++; agg[k].kg += bestKg(c); });
  $("pipeline").innerHTML = STAGE_ORDER.map(k =>
    '<button class="seg s-' + k + (ui.stage === k ? " on" : "") + '" data-action="filterStage" data-stage="' + k + '" aria-pressed="' + (ui.stage === k) + '">' +
    '<span class="seg-n">' + agg[k].n + '</span><span class="seg-l">' + STAGE[k].label + '</span><span class="seg-t">' + (agg[k].kg ? fmtTon(agg[k].kg) : "") + "</span></button>"
  ).join("");
}

function renderArrivals() {
  const el = $("arrivals");
  if (ui.tab !== "active") { el.hidden = true; return; }
  const act = activeContainers();
  const green = act.filter(c => stageOf(c) === "green");
  const portNoDocs = act.filter(c => stageOf(c) === "red" && (c.docsStatus || "pending") !== "received");
  if (!green.length && !portNoDocs.length) { el.hidden = true; return; }
  el.hidden = false;
  let html = "";
  if (green.length) {
    const withEta = green.filter(c => c.arrivalDate).sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate));
    const noEta = green.length - withEta.length;
    html += '<span class="arrivals-title">Yaklaşan varışlar</span>';
    const showAll = !!ui.arrAll;
    withEta.slice(0, showAll ? 99 : 6).forEach(c => {
      const d = daysUntil(c.arrivalDate);
      html += '<button class="arr-chip ' + relClass(d) + '" data-action="showCnt" data-id="' + esc(c.id) + '" title="Detayları göster"><b>' + esc(c.supplier) + '</b><span class="mono">' + esc(c.no || "Konteyner " + c.order) + '</span><span class="when">' +
        esc(fmtShort(c.arrivalDate)) + " " + esc(relDays(d)) + "</span></button>";
    });
    if (withEta.length > 6) html += '<button class="arr-chip" data-action="arrAll"><span class="when">' + (showAll ? "Daha az göster" : "+" + (withEta.length - 6) + " konteyner daha") + "</span></button>";
    if (noEta) html += '<span class="arr-chip warn">' + noEta + " konteynerin tahmini varışı girilmedi</span>";
  }
  if (portNoDocs.length) html += '<button class="arr-chip late" data-action="filterStage" data-stage="red" title="Limandakileri göster"><b>Limanda</b><span class="when">' + portNoDocs.length + " konteynerin evrakı tamam değil</span></button>";
  el.innerHTML = html;
}

function renderToolbar() {
  const act = proformas.filter(p => !p.isArchived);
  const arc = proformas.filter(p => p.isArchived);
  const pool = ui.tab === "active" ? act : arc;
  let chips = '<button class="chip-btn' + (ui.company === "all" ? " on" : "") + '" data-action="filterCompany" data-company="all">Tüm firmalar<span class="n">' + pool.length + "</span></button>";
  companies.forEach(c => {
    const n = pool.filter(p => p.supplier === c).length;
    chips += '<button class="chip-btn' + (ui.company === c ? " on" : "") + '" data-action="filterCompany" data-company="' + esc(c) + '">' + esc(c) + '<span class="n">' + n + "</span></button>";
  });
  const clear = isFiltering() ? '<button class="btn btn-ghost btn-sm" data-action="clearFilters">Filtreyi temizle</button>' : "";
  $("toolbar").innerHTML =
    '<div class="tabs"><button class="tab' + (ui.tab === "active" ? " on" : "") + '" data-action="setTab" data-tab="active">Panel<span class="n">' + act.length + "</span></button>" +
    '<button class="tab' + (ui.tab === "archive" ? " on" : "") + '" data-action="setTab" data-tab="archive">Arşiv<span class="n">' + arc.length + "</span></button></div>" +
    '<div class="chips">' + chips + "</div>" + clear;
}

function renderBoard() {
  const wrap = $("boardContainer");
  wrap.hidden = ui.tab !== "active";
  if (ui.tab !== "active") return;

  if (!companies.length) {
    wrap.innerHTML = '<div class="empty"><h3>Henüz firma yok</h3><p>Önce anlaşma yaptığınız tedarikçi firmayı ekleyin, sonra proformasını oluşturun.</p><button class="btn btn-primary" data-action="openCompanies">Firma ekle</button></div>';
    return;
  }

  let html = "";
  let shown = 0;
  companies.forEach(comp => {
    if (ui.company !== "all" && ui.company !== comp) return;
    const pfs = proformas.filter(p => p.supplier === comp && !p.isArchived).sort(pfOrder);
    let cards = "";
    pfs.forEach(pf => {
      const all = containers.filter(c => c.pfId === pf.id).sort(byIndex);
      const vis = visibleContainers(pf, all);
      if (isFiltering() && !vis.length) return;
      cards += renderPfCard(pf, { vis, showCompany: false });
      shown++;
    });
    if (isFiltering() && !cards) return;
    html += '<section class="grp"><div class="grp-head"><h2>' + esc(comp) + '</h2><span class="grp-count">' + pfs.length + ' aktif proforma</span>' +
      '<button class="btn btn-ghost btn-sm" data-action="newProformaFor" data-company="' + esc(comp) + '">' + ic("plus") + "Proforma</button></div>" +
      (cards || '<div class="grp-empty">Bu firmada aktif proforma yok.</div>') + "</section>";
  });

  if (!html || (isFiltering() && !shown)) {
    html = '<div class="empty"><h3>' + (isFiltering() ? "Eşleşen kayıt yok" : "Henüz proforma yok") + "</h3><p>" +
      (isFiltering() ? "Arama veya aşama filtresini değiştirin." : "Firmayla anlaştığınız proformayı oluşturun. Konteynerler otomatik açılır.") + "</p>" +
      (isFiltering() ? '<button class="btn btn-ghost" data-action="clearFilters">Filtreyi temizle</button>' : '<button class="btn btn-primary" data-action="newProforma">+ Yeni proforma</button>') + "</div>";
  }
  wrap.innerHTML = html;
}

function renderArchive() {
  const wrap = $("archiveContainer");
  wrap.hidden = ui.tab !== "archive";
  if (ui.tab !== "archive") return;
  const list = proformas.filter(p => p.isArchived && (ui.company === "all" || p.supplier === ui.company)).sort(pfOrder);
  const q = ui.q;
  const shown = q ? list.filter(pf => pfHit(pf) || containers.some(c => c.pfId === pf.id && cHit(c))) : list;
  wrap.innerHTML = shown.length
    ? '<div class="grp">' + shown.map(pf => renderPfCard(pf, { archived: true, showCompany: true })).join("") + "</div>"
    : '<div class="empty"><h3>Arşiv boş</h3><p>Tamamlanan proformaları üç nokta menüsünden arşive taşıyın.</p></div>';
}

function renderAll() {
  renderPipeline();
  renderArrivals();
  renderToolbar();
  renderBoard();
  renderArchive();
}

// =====================================================
// 11. OLAYLAR (tek noktadan)
// =====================================================
function closeMenus() { document.querySelectorAll(".menu-wrap.open").forEach(m => m.classList.remove("open")); }

document.addEventListener("click", e => {
  if (e.target.classList && e.target.classList.contains("modal")) return;   // dışarı tıklamak pencereyi kapatmaz, yazılanlar kaybolmaz
  const el = e.target.closest("[data-action]");
  const wrap = e.target.closest(".menu-wrap");
  if (el && el.dataset.action === "menu") {
    const was = wrap.classList.contains("open");
    closeMenus();
    if (!was) wrap.classList.add("open");
    return;
  }
  closeMenus();
  if (!el) return;
  if (readOnly && EDIT_ACTIONS.has(el.dataset.action)) { toast("Bu hesap sadece görüntüleme yetkisine sahip."); return; }
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case "newProforma": openProformaModal(); break;
    case "newProformaFor": openProformaModal(null, el.dataset.company); break;
    case "editProforma": openProformaModal(id); break;
    case "addContainer": addContainerToProforma(id); break;
    case "openCompanies": openCompanies(); break;
    case "removeCompany": removeCompany(el.dataset.name); break;
    case "openOrder": openOrderModal(id); break;
    case "openStatus": openStatusModal(id); break;
    case "openArrival": openArrivalModal(id); break;
    case "openWarehouse": openWarehouseModal(id); break;
    case "revert": revertStage(id); break;
    case "openDocs": openDocsModal(id); break;
    case "archive": toggleArchive(id, true); break;
    case "restore": toggleArchive(id, false); break;
    case "deleteProforma": permanentDeleteProforma(id); break;
    case "deleteContainer": permanentDeleteContainer(id); break;
    case "setTab": ui.tab = el.dataset.tab; renderAll(); break;
    case "filterCompany": ui.company = el.dataset.company; renderAll(); break;
    case "filterStage": ui.stage = ui.stage === el.dataset.stage ? "all" : el.dataset.stage; if (ui.tab !== "active") ui.tab = "active"; renderAll(); break;
    case "clearFilters": ui.stage = "all"; ui.q = ""; $("searchInput").value = ""; renderAll(); break;
    case "toggleDelivered": if (ui.expanded.has(id)) ui.expanded.delete(id); else ui.expanded.add(id); renderAll(); break;
    case "exportExcel": exportDetailedExcel(); break;
    case "exportPdf": exportPdfReport(); break;
    case "backup": exportBackup(); break;
    case "openRestore": openRestore(); break;
    case "openActivity": openActivity(); break;
    case "openColors": openColors(); break;
    case "pickColor": pickColor(id); break;
    case "newColorFor": openColors(orderSupplier()); break;
    case "delColor": removeColor(id); break;
    case "showCnt": showCntDetail(id); break;
    case "goRow": goRow(id); break;
    case "arrAll": ui.arrAll = !ui.arrAll; renderArrivals(); break;
  }
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if ($("modalSave").classList.contains("open")) resolveSave("cancel");
    else if ($("modalConfirm").classList.contains("open")) resolveConfirm(false);
    else {
      const open = [...document.querySelectorAll(".modal.open")];
      const top = open[open.length - 1];
      if (top) requestClose(top.id);   // sadece en üstteki pencere; formsa önce sorar
    }
  }
  if (e.key === "Enter" && e.target) {
    if (e.target.id === "inputPinCode") validateAndExecutePin();
    if (e.target.id === "inputCompName") addCompany();
    if (e.target.id === "colCode" || e.target.id === "colName") addColor();
  }
});

$("searchInput").addEventListener("input", e => {
  ui.q = foldLow(e.target.value.trim());
  renderAll();
});

// =====================================================
// 11b. YEDEK (tüm veriyi tek dosyada indirir)
// =====================================================
function downloadBackup(lists, fileName) {
  const data = Object.assign({ app: "iplik-takip-masasi", version: 2, exportedAt: new Date().toISOString() }, lists);
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function exportBackup() {
  const stamp = todayISO() + " " + String(new Date().getHours()).padStart(2, "0") + ":" + String(new Date().getMinutes()).padStart(2, "0");
  downloadBackup({ companies: companyDocs, proformas, containers, colors, activity }, "Iplik_Takip_Yedek_" + todayISO() + ".json");
  saveData("app_last_backup", stamp);
  $("backupBtn").title = "Son yedek: " + stamp;
  toast("Yedek indirildi (" + proformas.length + " proforma, " + containers.length + " konteyner, " + colors.length + " renk)");
}

// =====================================================
// 11c. YEDEKTEN GERİ YÜKLEME
// "missing": sadece silinmiş / eksik kayıtlar eklenir, mevcutlara dokunulmaz.
// "full": dört liste yedekteki haline döner. Bildirim geçmişi hiçbir durumda değişmez.
// =====================================================
const RS_COLS = ["companies", "proformas", "containers", "colors"];
const rsCol = k => ({ companies: companiesCol, proformas: proformasCol, containers: containersCol, colors: colorsCol })[k];
const rs = { data: null, cur: null, busy: false, seq: 0 };
const rsPlain = x => JSON.parse(JSON.stringify(x));
const rsKey = v => Array.isArray(v) ? "[" + v.map(rsKey).join() + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + rsKey(v[k])).join() + "}" : JSON.stringify(v);

function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { return null; }
  if (!d || d.app !== "iplik-takip-masasi") return null;
  const out = { at: Date.parse(d.exportedAt) || 0 };
  for (const k of RS_COLS) {
    const list = d[k];
    if (!Array.isArray(list)) return null;
    const ids = new Set();
    for (const x of list) {
      if (!x || typeof x !== "object" || typeof x.id !== "string" || !x.id || x.id.includes("/") || ids.has(x.id)) return null;
      ids.add(x.id);
    }
    out[k] = list;
  }
  return out.proformas.length || out.companies.length ? out : null;
}
// Güncel durum önbellekten değil sunucudan okunur
async function rsReadServer() {
  const read = Promise.all(RS_COLS.map(k => rsCol(k).get({ source: "server" })));
  const snaps = await Promise.race([read, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 15000))]);
  const cur = {};
  RS_COLS.forEach((k, i) => { cur[k] = snaps[i].docs.map(d => rsPlain(Object.assign({}, d.data(), { id: d.id }))); });
  return cur;
}
function rsLabel(k, x, pfs) {
  if (k === "companies") return "Firma: " + x.name;
  if (k === "colors") return "Renk: " + x.supplier + " / " + colorLabel(x);
  if (k === "proformas") return "Proforma: " + x.supplier + " / " + x.no;
  const pf = pfs.find(p => p.id === x.pfId);
  return "Konteyner: " + (pf ? pf.supplier + " / " + pf.no : x.pfNo || "") + " / " + x.order + (x.no ? " (" + x.no + ")" : "");
}
function planRestore(data, cur, mode) {
  const plan = { sets: [], dels: [], back: [], changed: [], gone: [] };
  RS_COLS.forEach(k => {
    const now = new Map(cur[k].map(x => [x.id, x])), old = new Set(data[k].map(x => x.id));
    data[k].forEach(x => {
      const c = now.get(x.id);
      if (!c) { plan.sets.push({ k, id: x.id, doc: x }); plan.back.push(rsLabel(k, x, data.proformas)); }
      else if (mode === "full" && rsKey(c) !== rsKey(x)) { plan.sets.push({ k, id: x.id, doc: x }); plan.changed.push(rsLabel(k, x, data.proformas)); }
    });
    if (mode === "full") cur[k].forEach(x => { if (!old.has(x.id)) { plan.dels.push({ k, id: x.id }); plan.gone.push(rsLabel(k, x, cur.proformas)); } });
  });
  // Mevcut bir proformaya konteyner geri geldiyse sıra numaraları ve toplam yenilenir
  if (mode === "missing") {
    const added = plan.sets.filter(s => s.k === "containers");
    new Set(added.map(s => s.doc.pfId)).forEach(pfId => {
      if (!cur.proformas.some(p => p.id === pfId)) return;
      const list = cur.containers.concat(added.map(s => s.doc)).filter(c => c.pfId === pfId).sort(byIndex);
      list.forEach((c, i) => {
        const pos = { orderIndex: i + 1, order: (i + 1) + " / " + list.length }, a = added.find(s => s.id === c.id);
        if (a) a.doc = Object.assign({}, a.doc, pos);
        else plan.sets.push({ k: "containers", id: c.id, doc: pos, merge: true });
      });
      plan.sets.push({ k: "proformas", id: pfId, doc: { total: list.length }, merge: true });
    });
  }
  return plan;
}
const rsMode = () => document.querySelector('input[name="rsMode"]:checked').value;
function rsError(t) { $("rsErr").textContent = t; $("rsErr").style.display = t ? "block" : "none"; }

function openRestore() {
  rs.data = rs.cur = null; rs.seq++;
  $("rsFile").value = ""; $("rsPass").value = "";
  $("rsFileName").textContent = "Yedek dosyası seç (.json)";
  document.querySelector('input[name="rsMode"][value="missing"]').checked = true;
  $("rsStep").hidden = true;
  rsError("");
  showModal("modalRestore");
}
async function pickRestoreFile(input) {
  const f = input.files[0], seq = ++rs.seq;
  if (!f) return;
  rs.data = rs.cur = null; $("rsStep").hidden = true; rsError("");
  $("rsFileName").textContent = f.name;
  const data = parseBackup(await f.text().catch(() => ""));
  if (seq !== rs.seq) return;
  if (!data) { rsError("Bu dosya geçerli bir yedek değil. “Yedek al” ile indirilen .json dosyasını seçin."); return; }
  $("rsInfo").textContent = "Güncel verilerle karşılaştırılıyor…"; $("rsPlan").innerHTML = ""; $("rsOpts").hidden = true; $("rsStep").hidden = false;
  try {
    const cur = await rsReadServer();
    if (seq !== rs.seq) return;
    rs.data = data; rs.cur = cur;
  } catch (e) {
    if (seq !== rs.seq) return;
    console.warn(e); $("rsStep").hidden = true;
    rsError("Sunucuya ulaşılamadı. İnternet bağlantısını kontrol edip dosyayı yeniden seçin.");
    input.value = ""; return;
  }
  $("rsInfo").innerHTML = "<b>Yedek tarihi: " + (data.at ? esc(fmtDateTime(data.at)) : "bilinmiyor") + "</b><br>" + data.proformas.length + " proforma, " + data.containers.length + " konteyner, " + data.companies.length + " firma, " + data.colors.length + " renk";
  $("rsOpts").hidden = false;
  renderRestorePlan();
}
function renderRestorePlan() {
  if (!rs.data) return;
  const mode = rsMode(), p = planRestore(rs.data, rs.cur, mode);
  const part = (cls, title, list) => list.length ? '<details class="rs-l ' + cls + '"' + (list.length <= 6 ? " open" : "") + "><summary>" + list.length + " " + title + "</summary><ul>" + list.map(x => "<li>" + esc(x) + "</li>").join("") + "</ul></details>" : "";
  const html = part("add", "kayıt geri gelecek", p.back) + part("chg", "kayıt yedekteki haline dönecek", p.changed) + part("del", "kayıt silinecek (yedekte yok)", p.gone);
  $("rsPlan").innerHTML = html || '<p class="wcheck ok">' + (mode === "missing" ? "Eksik kayıt yok. Yedekteki her şey zaten duruyor." : "Veriler bu yedekle aynı. Yapılacak bir şey yok.") + "</p>";
  $("rsPassBox").hidden = mode !== "full" || !html;
  const go = $("rsGo");
  go.disabled = !html;
  go.className = "btn " + (mode === "full" ? "btn-danger" : "btn-primary");
  go.textContent = mode === "full" ? "Yedeğe döndür" : "Geri getir";
}
async function runRestore() {
  if (rs.busy || readOnly || !rs.data) return;
  const mode = rsMode(), seq = rs.seq, data = rs.data, go = $("rsGo");
  const still = () => seq === rs.seq && $("modalRestore").classList.contains("open") && rsMode() === mode;
  rsError("");
  if (mode === "full" && !$("rsPass").value) { rsError("Giriş şifrenizi yazın."); $("rsPass").focus(); return; }
  rs.busy = true; go.disabled = true; go.textContent = "Kontrol ediliyor…";
  try {
    if (mode === "full") {
      try { await KaleAuth.checkPassword($("rsPass").value); }
      catch (e) { const t = KaleAuth.errText(e); rsError(t.startsWith("E-posta") ? "Şifre yanlış." : t); return; }
    }
    let cur;
    try { cur = await rsReadServer(); } catch (e) { console.warn(e); rsError("Sunucuya ulaşılamadı. Hiçbir şey değiştirilmedi."); return; }
    if (!still()) return;   // pencere kapatıldıysa veya seçim değiştiyse işlem yapılmaz
    const plan = planRestore(data, cur, mode), same = rsKey(planRestore(data, rs.cur, mode)) === rsKey(plan);
    rs.cur = cur;
    if (!same) { rsError("Veriler bu arada değişti. Listeyi yeniden kontrol edip tekrar basın."); return; }
    // Geri dönüş yolu: işlemden hemen önceki durum dosya olarak iner
    downloadBackup(Object.assign({}, cur, { activity }), "Iplik_Takip_Islem_Oncesi_" + todayISO() + "_" + new Date().toTimeString().slice(0, 5).replace(":", "") + ".json");
    const ops = plan.sets.concat(plan.dels), jobs = [];
    for (let i = 0; i < ops.length; i += 400) {
      const b = db.batch();
      ops.slice(i, i + 400).forEach(o => {
        const ref = rsCol(o.k).doc(o.id);
        if (!o.doc) { b.delete(ref); return; }
        const d = Object.assign({}, o.doc), t = d.createdAt;
        if (t && typeof t.seconds === "number") d.createdAt = new firebase.firestore.Timestamp(t.seconds, t.nanoseconds || 0);
        if (o.merge) b.set(ref, d, { merge: true }); else b.set(ref, d);
      });
      jobs.push(b.commit());
    }
    go.textContent = "Geri yükleniyor…";
    try { await Promise.all(jobs); } catch (e) { console.warn(e); rsError("Geri yükleme tamamlanamadı: kayıtların bir kısmı yazılmamış olabilir. Dosyayı yeniden seçip tekrar deneyin."); rs.data = null; return; }
    logAct("Yedek geri yüklendi (" + (data.at ? fmtDateTime(data.at) : "tarihsiz") + ") — " + [[plan.back, "geri geldi"], [plan.changed, "eski haline döndü"], [plan.gone, "silindi"]].filter(x => x[0].length).map(x => x[0].length + " kayıt " + x[1]).join(", "), "docs");
    rs.data = null;
    hideModal("modalRestore");
    toast("Yedek geri yüklendi");
  } finally {
    rs.busy = false; $("rsPass").value = "";
    if (rs.data) renderRestorePlan(); else go.textContent = "Geri getir";
  }
}

// =====================================================
// 12. RESİM RAPORU
// =====================================================
function exportPdfReport() {
  const act = activeContainers();
  if (!act.length) { toast("Aktif konteyner yok.", "err"); return; }
  if (typeof html2canvas === "undefined" || !window.jspdf) { toast("PDF kütüphanesi yüklenemedi. İnternet bağlantısını kontrol edin.", "err"); return; }

  const sumKg = list => list.reduce((a, c) => a + bestKg(c), 0);
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const tile = k => {
    const l = act.filter(c => stageOf(c) === k);
    return '<div class="rp-tile s-' + k + '"><div class="rp-tn">' + l.length + '</div><div class="rp-tl">' + STAGE[k].label + '</div><div class="rp-tt">' + (l.length ? fmtTon(sumKg(l)) : "&nbsp;") + "</div></div>";
  };

  const card = c => {
    const st = stageOf(c);
    const loaded = st === "green" || st === "red" || st === "blue";
    const kg = bestKg(c);
    const items = loaded && c.loadedItems && c.loadedItems.length
      ? c.loadedItems.map(i => [i.code, fmtNum(i.kg) + " kg" + (i.cartons ? " · " + fmtNum(i.cartons) + " karton" : "")])
      : (st === "white" ? [] : (c.orderItems || []).map(i => [i.code, fmtTonRaw(i.ton) + " t"]));
    const shown = items.slice(0, 3).map(i => '<div class="rp-it"><b>' + esc(i[0]) + "</b><span>" + esc(i[1]) + "</span></div>").join("") +
      (items.length > 3 ? '<div class="rp-it rp-muted">+' + (items.length - 3) + " kalem daha</div>" : "");

    let when = "";
    if (st === "white") when = '<span class="rp-muted">Detay bekleniyor</span>';
    else if (st === "yellow") when = '<span class="rp-muted">' + (c.orderDate ? "Sipariş " + esc(fmtDate(c.orderDate)) : "Siparişte") + "</span>";
    else if (st === "green") {
      if (c.arrivalDate) { const d = daysUntil(c.arrivalDate); when = 'Varış <b>' + esc(fmtDate(c.arrivalDate)) + '</b> <span class="' + (d < 0 ? "rp-late" : d <= 3 ? "rp-soon" : "rp-ok") + '">' + esc(relDays(d)) + "</span>"; }
      else when = '<span class="rp-muted">Varış tarihi girilmedi</span>';
    } else if (st === "red") when = '<b>Limanda</b>' + (c.arrivalDate ? " " + esc(fmtDate(c.arrivalDate)) : "");
    else when = 'Depo: <b>' + esc(c.warehouseName || "") + "</b> " + esc(fmtDate(c.warehouseDate));

    let doc = "";
    if (loaded) {
      const d = c.docsStatus || "pending";
      doc = '<div>Evrak: <span class="' + (d === "received" ? "rp-ok" : st === "red" ? "rp-late" : "rp-soon") + '">' + (d === "received" ? "Tamam" : d === "partial" ? "Eksik" : "Bekleniyor") + "</span></div>";
    }
    const idx = String(c.order || "").split("/");
    return '<div class="rp-card s-' + st + '"><div class="rp-ch"><span class="rp-ix">' + esc((idx[0] || "").trim()) + "<small>/ " + esc((idx[1] || "").trim()) + '</small></span><span class="rp-st">' + STAGE[st].label + "</span></div>" +
      '<div class="rp-cn">' + (c.no ? esc(c.no) : '<span class="rp-muted">Konteyner no yok</span>') + "</div>" +
      (c.shippingLine ? '<div class="rp-cl">' + esc(c.shippingLine) + (c.blNo ? " · B/L " + esc(c.blNo) : "") + "</div>" : "") +
      '<div class="rp-items">' + shown + "</div>" +
      '<div class="rp-foot2">' + (kg ? '<div class="rp-cw">' + (loaded && c.weightKg ? fmtNum(c.weightKg) + " kg" : fmtTon(kg)) + (cartonsOf(c) ? " · " + fmtNum(cartonsOf(c)) + " karton" : "") + "</div>" : "") +
      "<div>" + when + "</div>" + doc + "</div></div>";
  };

  const units = [];
  units.push('<div class="rp-top"><div><div class="rp-title">Sevkiyat Durum Raporu</div><div class="rp-sub">Aktif proformalar ve konteynerlerin güncel durumu</div></div>' +
    '<div class="rp-date">' + esc(fmtDate(todayISO())) + "<small>saat " + hhmm + "</small></div></div>" +
    '<div class="rp-tiles">' + STAGE_ORDER.map(tile).join("") + "</div>");

  companies.forEach(comp => {
    const pfs = proformas.filter(p => p.supplier === comp && !p.isArchived && act.some(c => c.pfId === p.id)).sort(pfOrder);
    if (!pfs.length) return;
    const all = act.filter(c => pfs.some(p => p.id === c.pfId));
    const head = '<div class="rp-co"><b>' + esc(comp) + "</b><span>" + pfs.length + " proforma · " + all.length + " konteyner · " + fmtTon(sumKg(all)) + "</span></div>";
    pfs.forEach((pf, k) => {
      const list = act.filter(c => c.pfId === pf.id).sort(byIndex);
      const bar = '<div class="rp-pfbar"><b>' + esc(pf.no) + "</b>" + (pf.incoterm ? "<span>" + esc(pf.incoterm) + "</span>" : "") +
        (pf.date ? "<span>" + esc(fmtDate(pf.date)) + "</span>" : "") +
        (pf.pricePerKg ? "<span>" + fmtPriceVal(pf.pricePerKg) + " $/kg</span>" : "") +
        specialPrices(pf).map(x => "<span>" + esc(x.code) + ": " + fmtPriceVal(Number(x.price)) + " $/kg</span>").join("") +
        '<span class="sp">' + list.length + " konteyner</span></div>";
      for (let r = 0; r < list.length; r += 5) {
        units.push((r === 0 ? (k === 0 ? head : "") + bar : "") + '<div class="rp-cards">' + list.slice(r, r + 5).map(card).join("") + "</div>");
      }
    });
  });

  const area = $("printCanvasArea");
  area.innerHTML = units.map(u => '<div class="rp-unit">' + u + "</div>").join("");
  const els = [...area.querySelectorAll(".rp-unit")];
  toast("PDF hazırlanıyor...");
  Promise.all(els.map(el => html2canvas(el, { scale: 2, useCORS: true, backgroundColor: "#ffffff" }))).then(canvases => {
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const PW = 297, PH = 210, M = 9, FOOT = 8, GAP = 3;
    const W = PW - 2 * M, maxY = PH - M - FOOT;
    let y = M, page = 1;
    canvases.forEach(cv => {
      const h = cv.height * W / cv.width;
      if (y + h > maxY && y > M) { pdf.addPage(); page++; y = M; }
      pdf.addImage(cv.toDataURL("image/jpeg", 0.92), "JPEG", M, y, W, Math.min(h, maxY - M));
      y += h + GAP;
    });
    const n = pdf.getNumberOfPages();
    pdf.setFontSize(8); pdf.setTextColor(110, 122, 135);
    for (let p = 1; p <= n; p++) {
      pdf.setPage(p);
      pdf.text("Iplik Takip Masasi  |  " + fmtDate(todayISO()) + " " + hhmm, M, PH - 6);
      pdf.text("Sayfa " + p + " / " + n, PW - M, PH - 6, { align: "right" });
    }
    pdf.save("Sevkiyat_Durum_Raporu_" + todayISO() + ".pdf");
    area.innerHTML = "";
    toast("PDF indirildi");
  }).catch(err => {
    area.innerHTML = "";
    toast("PDF oluşturulamadı: " + err, "err");
  });
}

// =====================================================
// 13. EXCEL RAPORU (.xlsx, renkli)
// =====================================================
async function exportDetailedExcel() {
  if (!containers.length) { toast("Raporlanacak konteyner yok.", "err"); return; }
  if (typeof ExcelJS === "undefined") { toast("Excel kütüphanesi yüklenemedi. İnternet bağlantısını kontrol edin.", "err"); return; }

  const statusColors = { white: "FFFFFF", yellow: "FFF2CC", green: "DCE8FB", red: "E4E8EC", blue: "FDE1DF" };   // beyaz=sipariş bekleyen, sarı=siparişte, mavi=yolda, gümüş=limanda, kırmızı=depoda
  const fill = hex => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + hex } });
  const thin = { style: "thin", color: { argb: "FFC8D0D8" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  const pfMap = {};
  proformas.forEach(p => { pfMap[p.id] = p; });

  const rows = containers.slice().sort((a, b) => {
    const s = String(a.supplier || "").localeCompare(String(b.supplier || ""), "tr");
    if (s) return s;
    const pa = pfMap[a.pfId], pb = pfMap[b.pfId];
    const t = pa && pb ? pfOrder(pa, pb) : 0;
    return t || byIndex(a, b);
  });

  const wb = new ExcelJS.Workbook();
  wb.creator = "İplik Takip Masası";
  wb.created = new Date();

  const ws = wb.addWorksheet("Konteynerler", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "Tedarikçi firma", key: "supplier", width: 20 },
    { header: "Proforma no", key: "pfNo", width: 16 },
    { header: "Proforma tarihi", key: "pfDate", width: 14 },
    { header: "Teslim şekli", key: "inc", width: 12 },
    { header: "Sıra", key: "order", width: 8 },
    { header: "Konteyner no", key: "no", width: 16 },
    { header: "Hat / acente", key: "line", width: 16 },
    { header: "B/L no", key: "bl", width: 16 },
    { header: "Durum", key: "status", width: 14 },
    { header: "Masa", key: "desk", width: 13 },
    { header: "Evrak", key: "docs", width: 12 },
    { header: "Evrak tarihi", key: "docsDate", width: 13 },
    { header: "Net ağırlık (kg)", key: "kg", width: 16 },
    { header: "Toplam karton", key: "cartons", width: 14 },
    { header: "Toplam tutar ($)", key: "cost", width: 16 },
    { header: "Birim fiyat ($/kg)", key: "unit", width: 14 },
    { header: "Ek masraf ($)", key: "extra", width: 14 },
    { header: "Toplam maliyet ($)", key: "landed", width: 16 },
    { header: "Ön ödeme ($)", key: "advance", width: 14 },
    { header: "Kalan ödeme ($)", key: "balance", width: 16 },
    { header: "Maliyet ($/kg)", key: "perkg", width: 14 },
    { header: "Sipariş tarihi", key: "orderDate", width: 14 },
    { header: "Yükleme tarihi", key: "loadDate", width: 14 },
    { header: "Tahmini varış", key: "arrival", width: 14 },
    { header: "Depo teslim tarihi", key: "whDate", width: 16 },
    { header: "Teslim depo", key: "whName", width: 13 },
    { header: "İplik ve renk kodları", key: "items", width: 50 }
  ];
  const hr = ws.getRow(1);
  hr.height = 30;
  hr.eachCell(cell => {
    cell.fill = fill("10283B");
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = border;
  });

  let totalKg = 0, ordered = 0, onTheWay = 0, delivered = 0, totalInvoice = 0, totalExtra = 0, totalAdvance = 0, totalCartons = 0;
  const bySupplier = {};

  rows.forEach(c => {
    const pf = pfMap[c.pfId] || {};
    const st = stageOf(c);
    const kg = bestKg(c);
    totalKg += kg;
    if (st === "yellow") ordered++;
    if (st === "green" || st === "red") onTheWay++;
    if (st === "blue") delivered++;
    const sName = c.supplier || "—";
    if (!bySupplier[sName]) bySupplier[sName] = { count: 0, kg: 0 };
    bySupplier[sName].count++;
    bySupplier[sName].kg += kg;

    const loaded = st === "green" || st === "red" || st === "blue";
    let items = "";
    if (loaded && c.loadedItems && c.loadedItems.length) items = c.loadedItems.map(i => i.code + ": " + fmtNum(i.kg) + " kg" + (i.cartons ? " / " + fmtNum(i.cartons) + " karton" : "")).join(" | ");
    else if (c.orderItems && c.orderItems.length) items = c.orderItems.map(i => i.code + ": " + fmtTonRaw(i.ton) + " t").join(" | ");

    const invoice = costOf(c), extra = Number(c.extraCost) || 0;
    totalAdvance += advanceOf(c); totalInvoice += invoice; totalExtra += extra; totalCartons += cartonsOf(c);
    const kgForCost = c.weightKg || kg;
    const row = ws.addRow({
      supplier: c.supplier || "", pfNo: c.pfNo || "", pfDate: fmtDate(c.pfDate), inc: pf.incoterm || "—",
      order: c.order || "",
      no: c.no || "—", line: c.shippingLine || "—", bl: c.blNo || "—",
      status: STAGE[st].label, desk: pf.isArchived ? "Arşivde" : "Aktif",
      docs: loaded ? docLabel(c) : "—", docsDate: loaded && c.docsDate ? fmtDate(c.docsDate) : "—", kg: kg || null, cartons: cartonsOf(c) || null, cost: invoice || null, unit: unitOf(c) || null, extra: extra || null, landed: invoice ? invoice + extra : null, advance: advanceOf(c) || null, balance: invoice && advanceOf(c) ? round2(invoice - advanceOf(c)) : null, perkg: invoice && kgForCost ? Math.round((invoice + extra) / kgForCost * 10000) / 10000 : null,
      orderDate: fmtDate(c.orderDate) || "—", loadDate: fmtDate(c.loadingDate) || "—",
      arrival: fmtDate(c.arrivalDate) || "—", whDate: fmtDate(c.warehouseDate) || "—",
      whName: c.warehouseName || "—", items
    });
    const bg = fill(statusColors[st]);
    row.eachCell(cell => { cell.fill = bg; cell.border = border; cell.alignment = { vertical: "middle", wrapText: true }; });
    row.getCell("supplier").font = { bold: true };
    row.getCell("status").font = { bold: true };
    row.getCell("kg").numFmt = "#,##0";
    row.getCell("kg").alignment = { vertical: "middle", horizontal: "right" };
    ["cost", "extra", "landed", "advance", "balance"].forEach(k => { row.getCell(k).numFmt = "#,##0.00"; row.getCell(k).alignment = { vertical: "middle", horizontal: "right" }; });
    ["unit", "perkg"].forEach(k => { row.getCell(k).numFmt = "0.0000"; row.getCell(k).alignment = { vertical: "middle", horizontal: "right" }; });
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 27 } };

  const sm = wb.addWorksheet("Özet");
  sm.columns = [{ width: 38 }, { width: 26 }, { width: 18 }];
  sm.addRow(["İplik ithalat sevkiyat raporu"]).font = { bold: true, size: 14, color: { argb: "FF10283B" } };
  sm.addRow(["Rapor tarihi: " + nowStr()]).font = { color: { argb: "FF6B7D8C" } };
  sm.addRow([]);
  [
    ["Toplam konteyner", containers.length + " adet", "ECEFF2"],
    ["Siparişte (yüklenmemiş)", ordered + " konteyner", "FFF2CC"],
    ["Yolda veya limanda", onTheWay + " konteyner", "DCE8FB"],
    ["Depoya teslim edilen", delivered + " konteyner", "FDE1DF"],
    ["Toplam ağırlık", fmtNum(totalKg) + " kg (" + (totalKg / 1000).toFixed(2) + " ton)", "FFF2CC"],
    ["Toplam karton", fmtNum(totalCartons) + " adet", "ECEFF2"],
    ["Toplam tutar", fmtMoney(totalInvoice), "DCE8FB"],
    ["Toplam maliyet (tutar + ek masraf)", fmtMoney(totalInvoice + totalExtra), "DCE8FB"],
    ["Toplam ön ödeme", fmtMoney(totalAdvance), "FFF2CC"],
    ["Kalan ödeme (tutar − ön ödeme)", fmtMoney(totalInvoice - totalAdvance), "FFF2CC"]
  ].forEach(l => {
    const r = sm.addRow([l[0], l[1]]);
    r.eachCell(cell => { cell.fill = fill(l[2]); cell.border = border; });
    r.getCell(1).font = { bold: true };
    r.getCell(2).font = { bold: true };
  });
  sm.addRow([]);
  const bh = sm.addRow(["Firma", "Konteyner sayısı", "Ağırlık (kg)"]);
  bh.eachCell(cell => { cell.fill = fill("10283B"); cell.font = { bold: true, color: { argb: "FFFFFFFF" } }; cell.alignment = { horizontal: "center" }; cell.border = border; });
  Object.keys(bySupplier).sort((a, b) => a.localeCompare(b, "tr")).forEach(name => {
    const r = sm.addRow([name, bySupplier[name].count, bySupplier[name].kg]);
    r.eachCell(cell => { cell.border = border; });
    r.getCell(3).numFmt = "#,##0";
  });

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "Iplik_Konteyner_Raporu_" + todayISO() + ".xlsx";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast("Excel dosyası indirildi");
}

// =====================================================
// 14. BULUT DİNLEME VE BAŞLANGIÇ
// =====================================================
function listen(col, apply) {
  col.onSnapshot({ includeMetadataChanges: true }, snap => {
    const online = !snap.metadata.fromCache;
    // Önbellekten gelen boş sonuç doğrulanamaz; sunucudan gelen boş sonuç gerçektir
    if (snap.empty && snap.metadata.fromCache) { setBadge(false); return; }
    apply(snap.docs.map(d => Object.assign({}, d.data(), { id: d.id })));
    cacheAll();
    setBadge(online);
  }, err => { console.warn(err); setBadge(false); if (err && err.code === "permission-denied") KaleAuth.denied(); });
}

function startCloudSync() {
  listen(companiesCol, docs => {
    if (docs.length === 0 && !loadData("app_companies_seeded", false)) {
      saveData("app_companies_seeded", true);
      remoteBatch(b => companyDocs.forEach((c, i) => {
        b.set(companiesCol.doc(c.id), { name: c.name, order: typeof c.order === "number" ? c.order : i, createdAt: serverTs() });
      }));
      return;
    }
    setCompanies(docs);
    if (ui.company !== "all" && !companies.includes(ui.company)) ui.company = "all";
    updateCompanyList();
    renderAll();
  });
  listen(proformasCol, docs => { proformas = docs; renderAll(); });
  listen(containersCol, docs => { containers = docs; renderAll(); });
  listen(colorsCol, docs => { colors = docs; renderColors(); renderOrderChips(); });
  listen(activityCol, docs => {
    docs.sort((a, b) => (b.at || 0) - (a.at || 0));
    if (docs.length > 260) remoteBatch(b => docs.slice(200).forEach(d => b.delete(activityCol.doc(d.id))));   // eski kayıtları temizle
    activity = docs.slice(0, 200);
    renderBell();
  });
}

function init(role) {
  readOnly = role === "view";
  if (readOnly) {
    document.documentElement.classList.add("ro");
    $("syncBadge").insertAdjacentHTML("afterend", '<span class="sync ro-tag">Sadece görüntüleme</span>');
  }
  $("brandMark").innerHTML = ic("stack");
  if (!loadData("app_act_seen", 0)) saveData("app_act_seen", Date.now());
  renderBell();
  try { const lb = localStorage.getItem("app_last_backup"); if (lb) $("backupBtn").title = "Son yedek: " + JSON.parse(lb); } catch (e) {}
  $("searchBox").insertAdjacentHTML("afterbegin", ic("search"));
  updateCompanyList();
  renderAll();
  window.addEventListener("offline", () => setBadge(false));
  setInterval(renderAll, 30 * 60 * 1000);   // gün değişince "kaç gün kaldı" yazıları tazelenir
  if (db) startCloudSync(); else setBadge(false);
}
KaleAuth.start(init);   // giriş yapılmadan hiçbir veri okunmaz ve çizilmez
