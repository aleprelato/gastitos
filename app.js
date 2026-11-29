"use strict";

/* ============ Config ============ */
const CATS = [
  { id: "comida", n: "Comida", e: "🍽️", c: "#e8743b" },
  { id: "super", n: "Súper", e: "🛒", c: "#2e9e5b" },
  { id: "transporte", n: "Transporte", e: "🚌", c: "#3b82c4" },
  { id: "auto", n: "Auto", e: "⛽", c: "#7a5af8" },
  { id: "hogar", n: "Hogar", e: "🏠", c: "#c9a227" },
  { id: "servicios", n: "Servicios", e: "💡", c: "#d1457b" },
  { id: "salud", n: "Salud", e: "💊", c: "#e5484d" },
  { id: "ocio", n: "Ocio", e: "🎬", c: "#8e4ec6" },
  { id: "ropa", n: "Ropa", e: "👕", c: "#00a2c7" },
  { id: "educacion", n: "Educación", e: "📚", c: "#5b6ee1" },
  { id: "viajes", n: "Viajes", e: "✈️", c: "#12a594" },
  { id: "otros", n: "Otros", e: "🧾", c: "#8b8d98" },
];
const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
const LS = { cur: "gastos.currency", cat: "gastos.lastCat", met: "gastos.lastMethod" };

/* ============ Utilidades ============ */
const $ = id => document.getElementById(id);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = n => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const getLS = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const setLS = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

let currency = getLS(LS.cur, "ARS");
const fmt = n => {
  try { return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(n); }
  catch { return "$ " + n.toFixed(2); }
};
const curSymbol = () => {
  try { return new Intl.NumberFormat("es-AR", { style: "currency", currency }).formatToParts(0).find(p => p.type === "currency").value; }
  catch { return "$"; }
};

function parseAmount(str) {
  let s = String(str || "").replace(/[^\d.,]/g, "");
  if (!s) return NaN;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) {
    const dec = lc > ld ? "," : ".";
    const th = dec === "," ? /\./g : /,/g;
    s = s.replace(th, "").replace(dec, ".");
  } else if (lc > -1) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (ld > -1) {
    s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
  }
  const v = parseFloat(s);
  return isFinite(v) ? v : NaN;
}

function toast(msg, ms = 2200) {
  const t = $("toast");
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), ms);
}
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const buzz = () => { try { navigator.vibrate && navigator.vibrate(8); } catch {} };

/* ============ IndexedDB ============ */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("gastos-db", 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore("expenses", { keyPath: "id" });
        d.createObjectStore("receipts", { keyPath: "id" });
      };
      r.onsuccess = () => { DB.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = DB.db.transaction(store, mode);
      let out;
      try { out = fn(t); } catch (e) { rej(e); return; }
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  all(store) { return DB.tx(store, "readonly", t => t.objectStore(store).getAll()); },
  get(store, id) { return DB.tx(store, "readonly", t => t.objectStore(store).get(id)); },
  put(store, v) { return DB.tx(store, "readwrite", t => { t.objectStore(store).put(v); }); },
  del(store, id) { return DB.tx(store, "readwrite", t => { t.objectStore(store).delete(id); }); },
  clear() { return DB.tx(["expenses", "receipts"], "readwrite", t => { t.objectStore("expenses").clear(); t.objectStore("receipts").clear(); }); },
};

/* ============ Estado ============ */
let expenses = [];
const now = new Date();
let view = { y: now.getFullYear(), m: now.getMonth() };
let tab = "list";
let editing = null; // { id|null, cat, receiptBlob|null, hadReceipt, removed }
let urls = [];

const monthKey = (y, m) => `${y}-${pad(m + 1)}`;
const monthName = (y, m, long = true) =>
  new Date(y, m, 1).toLocaleDateString("es-AR", long ? { month: "long", year: "numeric" } : { month: "short" }).replace(".", "");
const inMonth = (e, y, m) => e.date.startsWith(monthKey(y, m));

/* ============ Render ============ */
function render() {
  $("monthLabel").textContent = monthName(view.y, view.m);
  renderList();
  if (tab === "summary") renderSummary();
  if (tab === "settings") renderSettings();
}

function renderList() {
  const q = $("search").value.trim().toLowerCase();
  const monthExp = expenses.filter(e => inMonth(e, view.y, view.m));
  const total = monthExp.reduce((s, e) => s + e.amount, 0);
  $("heroTotal").textContent = fmt(total);
  $("heroSub").textContent = monthExp.length ? `${monthExp.length} gasto${monthExp.length === 1 ? "" : "s"}` : "";

  let list = monthExp;
  if (q) list = list.filter(e => (e.note + " " + (CAT[e.cat]?.n || "") + " " + e.method).toLowerCase().includes(q));
  list = list.slice().sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);

  const box = $("list");
  if (!list.length) {
    box.innerHTML = `<div class="empty"><span class="big-ic">${q ? "🔍" : "🧾"}</span>${q ? "Sin resultados" : "Todavía no hay gastos este mes.<br>Tocá <b>+</b> para anotar el primero."}</div>`;
    return;
  }
  const groups = new Map();
  for (const e of list) { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); }
  let html = "";
  for (const [date, items] of groups) {
    const [y, m, d] = date.split("-").map(Number);
    const label = new Date(y, m - 1, d).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
    const sub = items.reduce((s, e) => s + e.amount, 0);
    html += `<div class="day-head"><span>${esc(label)}</span><span>${fmt(sub)}</span></div><div class="group">`;
    for (const e of items) {
      const c = CAT[e.cat] || CAT.otros;
      html += `<button class="item" data-id="${e.id}">
        <div class="ic">${c.e}</div>
        <div class="mid"><div class="t">${esc(e.note || c.n)}</div><div class="s">${esc(c.n)} · ${esc(e.method)}${e.hasReceipt ? '<span class="clip">📎</span>' : ""}</div></div>
        <div class="amt">${fmt(e.amount)}</div></button>`;
    }
    html += `</div>`;
  }
  box.innerHTML = html;
}

function renderSummary() {
  const monthExp = expenses.filter(e => inMonth(e, view.y, view.m));
  const total = monthExp.reduce((s, e) => s + e.amount, 0);

  // por categoría
  const byCat = {};
  for (const e of monthExp) byCat[e.cat] = (byCat[e.cat] || 0) + e.amount;
  const rows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  $("catBars").innerHTML = rows.length ? rows.map(([id, v]) => {
    const c = CAT[id] || CAT.otros;
    const pct = total ? v / total * 100 : 0;
    return `<div class="bar-row"><span>${c.e}</span>
      <div><div style="font-size:15px">${esc(c.n)}</div></div><span class="v">${fmt(v)}</span>
      <div class="track" style="grid-column:2/4"><div class="fill" style="width:${pct.toFixed(1)}%;background:${c.c}"></div></div>
      <span class="n">${pct.toFixed(0)}% del mes</span></div>`;
  }).join("") : `<p class="hint">Sin datos este mes.</p>`;

  // últimos 6 meses
  const ms = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(view.y, view.m - i, 1);
    const t = expenses.filter(e => inMonth(e, d.getFullYear(), d.getMonth())).reduce((s, e) => s + e.amount, 0);
    ms.push({ y: d.getFullYear(), m: d.getMonth(), t });
  }
  const max = Math.max(...ms.map(x => x.t), 1);
  $("monthBars").innerHTML = ms.map((x, i) =>
    `<div class="mcol ${i === 5 ? "cur" : ""}"><div class="b" style="height:${Math.max(x.t / max * 100, 2)}%"></div><div class="l">${esc(monthName(x.y, x.m, false))}</div></div>`).join("");

  // stats
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const isCur = view.y === now.getFullYear() && view.m === now.getMonth();
  const elapsed = isCur ? new Date().getDate() : daysInMonth;
  const biggest = monthExp.reduce((a, e) => (e.amount > (a?.amount || 0) ? e : a), null);
  $("stats").innerHTML = `
    <div class="stat"><div class="k">Promedio diario</div><div class="v">${fmt(total / elapsed)}</div></div>
    <div class="stat"><div class="k">Gasto promedio</div><div class="v">${fmt(monthExp.length ? total / monthExp.length : 0)}</div></div>
    <div class="stat"><div class="k">Mayor gasto</div><div class="v">${biggest ? fmt(biggest.amount) : "—"}</div></div>
    <div class="stat"><div class="k">Con comprobante</div><div class="v">${monthExp.filter(e => e.hasReceipt).length}/${monthExp.length}</div></div>`;
}

async function renderSettings() {
  $("currency").value = currency;
  let info = `${expenses.length} gastos guardados · ${expenses.filter(e => e.hasReceipt).length} comprobantes.`;
  try {
    if (navigator.storage?.estimate) {
      const { usage } = await navigator.storage.estimate();
      if (usage) info += ` Uso: ${(usage / 1048576).toFixed(1)} MB.`;
    }
  } catch {}
  $("storageInfo").textContent = info + " Los datos viven solo en este dispositivo: hacé copias de seguridad de vez en cuando.";
}

/* ============ Navegación ============ */
function setTab(t) {
  tab = t;
  for (const v of ["list", "summary", "settings"]) $("view-" + v).classList.toggle("hidden", v !== t);
  document.querySelectorAll(".tabbar [data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
  window.scrollTo(0, 0);
  render();
}
function shiftMonth(d) {
  const dt = new Date(view.y, view.m + d, 1);
  view = { y: dt.getFullYear(), m: dt.getMonth() };
  render();
}

/* ============ Imágenes ============ */
function loadImage(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(u); res(img); };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error("No se pudo leer la imagen")); };
    img.src = u;
  });
}
async function compress(file, max = 1800, q = 0.82) {
  const img = await loadImage(file);
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error("No se pudo comprimir"))), "image/jpeg", q));
}
function blobUrl(blob) { const u = URL.createObjectURL(blob); urls.push(u); return u; }
function freeUrls() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }

/* ============ Hoja de alta/edición ============ */
function buildChips() {
  $("catChips").innerHTML = CATS.map(c =>
    `<button type="button" class="chip" data-cat="${c.id}"><span class="e">${c.e}</span><span>${c.n}</span></button>`).join("");
}
function selectCat(id) {
  editing.cat = id;
  document.querySelectorAll("#catChips .chip").forEach(b => b.classList.toggle("sel", b.dataset.cat === id));
}
function showReceipt(blob) {
  if (blob) {
    freeUrls();
    $("receiptImg").src = blobUrl(blob);
    $("receiptPreview").classList.remove("hidden");
    document.querySelector(".receipt-actions").classList.add("hidden");
  } else {
    $("receiptPreview").classList.add("hidden");
    document.querySelector(".receipt-actions").classList.remove("hidden");
    $("receiptImg").removeAttribute("src");
  }
  $("ocrStatus").textContent = "";
}

async function openSheet(id) {
  const e = id ? expenses.find(x => x.id === id) : null;
  editing = { id: id || null, cat: e?.cat || getLS(LS.cat, "comida"), blob: null, hadReceipt: !!e?.hasReceipt, removed: false };
  $("sheetTitle").textContent = e ? "Editar gasto" : "Nuevo gasto";
  $("curSymbol").textContent = curSymbol();
  $("fAmount").value = e ? String(e.amount).replace(".", ",") : "";
  $("fDate").value = e?.date || todayStr();
  $("fNote").value = e?.note || "";
  $("fMethod").value = e?.method || getLS(LS.met, "Efectivo");
  $("deleteBtn").classList.toggle("hidden", !e);
  selectCat(editing.cat);
  showReceipt(null);
  if (e?.hasReceipt) {
    try {
      const r = await DB.get("receipts", e.id);
      if (r?.blob) { editing.blob = r.blob; editing.fromDb = true; showReceipt(r.blob); }
    } catch {}
  }
  $("backdrop").classList.remove("hidden");
  $("sheet").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  $("sheet").querySelector(".sheet-body").scrollTop = 0;
  if (!e) setTimeout(() => $("fAmount").focus(), 60);
}
function closeSheet() {
  $("sheet").classList.add("hidden");
  $("backdrop").classList.add("hidden");
  document.body.style.overflow = "";
  document.activeElement?.blur?.();
  freeUrls();
  editing = null;
}

async function saveExpense() {
  const amount = parseAmount($("fAmount").value);
  if (!(amount > 0)) { toast("Ingresá un monto válido"); $("fAmount").focus(); return; }
  const date = $("fDate").value || todayStr();
  const base = editing.id ? expenses.find(x => x.id === editing.id) : null;
  const rec = {
    id: editing.id || uid(),
    amount: Math.round(amount * 100) / 100,
    cat: editing.cat,
    date,
    note: $("fNote").value.trim(),
    method: $("fMethod").value,
    hasReceipt: !!editing.blob,
    created: base?.created || Date.now(),
    updated: Date.now(),
  };
  try {
    await DB.put("expenses", rec);
    if (editing.blob && !editing.fromDb) await DB.put("receipts", { id: rec.id, blob: editing.blob });
    if (!editing.blob && (editing.hadReceipt || editing.removed)) await DB.del("receipts", rec.id);
  } catch (err) {
    toast("No se pudo guardar: " + (err?.message || "error de almacenamiento"), 4000);
    return;
  }
  const i = expenses.findIndex(x => x.id === rec.id);
  if (i >= 0) expenses[i] = rec; else expenses.push(rec);
  setLS(LS.cat, rec.cat); setLS(LS.met, rec.method);
  // ir al mes del gasto
  const [y, m] = date.split("-").map(Number);
  view = { y, m: m - 1 };
  closeSheet();
  buzz();
  render();
  toast("Gasto guardado");
}

async function deleteExpense() {
  if (!editing?.id) return;
  if (!confirm("¿Eliminar este gasto?")) return;
  await DB.del("expenses", editing.id);
  await DB.del("receipts", editing.id);
  expenses = expenses.filter(x => x.id !== editing.id);
  closeSheet(); render(); toast("Gasto eliminado");
}

async function onFile(file) {
  if (!file) return;
  try {
    toast("Procesando imagen…", 1500);
    const blob = await compress(file);
    editing.blob = blob; editing.fromDb = false; editing.removed = false;
    showReceipt(blob);
    $("ocrStatus").textContent = "Tip: tocá “Autocompletar” para leer monto y fecha del ticket.";
  } catch (err) {
    toast(err.message || "No se pudo cargar la imagen", 3500);
  }
}

/* ============ OCR (Tesseract.js, carga bajo demanda) ============ */
let tessPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessPromise) {
    tessPromise = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = () => res(window.Tesseract);
      s.onerror = () => { tessPromise = null; rej(new Error("Sin conexión para cargar el OCR")); };
      document.head.appendChild(s);
    });
  }
  return tessPromise;
}

function parseReceiptText(text) {
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const numRe = /(?:\$|ARS|USD|U\$S)?\s*(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{2})|\d+[.,]\d{2}|\d{3,})/g;
  const amountsIn = line => {
    const out = []; let m;
    numRe.lastIndex = 0;
    while ((m = numRe.exec(line))) { const v = parseAmount(m[1].replace(/\s/g, "")); if (v > 0 && v < 1e9) out.push(v); }
    return out;
  };
  let amount = NaN;
  // 1) líneas con "total" (ignorando subtotal)
  const totalLines = lines.filter(l => /total/i.test(l) && !/sub\s*-?\s*total/i.test(l));
  for (const l of totalLines.reverse()) {
    const a = amountsIn(l);
    if (a.length) { amount = Math.max(...a); break; }
  }
  // 2) si no, el mayor importe con decimales
  if (!isFinite(amount)) {
    const all = lines.flatMap(amountsIn);
    if (all.length) amount = Math.max(...all);
  }
  // fecha
  let date = null;
  const dm = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (dm) {
    let [_, d, m, y] = dm; d = +d; m = +m; y = +y;
    if (y < 100) y += 2000;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100) date = `${y}-${pad(m)}-${pad(d)}`;
  }
  // comercio: primera línea con letras
  const shop = lines.find(l => /[A-Za-zÁÉÍÓÚÑáéíóúñ]{4,}/.test(l) && !/factura|ticket|cuit|comprobante|fecha/i.test(l));
  return { amount, date, shop: shop ? shop.replace(/[^\wÁÉÍÓÚÑáéíóúñ .&'-]/g, "").slice(0, 40).trim() : "" };
}

async function runOcr() {
  if (!editing?.blob) return;
  const st = $("ocrStatus");
  const btn = $("ocrBtn");
  btn.disabled = true;
  try {
    st.textContent = "Cargando motor de lectura…";
    const T = await loadTesseract();
    const { data } = await T.recognize(editing.blob, "spa", {
      logger: m => { if (m.status === "recognizing text") st.textContent = `Leyendo… ${Math.round(m.progress * 100)}%`; else if (m.status) st.textContent = "Preparando…"; },
    });
    const r = parseReceiptText(data.text || "");
    const found = [];
    if (isFinite(r.amount)) { $("fAmount").value = String(r.amount).replace(".", ","); found.push("monto"); }
    if (r.date) { $("fDate").value = r.date; found.push("fecha"); }
    if (r.shop && !$("fNote").value.trim()) { $("fNote").value = r.shop; found.push("comercio"); }
    st.textContent = found.length ? `Detectado: ${found.join(", ")}. Revisalo antes de guardar.` : "No pude leer datos claros. Cargalos a mano.";
  } catch (err) {
    st.textContent = err.message || "No se pudo leer el comprobante.";
  } finally {
    btn.disabled = false;
  }
}

/* ============ Exportar / Importar ============ */
async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e.name === "AbortError") return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const csvCell = v => { const s = String(v ?? ""); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

async function exportCsv() {
  if (!expenses.length) return toast("No hay gastos para exportar");
  const rows = [["Fecha", "Monto", "Moneda", "Categoría", "Nota", "Medio de pago", "Comprobante"]];
  expenses.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach(e =>
    rows.push([e.date, String(e.amount).replace(".", ","), currency, CAT[e.cat]?.n || e.cat, e.note, e.method, e.hasReceipt ? "Sí" : "No"]));
  const csv = "﻿" + rows.map(r => r.map(csvCell).join(";")).join("\r\n");
  await saveFile(new Blob([csv], { type: "text/csv;charset=utf-8" }), `gastos-${todayStr()}.csv`);
}
const blobToDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlToBlob = async u => (await fetch(u)).blob();

async function exportJson() {
  toast("Preparando copia…", 1500);
  const receipts = await DB.all("receipts");
  const out = { app: "gastos", version: 1, currency, exported: new Date().toISOString(), expenses, receipts: [] };
  for (const r of receipts) out.receipts.push({ id: r.id, data: await blobToDataUrl(r.blob) });
  await saveFile(new Blob([JSON.stringify(out)], { type: "application/json" }), `gastos-backup-${todayStr()}.json`);
}
async function importJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== "gastos" || !Array.isArray(data.expenses)) throw new Error("Archivo no válido");
    if (!confirm(`Se importarán ${data.expenses.length} gastos. Los que ya existan se actualizan. ¿Continuar?`)) return;
    for (const e of data.expenses) await DB.put("expenses", e);
    for (const r of data.receipts || []) await DB.put("receipts", { id: r.id, blob: await dataUrlToBlob(r.data) });
    expenses = await DB.all("expenses");
    render(); toast("Copia restaurada");
  } catch (err) { toast("Error: " + err.message, 3500); }
}

/* ============ Init ============ */
async function init() {
  buildChips();
  $("currency").value = currency;
  try { await DB.open(); expenses = await DB.all("expenses"); }
  catch { toast("Tu navegador no permite guardar datos (¿modo privado?)", 6000); }
  try { navigator.storage?.persist?.(); } catch {}

  document.querySelectorAll(".tabbar [data-tab]").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $("addBtn").addEventListener("click", () => openSheet(null));
  $("prevMonth").addEventListener("click", () => shiftMonth(-1));
  $("nextMonth").addEventListener("click", () => shiftMonth(1));
  $("search").addEventListener("input", renderList);
  $("list").addEventListener("click", e => { const b = e.target.closest(".item"); if (b) openSheet(b.dataset.id); });

  $("catChips").addEventListener("click", e => { const b = e.target.closest(".chip"); if (b) { selectCat(b.dataset.cat); buzz(); } });
  $("cancelBtn").addEventListener("click", closeSheet);
  $("backdrop").addEventListener("click", closeSheet);
  $("saveBtn").addEventListener("click", saveExpense);
  $("deleteBtn").addEventListener("click", deleteExpense);
  $("fAmount").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("fNote").focus(); } });
  $("fNote").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });

  $("scanBtn").addEventListener("click", () => $("camInput").click());
  $("galleryBtn").addEventListener("click", () => $("galInput").click());
  $("camInput").addEventListener("change", e => { onFile(e.target.files[0]); e.target.value = ""; });
  $("galInput").addEventListener("change", e => { onFile(e.target.files[0]); e.target.value = ""; });
  $("ocrBtn").addEventListener("click", runOcr);
  $("rmImgBtn").addEventListener("click", () => { editing.blob = null; editing.removed = true; editing.fromDb = false; showReceipt(null); });
  $("viewBtn").addEventListener("click", () => { $("viewerImg").src = $("receiptImg").src; $("viewer").classList.remove("hidden"); });
  $("closeViewer").addEventListener("click", () => $("viewer").classList.add("hidden"));
  $("viewer").addEventListener("click", e => { if (e.target.id === "viewer") $("viewer").classList.add("hidden"); });

  $("currency").addEventListener("change", e => { currency = e.target.value; setLS(LS.cur, currency); render(); });
  $("exportCsv").addEventListener("click", exportCsv);
  $("exportJson").addEventListener("click", exportJson);
  $("importJson").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", e => { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ""; });
  $("wipe").addEventListener("click", async () => {
    if (!confirm("Esto borra TODOS los gastos y comprobantes de este dispositivo. ¿Seguro?")) return;
    if (!confirm("Última confirmación: no se puede deshacer.")) return;
    await DB.clear(); expenses = []; render(); toast("Datos borrados");
  });

  render();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}
init();
