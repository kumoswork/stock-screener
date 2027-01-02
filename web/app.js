/* KUMO$ screener SPA */
const FAV_KEY = "kumo_favorites";
const FAV_BACKUP_KEY = "kumo_favorites_backup";
const PORTFOLIO_KEY = "kumo_portfolio";
const FILTER_KEY = "kumo_filters";
const ANGLE_HISTORY_KEY = "kumo_angle_history_v1";
let autosaveTimer = null;
let suppressAutosave = false;
let sidebarHistoryPushed = false;
let favSyncTimer = null;
let quoteReqId = 0;
let pendingFavCode = null;
const GRADE_CLASS = { A: "hot", B: "watch", C: "neutral", D: "warn" };

const state = {
  mode: "filter",
  market: "ALL",
  meta: null,
  selectedCode: null,
  selectedLabel: "",
  rows: [],
  sortKey: "attractiveness",
  sortDir: "desc",
  portfolio: null, // { name, token }
  resultsByMode: {
    filter: null,
    search: null,
    favorites: null,
    angle: null,
  },
  angleHistory: loadAngleHistory(),
  angleStock: null,
};

function loadAngleHistory() {
  try {
    const rows = JSON.parse(localStorage.getItem(ANGLE_HISTORY_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter((r) => r && r.id && r.name) : [];
  } catch (_) { return []; }
}

function saveAngleHistory() {
  localStorage.setItem(ANGLE_HISTORY_KEY, JSON.stringify(state.angleHistory));
}

function renderAngleHistory() {
  const host = $("angle-history");
  if (!host) return;
  const rows = state.angleHistory;
  $("angle-count").textContent = `${rows.length}개`;
  $("angle-empty").hidden = rows.length > 0;
  host.innerHTML = rows.map((r) => `<div class="angle-history-row${r.starred ? " starred" : ""}">
    <span class="angle-kind">${r.type === "stock" ? "주식" : "코인"}</span>
    <span class="angle-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</span>
    <span>${Number(r.drop).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}%</span>
    <span>${Number(r.days).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}일</span>
    <span class="angle-slope">${Number(r.slope).toFixed(4)}</span>
    <span>${Number(r.angle).toFixed(2)}°</span>
    <span class="angle-row-actions"><i class="angle-dot ${r.quality}" title="${r.quality === "good" ? "좋음" : r.quality === "normal" ? "보통" : "나쁨"}" aria-label="${r.quality}"></i><button type="button" class="angle-star${r.starred ? " on" : ""}" data-angle-star="${r.id}" aria-label="별표시">${r.starred ? "★" : "☆"}</button><button type="button" class="angle-delete" data-angle-delete="${r.id}" aria-label="기록 삭제">×</button></span>
  </div>`).join("");
}

function calculateAngle() {
  const type = document.querySelector('input[name="angle-type"]:checked')?.value || "stock";
  const drop = Number($("angle-drop").value);
  const days = Number($("angle-days").value);
  const err = $("angle-error");
  let name = type === "stock" ? state.angleStock?.label : $("angle-name").value.trim();
  if (!name) { err.textContent = type === "stock" ? "기존 종목 목록에서 종목을 선택하세요." : "코인명을 입력하세요."; err.hidden = false; return; }
  if (!Number.isFinite(drop) || drop <= 0 || !Number.isFinite(days) || days <= 0) { err.textContent = "낙폭과 시간을 0보다 큰 숫자로 입력하세요."; err.hidden = false; return; }
  err.hidden = true;
  const slope = drop / days;
  const angle = Math.atan(slope) * 180 / Math.PI;
  const goodMax = type === "stock" ? 0.1 : 0.2;
  const badFrom = type === "stock" ? 0.2 : 0.3;
  const quality = slope <= goodMax ? "good" : slope < badFrom ? "normal" : "bad";
  state.angleHistory.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, type, name, drop, days, slope, angle, quality, starred: false, createdAt: new Date().toISOString() });
  state.angleHistory = state.angleHistory.slice(0, 500);
  saveAngleHistory();
  renderAngleHistory();
  setStatus(`기본기울기 ${slope.toFixed(4)} · 직관적 각도 ${angle.toFixed(2)}°`);
}

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;");
}

function padCode(code) {
  return String(code ?? "").replace(/\D/g, "").padStart(6, "0");
}

function normalizeFavItem(raw) {
  const code = padCode(raw?.code || raw);
  if (!code || code === "000000") return null;
  let price = raw?.price_at_add;
  if (price != null && price !== "") {
    const n = Number(price);
    price = Number.isFinite(n) && n > 0 ? n : null;
  } else {
    price = null;
  }
  const added = raw?.added_at ? String(raw.added_at).slice(0, 10) : null;
  return { code, added_at: added, price_at_add: price };
}

function loadPortfolioSession() {
  try {
    const raw = localStorage.getItem(PORTFOLIO_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.name && data?.token) return { name: String(data.name), token: String(data.token) };
  } catch (_) {}
  return null;
}

function savePortfolioSession(session) {
  state.portfolio = session;
  try {
    if (session?.name && session?.token) {
      localStorage.setItem(PORTFOLIO_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(PORTFOLIO_KEY);
    }
  } catch (_) {}
  updateFavoritesPanel();
}

function clearPortfolioSession() {
  // 백업은 유지 — 서버 재배포로 날아도 같은 이름으로 복구 가능
  savePortfolioSession(null);
  try {
    localStorage.removeItem(FAV_KEY);
  } catch (_) {}
}

function loadBackupMap() {
  try {
    const raw = localStorage.getItem(FAV_BACKUP_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? data : {};
  } catch (_) {}
  return {};
}

function loadBackupItems(name) {
  const key = String(name || "").trim().toLowerCase();
  if (!key) return [];
  const map = loadBackupMap();
  const raw = map[key];
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeFavItem).filter(Boolean);
}

function saveBackupItems(name, items) {
  const key = String(name || "").trim().toLowerCase();
  if (!key) return;
  const map = loadBackupMap();
  const out = [];
  const seen = new Set();
  for (const raw of items || []) {
    const it = normalizeFavItem(raw);
    if (!it || seen.has(it.code)) continue;
    seen.add(it.code);
    out.push(it);
  }
  map[key] = out;
  try {
    localStorage.setItem(FAV_BACKUP_KEY, JSON.stringify(map));
  } catch (_) {}
}

function isPortfolioLoggedIn() {
  return !!(state.portfolio?.token && state.portfolio?.name);
}

function updateFavoritesPanel() {
  const session = $("fav-session");
  const loginBtn = $("btn-portfolio-login");
  const copy = $("fav-panel-copy");
  const label = $("fav-name-label");
  if (!session || !loginBtn || !copy) return;
  if (isPortfolioLoggedIn()) {
    session.hidden = false;
    loginBtn.hidden = true;
    if (label) label.textContent = state.portfolio.name;
    copy.textContent = "이 브라우저에 로그인된 포트폴리오입니다. 즐겨찾기는 이 기기에도 백업됩니다.";
  } else {
    session.hidden = true;
    loginBtn.hidden = false;
    copy.textContent = "별(☆)을 누르면 로그인합니다. 이름(영문) + 숫자 4자리. 같은 브라우저면 재배포 후에도 백업으로 복구됩니다.";
  }
}

function showPortfolioError(msg) {
  const el = $("pf-error");
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = msg;
}

function openPortfolioModal(opts = {}) {
  pendingFavCode = opts.pendingCode ? padCode(opts.pendingCode) : null;
  const modal = $("portfolio-modal");
  showPortfolioError("");
  const nameInput = $("pf-name");
  const pinInput = $("pf-pin");
  if (nameInput && !nameInput.value) {
    try {
      const remembered = localStorage.getItem("kumo_portfolio_name");
      if (remembered) nameInput.value = remembered;
    } catch (_) {}
  }
  if (pinInput) pinInput.value = "";
  modal.showModal();
  setTimeout(() => (nameInput?.value ? pinInput : nameInput)?.focus(), 30);
}

function closePortfolioModal() {
  const modal = $("portfolio-modal");
  if (modal?.open) modal.close();
  pendingFavCode = null;
}

async function authPortfolio(mode, opts = {}) {
  const name = ($("pf-name")?.value || "").trim();
  const pin = ($("pf-pin")?.value || "").trim();
  const force = !!opts.force;
  showPortfolioError("");
  if (!name || name.length < 2) {
    showPortfolioError("이름(영문)을 2자 이상 입력해 주세요.");
    return;
  }
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(name)) {
    showPortfolioError("이름은 영문/숫자/_/- 만 가능합니다.");
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    showPortfolioError("비밀번호는 숫자 4자리여야 합니다.");
    return;
  }
  const path = mode === "create" ? "/api/portfolio/create" : "/api/portfolio/login";
  try {
    const res = await api(path, {
      method: "POST",
      body: JSON.stringify({ name, pin, force }),
    });
    savePortfolioSession({ name: res.name, token: res.token });
    try {
      localStorage.setItem("kumo_portfolio_name", res.name);
    } catch (_) {}
    const serverItems = Array.isArray(res.items) ? res.items.map(normalizeFavItem).filter(Boolean) : [];
    const backupItems = loadBackupItems(res.name);
    const items = mergeFavoriteItems(backupItems, serverItems);
    saveFavoriteItems(items);
    if (items.length && JSON.stringify(items) !== JSON.stringify(serverItems)) {
      scheduleFavoritesSync(items);
    }
    const pending = pendingFavCode;
    closePortfolioModal();
    if (pending) {
      await toggleFav(pending, { skipAuth: true });
    } else if (state.mode === "favorites") {
      runScreen();
    } else {
      renderList(state.rows, { refreshQuotes: false });
    }
    let msg = `포트폴리오 '${res.name}' 로그인됨`;
    if (res.recovered) {
      msg += " · 서버에서 다시 생성";
    }
    if (backupItems.length && items.length > serverItems.length) {
      msg += ` · 브라우저 백업에서 ${items.length - serverItems.length}종목 복구`;
    } else if (res.durable === false || (res.where && !String(res.where).includes("github") && !String(res.where).includes("local"))) {
      msg += " · 서버 영구저장 미설정(브라우저 백업만)";
    }
    setStatus(msg);
  } catch (err) {
    const msg = err.message || "로그인에 실패했습니다.";
    if (mode === "create" && !force && msg.includes("이미 있는 이름")) {
      const ok = window.confirm(
        `'${name}' 이(가) 서버에 이미 있습니다.\n비밀번호를 모르면 초기화하고 지금 PIN으로 다시 만들까요?\n(같은 브라우저면 즐겨찾기는 백업으로 복구됩니다)`
      );
      if (ok) {
        return authPortfolio("create", { force: true });
      }
    }
    showPortfolioError(msg);
  }
}

async function logoutPortfolio() {
  try {
    await api("/api/portfolio/logout", { method: "POST", body: "{}" });
  } catch (_) {}
  clearPortfolioSession();
  if (state.mode === "favorites") {
    renderList([]);
    setStatus("포트폴리오에서 로그아웃했습니다.");
  } else {
    renderList(state.rows, { refreshQuotes: false });
  }
}

function loadFavoriteItems() {
  if (!isPortfolioLoggedIn()) return [];
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return data.map((c) => normalizeFavItem({ code: c })).filter(Boolean);
    if (data?.items) return data.items.map(normalizeFavItem).filter(Boolean);
    if (data?.codes) return data.codes.map((c) => normalizeFavItem({ code: c })).filter(Boolean);
  } catch (_) {}
  return [];
}

function loadFavorites() {
  return loadFavoriteItems().map((i) => i.code);
}

function saveFavoriteItems(items) {
  const out = [];
  const seen = new Set();
  for (const raw of items || []) {
    const it = normalizeFavItem(raw);
    if (!it || seen.has(it.code)) continue;
    seen.add(it.code);
    out.push(it);
  }
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify({ items: out }));
  } catch (_) {}
  if (state.portfolio?.name) saveBackupItems(state.portfolio.name, out);
  return out;
}

function mergeFavoriteItems(local, server) {
  const by = new Map();
  for (const raw of [...server, ...local]) {
    const it = normalizeFavItem(raw);
    if (!it) continue;
    const prev = by.get(it.code);
    if (!prev) {
      by.set(it.code, it);
      continue;
    }
    by.set(it.code, {
      code: it.code,
      added_at:
        it.added_at && (!prev.added_at || it.added_at < prev.added_at) ? it.added_at : prev.added_at,
      price_at_add: it.price_at_add ?? prev.price_at_add,
    });
  }
  return [...by.values()];
}

function saveFavoritesLocal(codes) {
  const items = (codes || []).map((c) => normalizeFavItem({ code: c })).filter(Boolean);
  return saveFavoriteItems(items);
}

function isFav(code) {
  return loadFavorites().includes(padCode(code));
}

function priceForFavoriteToggle(code) {
  const c = padCode(code);
  const row = state.rows.find((r) => padCode(r.stock_code) === c);
  if (row?.current_price_num != null) return Number(row.current_price_num);
  const modal = $("detail-modal");
  if (modal?.open && padCode(modal.dataset.detailCode) === c) {
    const p = Number(modal.dataset.detailPrice);
    if (Number.isFinite(p) && p > 0) return p;
  }
  return null;
}

async function syncFavoritesToServer(items) {
  if (!isPortfolioLoggedIn()) return items || [];
  const uniq = saveFavoriteItems(items);
  try {
    const res = await api("/api/favorites", {
      method: "POST",
      body: JSON.stringify({ items: uniq }),
    });
    if (Array.isArray(res.items)) saveFavoriteItems(res.items);
    return res.items || uniq;
  } catch (_) {
    return uniq;
  }
}

function scheduleFavoritesSync(items) {
  if (!isPortfolioLoggedIn()) return;
  clearTimeout(favSyncTimer);
  favSyncTimer = setTimeout(() => {
    syncFavoritesToServer(items);
  }, 200);
}

async function toggleFav(code, opts = {}) {
  const c = padCode(code);
  if (!opts.skipAuth && !isPortfolioLoggedIn()) {
    openPortfolioModal({ pendingCode: c });
    return;
  }
  let items = loadFavoriteItems();
  const idx = items.findIndex((i) => i.code === c);
  if (idx >= 0) {
    items = items.filter((i) => i.code !== c);
  } else {
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const price = opts.price ?? priceForFavoriteToggle(c);
    items.push({
      code: c,
      added_at: today,
      price_at_add: price != null && Number.isFinite(Number(price)) ? Number(price) : null,
    });
  }
  saveFavoriteItems(items);
  scheduleFavoritesSync(items);
  const detailModal = $("detail-modal");
  if (detailModal?.open && padCode(detailModal.dataset.detailCode) === c) {
    _detailEntryDate = items.find((item) => item.code === c)?.added_at || null;
    redrawChartOverlays();
  }
  if (state.mode === "favorites") {
    runScreen();
  } else {
    renderList(state.rows, { refreshQuotes: false });
  }
  const modal = $("detail-modal");
  const star = modal?.querySelector?.("[data-detail-fav]");
  if (star && padCode(star.dataset.detailFav) === c) {
    const on = items.some((i) => i.code === c);
    star.textContent = on ? "★" : "☆";
    star.classList.toggle("on", on);
  }
}

async function loadFavoritesFromServer() {
  state.portfolio = loadPortfolioSession();
  updateFavoritesPanel();
  if (!isPortfolioLoggedIn()) {
    saveFavoriteItems([]);
    return [];
  }
  try {
    const res = await api("/api/favorites");
    const server = Array.isArray(res.items)
      ? res.items.map(normalizeFavItem).filter(Boolean)
      : [];
    saveFavoriteItems(server);
    return server;
  } catch (_) {
    clearPortfolioSession();
    return [];
  }
}

function setStatus(msg) {
  $("status").textContent = msg;
}

function isMobileLayout() {
  return window.matchMedia("(max-width: 980px)").matches;
}

function closeSidebar(fromPopstate = false) {
  if (!isMobileLayout()) return;
  $("sidebar").classList.remove("open");
  $("sidebar-overlay").hidden = true;
  if (!fromPopstate && sidebarHistoryPushed) {
    sidebarHistoryPushed = false;
    history.back();
  } else {
    sidebarHistoryPushed = false;
  }
}

function openSidebar() {
  if (!isMobileLayout()) {
    $("sidebar").classList.remove("open");
    $("sidebar-overlay").hidden = true;
    document.querySelector(".app").classList.remove("sidebar-collapsed");
    return;
  }
  $("sidebar").classList.add("open");
  $("sidebar-overlay").hidden = false;
  if (!sidebarHistoryPushed) {
    history.pushState({ kumoSidebar: 1 }, "");
    sidebarHistoryPushed = true;
  }
}

function toggleSidebar() {
  if (!isMobileLayout()) return;
  if ($("sidebar").classList.contains("open")) closeSidebar();
  else openSidebar();
}

function restoreSidebar() {
  document.querySelector(".app").classList.remove("sidebar-collapsed");
  $("sidebar").classList.remove("open");
  $("sidebar-overlay").hidden = true;
}

async function api(path, opts) {
  const headers = { "Content-Type": "application/json", ...(opts?.headers || {}) };
  if (state.portfolio?.token) {
    headers.Authorization = `Bearer ${state.portfolio.token}`;
  }
  const res = await fetch(path, {
    headers,
    ...opts,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      detail = j.detail || detail;
    } catch (_) {}
    if (res.status === 401 && state.portfolio) {
      clearPortfolioSession();
    }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return res.json();
}

function unitFor(spec) {
  if (spec.key === "cash_flow_match") return "%";
  return spec.unit_hint || "";
}

function defaultBounds(spec) {
  let lo = null;
  let hi = null;
  if (spec.direction === "min" && spec.excellent_min != null) {
    lo = spec.key === "cash_flow_match" ? spec.excellent_min * 100 : spec.excellent_min;
  } else if ((spec.direction === "max" || spec.direction === "max_change") && spec.excellent_max != null) {
    hi = spec.excellent_max;
  } else if (spec.direction === "range") {
    lo = spec.excellent_min;
    hi = spec.excellent_max;
  }
  return { lo, hi };
}

function suffixFor(spec) {
  const u = unitFor(spec);
  if (spec.direction === "min") return u ? `${u} 이상` : "이상";
  if (spec.direction === "max" || spec.direction === "max_change") return u ? `${u} 이하` : "이하";
  if (spec.direction === "range") return u || "";
  return u;
}

const ABS_HELP = {
  market_cap: "회사 시총(억원). 이상·이하로 구간을 정할 수 있어요.",
  revenue: "한 해 매출 규모. 이 금액 이상만 볼게요.",
  operating_profit: "본업으로 번 이익 규모예요. 이 금액 이상만 볼게요.",
  net_income: "세금 등까지 반영한 최종 이익 규모예요. 이상·이하로 구간을 정할 수 있어요.",
};

function infoBtnHtml(text) {
  const t = (text || "").trim();
  if (!t) return "";
  return `<button type="button" class="info-btn" aria-label="설명" aria-expanded="false" data-info="${escapeHtml(t)}"></button>`;
}

function infoTipTarget(el) {
  return el?.closest?.(".info-btn, [data-info].has-tip") || null;
}

let _infoPop = null;
let _infoBtn = null;
let _infoHideTimer = null;

function tipHostFor(btn) {
  return btn.closest("dialog") || document.body;
}

function hideInfoPop() {
  clearTimeout(_infoHideTimer);
  _infoHideTimer = null;
  if (_infoPop) {
    try {
      if (typeof _infoPop.hidePopover === "function") _infoPop.hidePopover();
    } catch (_) {}
    _infoPop.remove();
    _infoPop = null;
  }
  if (_infoBtn) {
    _infoBtn.classList.remove("open");
    _infoBtn.setAttribute("aria-expanded", "false");
    _infoBtn = null;
  }
}

function placeInfoPop(btn, pop) {
  const r = btn.getBoundingClientRect();
  const pad = 10;
  pop.style.visibility = "hidden";
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  let top = r.bottom + 8;
  let left = r.left;
  if (top + ph > window.innerHeight - pad) top = Math.max(pad, r.top - ph - 8);
  if (left + pw > window.innerWidth - pad) left = window.innerWidth - pw - pad;
  if (left < pad) left = pad;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.visibility = "visible";
}

function showInfoPop(btn) {
  const text = (btn.dataset.info || "").trim();
  if (!text) return;
  clearTimeout(_infoHideTimer);
  if (_infoBtn === btn && _infoPop) {
    placeInfoPop(btn, _infoPop);
    return;
  }
  hideInfoPop();
  const pop = document.createElement("div");
  pop.className = "info-pop-float";
  pop.setAttribute("role", "tooltip");
  pop.textContent = text;
  // dialog(showModal)는 top layer라 body에 붙이면 툴팁이 모달 뒤에 가려짐
  tipHostFor(btn).appendChild(pop);
  if (typeof pop.showPopover === "function") {
    try {
      pop.setAttribute("popover", "manual");
      pop.showPopover();
    } catch (_) {}
  }
  _infoPop = pop;
  _infoBtn = btn;
  btn.classList.add("open");
  btn.setAttribute("aria-expanded", "true");
  placeInfoPop(btn, pop);
}

function scheduleHideInfoPop() {
  clearTimeout(_infoHideTimer);
  _infoHideTimer = setTimeout(() => hideInfoPop(), 160);
}

function wireInfoTips() {
  document.addEventListener(
    "click",
    (e) => {
      const btn = infoTipTarget(e.target);
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        if (_infoBtn === btn) hideInfoPop();
        else showInfoPop(btn);
        return;
      }
      if (_infoPop && !e.target.closest(".info-pop-float")) hideInfoPop();
    },
    true
  );
  document.addEventListener("pointerover", (e) => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const btn = infoTipTarget(e.target);
    if (btn) showInfoPop(btn);
  });
  document.addEventListener("pointerout", (e) => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const btn = infoTipTarget(e.target);
    if (!btn) return;
    const to = e.relatedTarget;
    if (to && (btn.contains(to) || _infoPop?.contains(to))) return;
    scheduleHideInfoPop();
  });
  document.addEventListener(
    "pointerover",
    (e) => {
      if (!_infoPop || !e.target.closest(".info-pop-float")) return;
      clearTimeout(_infoHideTimer);
    },
    true
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      if (!_infoPop || !e.target.closest(".info-pop-float")) return;
      const to = e.relatedTarget;
      if (to && (_infoBtn?.contains(to) || _infoPop.contains(to))) return;
      scheduleHideInfoPop();
    },
    true
  );
  window.addEventListener("scroll", () => hideInfoPop(), true);
  window.addEventListener("resize", () => hideInfoPop());
}

const _chartBarCache = new Map();
let _chartPreviewPop = null;
let _chartPreviewChart = null;
let _chartPreviewCode = null;
let _chartPreviewShowTimer = null;
let _chartPreviewHideTimer = null;
let _chartPreviewReq = 0;

function canHoverChartPreview() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function hideChartPreview() {
  clearTimeout(_chartPreviewShowTimer);
  clearTimeout(_chartPreviewHideTimer);
  _chartPreviewShowTimer = null;
  _chartPreviewHideTimer = null;
  _chartPreviewCode = null;
  _chartPreviewReq += 1;
  if (_chartPreviewChart) {
    try {
      _chartPreviewChart.remove();
    } catch (_) {}
    _chartPreviewChart = null;
  }
  if (_chartPreviewPop) {
    _chartPreviewPop.remove();
    _chartPreviewPop = null;
  }
}

function placeChartPreview(anchor, pop) {
  const r = anchor.getBoundingClientRect();
  const pad = 12;
  const pw = pop.offsetWidth || 340;
  const ph = pop.offsetHeight || 220;
  let left = r.right + 12;
  let top = r.top;
  if (left + pw > window.innerWidth - pad) left = r.left - pw - 12;
  if (left < pad) left = pad;
  if (top + ph > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - ph - pad);
  if (top < pad) top = pad;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

async function loadChartBars(code) {
  const key = padCode(code);
  if (_chartBarCache.has(key)) return _chartBarCache.get(key);
  const data = await api(`/api/chart/${encodeURIComponent(key)}`);
  const bars = data.bars || [];
  _chartBarCache.set(key, bars);
  if (_chartBarCache.size > 80) {
    const first = _chartBarCache.keys().next().value;
    _chartBarCache.delete(first);
  }
  return bars;
}

async function mountPreviewChart(host, code) {
  const req = ++_chartPreviewReq;
  host.innerHTML = `<p class="chart-preview-msg">불러오는 중…</p>`;
  try {
    const [LW, bars] = await Promise.all([loadLightweightCharts(), loadChartBars(code)]);
    if (req !== _chartPreviewReq || !_chartPreviewPop) return;
    if (!bars.length) {
      host.innerHTML = `<p class="chart-preview-msg">차트 없음</p>`;
      return;
    }
    host.innerHTML = "";
    if (_chartPreviewChart) {
      try {
        _chartPreviewChart.remove();
      } catch (_) {}
      _chartPreviewChart = null;
    }
    const chart = LW.createChart(host, {
      width: host.clientWidth || 320,
      height: host.clientHeight || 168,
      layout: {
        background: { color: "#151920" },
        textColor: "#9aa3b5",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "rgba(58, 65, 77, 0.28)" },
        horzLines: { color: "rgba(58, 65, 77, 0.28)" },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: { borderVisible: false },
      crosshair: { mode: LW.CrosshairMode.Hidden },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addCandlestickSeries({
      upColor: "#f07178",
      downColor: "#7eb6ff",
      borderUpColor: "#f07178",
      borderDownColor: "#7eb6ff",
      wickUpColor: "#f07178",
      wickDownColor: "#7eb6ff",
    });
    const monthly = aggregateBars(bars, "M");
    series.setData(monthly);
    chart.timeScale().fitContent();
    _chartPreviewChart = chart;
  } catch (err) {
    if (req !== _chartPreviewReq || !_chartPreviewPop) return;
    host.innerHTML = `<p class="chart-preview-msg">${escapeHtml(err.message || "불러오기 실패")}</p>`;
  }
}

function showChartPreview(anchor) {
  if (!canHoverChartPreview()) return;
  const code = padCode(anchor.dataset.detail || anchor.dataset.code);
  if (!code || code === "000000") return;
  if ($("detail-modal")?.open) return;
  clearTimeout(_chartPreviewHideTimer);
  if (_chartPreviewCode === code && _chartPreviewPop) {
    placeChartPreview(anchor, _chartPreviewPop);
    return;
  }
  clearTimeout(_chartPreviewShowTimer);
  _chartPreviewShowTimer = setTimeout(() => {
    if (!anchor.isConnected) return;
    if ($("detail-modal")?.open) return;
    hideChartPreview();
    const name = anchor.dataset.name || code;
    const pop = document.createElement("div");
    pop.className = "chart-preview-pop";
    pop.setAttribute("role", "tooltip");
    pop.innerHTML = `
      <div class="chart-preview-head">
        <strong>${escapeHtml(name)}</strong>
        <span>${escapeHtml(code)} · 월봉</span>
      </div>
      <div class="chart-preview-chart"></div>
    `;
    document.body.appendChild(pop);
    _chartPreviewPop = pop;
    _chartPreviewCode = code;
    placeChartPreview(anchor, pop);
    mountPreviewChart(pop.querySelector(".chart-preview-chart"), code).then(() => {
      if (_chartPreviewPop === pop) placeChartPreview(anchor, pop);
    });
  }, 220);
}

function scheduleHideChartPreview() {
  clearTimeout(_chartPreviewShowTimer);
  _chartPreviewShowTimer = null;
  clearTimeout(_chartPreviewHideTimer);
  _chartPreviewHideTimer = setTimeout(() => hideChartPreview(), 120);
}

function wireChartPreview() {
  document.addEventListener("pointerover", (e) => {
    if (!canHoverChartPreview()) return;
    if (e.target.closest("[data-fav], [data-chart], .info-btn, .info-pop-float, .chart-preview-pop")) return;
    const row = e.target.closest(".row[data-detail], .mcard[data-detail]");
    if (!row) return;
    showChartPreview(row);
  });
  document.addEventListener("pointerout", (e) => {
    if (!canHoverChartPreview()) return;
    const row = e.target.closest(".row[data-detail], .mcard[data-detail]");
    if (!row) return;
    const to = e.relatedTarget;
    if (to && (row.contains(to) || to.closest?.(".chart-preview-pop"))) return;
    scheduleHideChartPreview();
  });
  document.addEventListener(
    "pointerover",
    (e) => {
      if (!_chartPreviewPop || !e.target.closest(".chart-preview-pop")) return;
      clearTimeout(_chartPreviewHideTimer);
    },
    true
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      if (!_chartPreviewPop || !e.target.closest(".chart-preview-pop")) return;
      const to = e.relatedTarget;
      if (to && (to.closest?.(".chart-preview-pop") || to.closest?.(".row[data-detail], .mcard[data-detail]"))) return;
      scheduleHideChartPreview();
    },
    true
  );
  window.addEventListener("scroll", () => hideChartPreview(), true);
  window.addEventListener("resize", () => hideChartPreview());
}

function buildFiltersUI(meta) {
  const absRoot = $("abs-filters");
  const listRoot = $("filter-list");
  absRoot.innerHTML = `<div class="cat-title">규모 (이상·이하)</div>`;
  for (const a of meta.abs_specs) {
    const row = document.createElement("div");
    row.className = "filter-row";
    row.dataset.absKey = a.key;
    const unitFixed = a.key === "market_cap";
    const unitHtml = unitFixed
      ? `<span class="unit">억원</span>`
      : `<select data-abs-unit="${escapeHtml(a.key)}">
          <option value="억원">억원</option>
          <option value="조원">조원</option>
        </select>`;
    const minOnly = a.key === "revenue" || a.key === "operating_profit";
    const inputsHtml = minOnly
      ? `<div class="filter-inputs abs">
        <input type="number" data-abs-lo="${escapeHtml(a.key)}" step="any" placeholder="이상" title="이상" />
        ${unitHtml}
        <span class="unit">이상</span>
      </div>`
      : `<div class="filter-inputs abs range">
        <input type="number" data-abs-lo="${escapeHtml(a.key)}" step="any" placeholder="이상" title="이상 (비우면 제한 없음)" />
        <span class="tilde">～</span>
        <input type="number" data-abs-hi="${escapeHtml(a.key)}" step="any" placeholder="이하" title="이하 (비우면 제한 없음)" />
        ${unitHtml}
      </div>`;
    const help = ABS_HELP[a.key] || a.label;
    row.innerHTML = `
      <div class="filter-lab">
        <label>
          <input type="checkbox" data-abs="${escapeHtml(a.key)}" /> ${escapeHtml(a.label)}
        </label>
        ${infoBtnHtml(help)}
      </div>
      ${inputsHtml}
    `;
    absRoot.appendChild(row);
  }

  listRoot.innerHTML = "";
  for (const cat of meta.categories) {
    const title = document.createElement("div");
    title.className = "cat-title";
    title.textContent = cat;
    listRoot.appendChild(title);

    const specs = meta.filter_specs.filter((s) => s.category === cat);
    for (const spec of specs) {
      const { lo, hi } = defaultBounds(spec);
      const row = document.createElement("div");
      const isRange = spec.direction === "range";
      row.className = "filter-row";
      row.dataset.key = spec.key;

      let inputsHtml = "";
      if (isRange) {
        inputsHtml = `
          <div class="filter-inputs range">
            <input type="number" data-f-min="${escapeHtml(spec.key)}" step="any" value="${lo ?? ""}" />
            <span class="tilde">～</span>
            <input type="number" data-f-max="${escapeHtml(spec.key)}" step="any" value="${hi ?? ""}" />
            <span class="unit">${escapeHtml(suffixFor(spec))}</span>
          </div>`;
      } else if (spec.direction === "min") {
        inputsHtml = `
          <div class="filter-inputs">
            <input type="number" data-f-min="${escapeHtml(spec.key)}" step="any" value="${lo ?? ""}" />
            <span class="unit">${escapeHtml(suffixFor(spec))}</span>
          </div>`;
      } else {
        inputsHtml = `
          <div class="filter-inputs">
            <input type="number" data-f-max="${escapeHtml(spec.key)}" step="any" value="${hi ?? ""}" />
            <span class="unit">${escapeHtml(suffixFor(spec))}</span>
          </div>`;
      }

      row.innerHTML = `
        <div class="filter-lab">
          <label>
            <input type="checkbox" data-f-on="${escapeHtml(spec.key)}" />
            ${escapeHtml(spec.label)}
          </label>
          ${infoBtnHtml(spec.help_text)}
        </div>
        ${inputsHtml}
      `;
      listRoot.appendChild(row);
    }
  }

  listRoot.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "checkbox" && t.dataset.fOn) {
      const row = listRoot.querySelector(`[data-key="${CSS.escape(t.dataset.fOn)}"]`);
      if (row) row.classList.toggle("on", t.checked);
    }
    scheduleAutosaveFilters();
  });
  listRoot.addEventListener("input", () => scheduleAutosaveFilters());

  absRoot.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "checkbox" && t.dataset.abs) {
      const row = absRoot.querySelector(`[data-abs-key="${CSS.escape(t.dataset.abs)}"]`);
      if (row) row.classList.toggle("on", t.checked);
    }
    scheduleAutosaveFilters();
  });
  absRoot.addEventListener("input", () => scheduleAutosaveFilters());
}

function collectFilters() {
  const filters = {};
  const abs = {};
  if (!state.meta) return { filters, abs };

  for (const spec of state.meta.filter_specs) {
    const on = document.querySelector(`[data-f-on="${CSS.escape(spec.key)}"]`);
    if (!on || !on.checked) continue;
    const minEl = document.querySelector(`[data-f-min="${CSS.escape(spec.key)}"]`);
    const maxEl = document.querySelector(`[data-f-max="${CSS.escape(spec.key)}"]`);
    const parse = (el) => {
      if (!el || el.value === "" || el.value == null) return null;
      const n = Number(el.value);
      return Number.isFinite(n) ? n : null;
    };
    filters[spec.key] = [parse(minEl), parse(maxEl)];
  }

  for (const a of state.meta.abs_specs) {
    const on = document.querySelector(`[data-abs="${CSS.escape(a.key)}"]`);
    if (!on || !on.checked) continue;
    const loEl = document.querySelector(`[data-abs-lo="${CSS.escape(a.key)}"]`);
    const hiEl = document.querySelector(`[data-abs-hi="${CSS.escape(a.key)}"]`);
    const unitEl = document.querySelector(`[data-abs-unit="${CSS.escape(a.key)}"]`);
    const lo = loEl && loEl.value !== "" ? Number(loEl.value) : null;
    const hi = hiEl && hiEl.value !== "" ? Number(hiEl.value) : null;
    const loOk = lo != null && Number.isFinite(lo);
    const hiOk = hi != null && Number.isFinite(hi);
    if (!loOk && !hiOk) continue;
    abs[a.key] = {
      on: true,
      lo: loOk ? lo : null,
      hi: a.key === "revenue" || a.key === "operating_profit" ? null : hiOk ? hi : null,
      unit: a.key === "market_cap" ? "억원" : unitEl?.value || "억원",
    };
  }
  return { filters, abs };
}

function marketToSaved(market) {
  return { ALL: "전체", KOSPI: "코스피", KOSDAQ: "코스닥" }[market] || "전체";
}

function marketFromSaved(label) {
  return { 전체: "ALL", 코스피: "KOSPI", 코스닥: "KOSDAQ" }[label] || "ALL";
}

function applySavedFilters(saved) {
  if (!saved || !state.meta) return;
  suppressAutosave = true;
  try {
    if (saved.market) {
      state.market = marketFromSaved(saved.market);
      $("market-seg").querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.market === state.market);
      });
    }

    const enabled = new Set(saved.enabled || []);
    const ranges = saved.ranges || {};
    for (const spec of state.meta.filter_specs) {
      const chk = document.querySelector(`[data-f-on="${CSS.escape(spec.key)}"]`);
      const row = document.querySelector(`[data-key="${CSS.escape(spec.key)}"]`);
      if (!chk || !row) continue;
      const on = enabled.has(spec.key);
      chk.checked = on;
      row.classList.toggle("on", on);
      const bounds = ranges[spec.key] || [];
      const minEl = document.querySelector(`[data-f-min="${CSS.escape(spec.key)}"]`);
      const maxEl = document.querySelector(`[data-f-max="${CSS.escape(spec.key)}"]`);
      if (minEl && bounds[0] != null) minEl.value = bounds[0];
      if (maxEl && bounds[1] != null) maxEl.value = bounds[1];
    }

    for (const a of state.meta.abs_specs) {
      const conf = (saved.abs || {})[a.key] || {};
      const chk = document.querySelector(`[data-abs="${CSS.escape(a.key)}"]`);
      const row = document.querySelector(`[data-abs-key="${CSS.escape(a.key)}"]`);
      if (!chk || !row) continue;
      const on = !!conf.on;
      chk.checked = on;
      row.classList.toggle("on", on);
      const loEl = document.querySelector(`[data-abs-lo="${CSS.escape(a.key)}"]`);
      const hiEl = document.querySelector(`[data-abs-hi="${CSS.escape(a.key)}"]`);
      const unitEl = document.querySelector(`[data-abs-unit="${CSS.escape(a.key)}"]`);
      if (loEl && conf.lo != null && conf.lo !== "") loEl.value = conf.lo;
      if (hiEl && conf.hi != null && conf.hi !== "") hiEl.value = conf.hi;
      if (unitEl && conf.unit && a.key !== "market_cap") unitEl.value = conf.unit;
    }
  } finally {
    suppressAutosave = false;
  }
}

function persistFiltersLocal() {
  if (!state.meta) return;
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(collectSavedFilterState()));
  } catch (_) {}
}

function scheduleAutosaveFilters() {
  if (suppressAutosave) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(persistFiltersLocal, 250);
}

function collectSavedFilterState() {
  const { filters, abs } = collectFilters();
  const enabled = Object.keys(filters);
  const absOut = {};
  for (const a of state.meta?.abs_specs || []) {
    const on = document.querySelector(`[data-abs="${CSS.escape(a.key)}"]`);
    const loEl = document.querySelector(`[data-abs-lo="${CSS.escape(a.key)}"]`);
    const hiEl = document.querySelector(`[data-abs-hi="${CSS.escape(a.key)}"]`);
    const unitEl = document.querySelector(`[data-abs-unit="${CSS.escape(a.key)}"]`);
    const lo = loEl && loEl.value !== "" ? Number(loEl.value) : null;
    const hi = hiEl && hiEl.value !== "" ? Number(hiEl.value) : null;
    absOut[a.key] = {
      on: !!(on && on.checked),
      lo: lo != null && Number.isFinite(lo) ? lo : null,
      hi: hi != null && Number.isFinite(hi) ? hi : null,
      unit: a.key === "market_cap" ? "억원" : unitEl?.value || "억원",
    };
  }
  return {
    market: marketToSaved(state.market),
    search: state.selectedLabel || "",
    enabled,
    ranges: filters,
    abs: absOut,
  };
}

function resetFilters() {
  suppressAutosave = true;
  try {
    state.market = "ALL";
    $("market-seg").querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b.dataset.market === "ALL");
    });

    document.querySelectorAll("#filter-list [data-f-on]").forEach((chk) => {
      chk.checked = false;
      const row = chk.closest(".filter-row");
      if (row) row.classList.remove("on");
    });
    document.querySelectorAll("#abs-filters [data-abs]").forEach((chk) => {
      chk.checked = false;
      const row = chk.closest(".filter-row");
      if (row) row.classList.remove("on");
    });
    document.querySelectorAll("#abs-filters [data-abs-lo]").forEach((el) => {
      el.value = "";
    });
    document.querySelectorAll("#abs-filters [data-abs-hi]").forEach((el) => {
      el.value = "";
    });
    document.querySelectorAll("#abs-filters [data-abs-unit]").forEach((el) => {
      el.value = "억원";
    });
    if (!state.meta) return;
    for (const spec of state.meta.filter_specs) {
      const { lo, hi } = defaultBounds(spec);
      const minEl = document.querySelector(`[data-f-min="${CSS.escape(spec.key)}"]`);
      const maxEl = document.querySelector(`[data-f-max="${CSS.escape(spec.key)}"]`);
      if (minEl) minEl.value = lo != null ? lo : "";
      if (maxEl) maxEl.value = hi != null ? hi : "";
    }
  } finally {
    suppressAutosave = false;
    persistFiltersLocal();
  }
}

function confirmResetFilters() {
  const ok = window.confirm("필터를 모두 초기화할까요?\n체크·수치·시장 설정이 기본값으로 돌아갑니다.");
  if (!ok) return;
  resetFilters();
  state.resultsByMode.filter = null;
  state.rows = [];
  renderList([]);
  setStatus("필터가 초기화되었습니다.");
}

function sortValue(row, key) {
  if (!key || key === "chart") return null;
  if (key === "grade" || key === "attractiveness") {
    const n = Number(row.attractiveness);
    return Number.isFinite(n) ? n : null;
  }
  if (key === "corp_name" || key === "market" || key === "stock_code") {
    return String(row[key] ?? "");
  }
  if (key === "fav_added_at") return String(row.fav_added_at ?? "");
  if (key === "fav_price_at_add") {
    const n = row.fav_price_at_add_num;
    return n != null && Number.isFinite(Number(n)) ? Number(n) : null;
  }
  if (key === "fav_return_pct_display") {
    const n = row.fav_return_pct_num;
    return n != null && Number.isFinite(Number(n)) ? Number(n) : null;
  }
  const num = row[`${key}_num`];
  if (num != null && num !== "" && Number.isFinite(Number(num))) return Number(num);
  const raw = row[key];
  if (raw == null || raw === "-") return null;
  const s = String(raw).replace(/,/g, "").trim();
  if (s.endsWith("조")) {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n * 1e12 : null;
  }
  if (s.endsWith("억")) {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n * 1e8 : null;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : String(raw);
}

function applySort(rows) {
  const list = rows || [];
  const key = state.sortKey;
  if (!key || !list.length) return list;
  const dir = state.sortDir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "string" || typeof vb === "string") {
      return String(va).localeCompare(String(vb), "ko") * dir;
    }
    return (va - vb) * dir;
  });
}

function setSort(key) {
  if (!key || key === "chart") return;
  if (state.sortKey === key) {
    state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
  } else {
    state.sortKey = key;
    state.sortDir =
      key === "corp_name" || key === "stock_code" || key === "market" ? "asc" : "desc";
  }
  if (state.meta) renderListHead(state.meta);
  const sorted = applySort(state.rows);
  renderList(sorted, { refreshQuotes: false });
  const cached = state.resultsByMode[state.mode];
  if (cached) {
    state.resultsByMode[state.mode] = { ...cached, rows: sorted };
  }
}

function gradeBadge(grade, label) {
  const cls = GRADE_CLASS[grade] || "neutral";
  return `<span class="badge ${cls}">${escapeHtml(label || grade || "-")}</span>`;
}

function listMetaForMode(meta) {
  if (!meta) return { columns: [], labels: {} };
  if (state.mode === "favorites") {
    return {
      columns: meta.favorites_list_columns || meta.list_columns || [],
      labels: meta.favorites_list_labels || meta.list_labels || {},
    };
  }
  return { columns: meta.list_columns || [], labels: meta.list_labels || {} };
}

function favReturnClass(row) {
  const n = row.fav_return_pct_num;
  if (n == null || n === "") return "fav-ret";
  return Number(n) >= 0 ? "fav-ret up" : "fav-ret down";
}

function enrichFavReturn(row) {
  const add = row.fav_price_at_add_num;
  const cur = row.current_price_num;
  if (add == null || cur == null || !Number.isFinite(Number(add)) || Number(add) <= 0) return;
  const ret = ((Number(cur) - Number(add)) / Number(add)) * 100;
  row.fav_return_pct_num = Math.round(ret * 100) / 100;
  const sign = ret > 0 ? "+" : "";
  row.fav_return_pct_display = `${sign}${ret.toFixed(1)}%`;
}

function applyQuotes(quoteList) {
  if (!quoteList?.length) return false;
  const byCode = new Map(quoteList.map((q) => [padCode(q.stock_code), q]));
  let changed = false;
  for (const row of state.rows) {
    const q = byCode.get(padCode(row.stock_code));
    if (!q || q.current_price_num == null) continue;
    row.current_price = q.current_price;
    row.current_price_num = q.current_price_num;
    if (state.mode === "favorites") enrichFavReturn(row);
    changed = true;
  }
  if (!changed) return false;
  const cached = state.resultsByMode[state.mode];
  if (cached) state.resultsByMode[state.mode] = { ...cached, rows: state.rows.slice() };
  return true;
}

function patchQuoteDom() {
  for (const row of state.rows) {
    const code = padCode(row.stock_code);
    document.querySelectorAll(`[data-col="current_price"][data-code="${code}"]`).forEach((el) => {
      el.textContent = row.current_price ?? "-";
      el.classList.add("quote-fresh");
    });
    if (state.mode === "favorites") {
      document.querySelectorAll(`[data-col="fav_return_pct_display"][data-code="${code}"]`).forEach((el) => {
        el.textContent = row.fav_return_pct_display ?? "-";
        el.className = `c-center ${favReturnClass(row)} quote-cell quote-fresh`;
      });
      const card = document.querySelector(`.mcard[data-code="${code}"]`);
      const favMeta = card?.querySelector(".mcard-fav");
      if (favMeta) {
        favMeta.innerHTML = `${escapeHtml(row.fav_added_at || "-")} · 등록 ${escapeHtml(
          row.fav_price_at_add || "-"
        )} · <span class="${favReturnClass(row)}">${escapeHtml(row.fav_return_pct_display || "-")}</span>`;
      }
    }
  }
}

async function refreshVisibleQuotes(rows) {
  const list = rows || state.rows;
  const codes = list.map((r) => padCode(r.stock_code)).filter(Boolean);
  if (!codes.length) return;
  const reqId = ++quoteReqId;
  try {
    const data = await api("/api/quotes", {
      method: "POST",
      body: JSON.stringify({ codes }),
    });
    if (reqId !== quoteReqId) return;
    if (applyQuotes(data.quotes || [])) {
      patchQuoteDom();
      const base = $("status").textContent.replace(/ · 시세 갱신.*/, "");
      if (data.updated > 0) setStatus(`${base} · 시세 갱신 ${data.updated}종목`);
    }
  } catch (_) {}
}

async function refreshDetailQuote(code) {
  const c = padCode(code);
  try {
    const data = await api("/api/quotes", {
      method: "POST",
      body: JSON.stringify({ codes: [c] }),
    });
    const q = (data.quotes || []).find((x) => padCode(x.stock_code) === c);
    if (!q) return;
    const modal = $("detail-modal");
    if (modal?.open) modal.dataset.detailPrice = String(q.current_price_num);
    document.querySelectorAll("#detail-content .d-tile").forEach((tile) => {
      const lab = tile.querySelector(".lab");
      if (!lab || !String(lab.textContent || "").startsWith("현재가")) return;
      const val = tile.querySelector(".val");
      if (val) {
        val.textContent = q.current_price;
        val.classList.add("quote-fresh");
      }
    });
  } catch (_) {}
}

function colVal(row, key) {
  if (key === "corp_name") return row.corp_name;
  if (key === "stock_code") return row.stock_code;
  if (key === "market") return row.market;
  if (key === "attractiveness") return row.attractiveness ?? "-";
  if (key === "grade") return gradeBadge(row.grade, row.grade_label);
  return row[key] ?? "-";
}

function renderListHead(meta) {
  const { columns: cols, labels } = listMetaForMode(meta);
  const cells = [
    `<span></span>`,
    ...cols.map((c) => {
      const cls = c === "corp_name" ? "c-name" : "c-center";
      if (c === "chart" || c === "fav_range") {
        return `<span class="${cls}">${escapeHtml(labels[c] || c)}</span>`;
      }
      const active = state.sortKey === c;
      const arrow = active ? (state.sortDir === "asc" ? " ↑" : " ↓") : "";
      return `<button type="button" class="sort-head ${cls}${active ? " active" : ""}" data-sort="${escapeHtml(
        c
      )}">${escapeHtml(labels[c] || c)}${arrow}</button>`;
    }),
  ];
  const gridClass = state.mode === "favorites" ? " favorites-grid" : "";
  $("list-head").innerHTML = `<div class="head-row${gridClass}">${cells.join("")}</div>`;
}

// Favorite ranges use the existing chart data, never write to favorites storage.
const favRangeBars = new Map();
const favRangeQueue = [];
let favRangeActive = 0;

function pumpFavRangeQueue() {
  while (favRangeActive < 3 && favRangeQueue.length) {
    favRangeActive += 1;
    const { code, resolve, reject } = favRangeQueue.shift();
    api(`/api/chart/${encodeURIComponent(code)}`)
      .then((data) => resolve(Array.isArray(data?.bars) ? data.bars : []), reject)
      .finally(() => {
        favRangeActive -= 1;
        pumpFavRangeQueue();
      });
  }
}

function getFavRangeBars(code) {
  const old = favRangeBars.get(code);
  if (old && (old.until === null || old.until > Date.now())) return old.promise;
  const entry = { until: null, promise: null };
  entry.promise = new Promise((resolve, reject) => {
    favRangeQueue.push({ code, resolve, reject });
    pumpFavRangeQueue();
  }).then(
    (bars) => {
      entry.until = Date.now() + (bars.length ? 300_000 : 30_000);
      return bars;
    },
    (error) => {
      if (favRangeBars.get(code) === entry) favRangeBars.delete(code);
      throw error;
    }
  );
  favRangeBars.delete(code);
  favRangeBars.set(code, entry);
  for (const [key, value] of favRangeBars) {
    if (favRangeBars.size <= 80) break;
    if (value.until !== null) favRangeBars.delete(key);
  }
  return entry.promise;
}

function validFavRangeDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function summarizeFavRange(bars, added) {
  if (!validFavRangeDate(added)) return { status: "missing" };
  let first = null;
  let low = Infinity;
  let high = -Infinity;
  for (const { date, l, h } of bars) {
    if (!validFavRangeDate(date)) continue;
    if (typeof l !== "number" || typeof h !== "number" ||
        !Number.isFinite(l) || !Number.isFinite(h) || l <= 0 || h < l) continue;
    if (first === null || date < first) first = date;
    if (date <= added) continue;
    low = Math.min(low, l);
    high = Math.max(high, h);
  }
  if (!first) return { status: "unavailable" };
  if (!Number.isFinite(low)) return { status: "pending" };
  if (first > added) return { status: "incomplete" };
  return { status: "ok", low, high };
}

const favRangePrice = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
function formatFavRange(summary, base) {
  if (summary.status === "missing") return "등록일 기록 없음";
  if (summary.status === "pending") return "등록 이후 일봉 없음";
  if (summary.status === "incomplete") return "등록일까지 시세 기록 부족";
  if (summary.status !== "ok") return "시세를 불러오지 못함";
  const format = (price) => {
    const value = `${favRangePrice.format(price)}원`;
    if (base == null || !Number.isFinite(Number(base)) || Number(base) <= 0) return value;
    const change = Math.round((price / Number(base) - 1) * 1000) / 10;
    return `${value} (${change > 0 ? "+" : ""}${change.toFixed(1)}%)`;
  };
  return `최저 ${format(summary.low)}\n최고 ${format(summary.high)}`;
}

function favRangePlaceholder(r, mobile = false) {
  const cls = mobile ? "mcard-meta mcard-fav-range" : "c-center code fav-range";
  const tag = mobile ? "p" : "span";
  const status = validFavRangeDate(r.fav_added_at) ? "불러오는 중…" : "등록일 기록 없음";
  return `<${tag} class="${cls}" data-fav-range="${escapeHtml(padCode(r.stock_code))}"` +
    ` data-fav-range-mobile="${mobile ? "1" : "0"}"` +
    ` title="즐겨찾기 등록 다음 거래일부터 일봉의 장중 저가·고가로 집계">` +
    `${mobile ? "주가동향\n" : ""}${status}</${tag}>`;
}

function refreshFavRanges(rows, body, cards) {
  const byCode = new Map();
  for (const node of [...body.querySelectorAll("[data-fav-range]"), ...cards.querySelectorAll("[data-fav-range]")]) {
    const code = node.dataset.favRange;
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(node);
  }
  for (const row of rows) {
    const code = padCode(row.stock_code);
    const added = row.fav_added_at;
    const nodes = byCode.get(code);
    if (!nodes?.length || !/^\d{6}$/.test(code) || !validFavRangeDate(added)) continue;
    const update = (summary) => {
      const label = formatFavRange(summary, row.fav_price_at_add_num);
      for (const node of nodes) {
        if (!node.isConnected) continue;
        node.textContent = node.dataset.favRangeMobile === "1" ? `주가동향\n${label}` : label;
      }
    };
    getFavRangeBars(code)
      .then((bars) => update(summarizeFavRange(bars, added)))
      .catch(() => update({ status: "unavailable" }));
  }
}

function renderCell(r, c) {
  if (c === "corp_name") {
    return `<span class="c-name">${escapeHtml(r.corp_name)}</span>`;
  }
  if (c === "grade") {
    return `<span class="c-center">${gradeBadge(r.grade, r.grade_label)}</span>`;
  }
  if (c === "stock_code") {
    return `<span class="c-center code">${escapeHtml(r.stock_code)}</span>`;
  }
  if (c === "attractiveness") {
    return `<span class="c-center">${escapeHtml(String(r.attractiveness ?? "-"))}</span>`;
  }
  if (c === "chart") {
    return `<span class="c-center"><a class="chart-btn" href="${escapeHtml(
      r.chart_url
    )}" target="_blank" rel="noopener" title="퀀트터미널에서 차트 열기" data-chart>차트</a></span>`;
  }
  if (c === "current_price") {
    return `<span class="c-center quote-cell" data-col="current_price" data-code="${escapeHtml(
      r.stock_code
    )}">${escapeHtml(String(colVal(r, c)))}</span>`;
  }
  if (c === "fav_return_pct_display") {
    return `<span class="c-center ${favReturnClass(r)} quote-cell" data-col="fav_return_pct_display" data-code="${escapeHtml(
      r.stock_code
    )}">${escapeHtml(String(r.fav_return_pct_display ?? "-"))}</span>`;
  }
  if (c === "fav_range") return favRangePlaceholder(r);
  return `<span class="c-center">${escapeHtml(String(colVal(r, c)))}</span>`;
}

function renderList(rows, opts = {}) {
  const refreshQuotes = opts.refreshQuotes !== false;
  state.rows = applySort(rows || []);
  const meta = state.meta;
  const { columns: cols } = listMetaForMode(meta);
  const body = $("list-body");
  const cards = $("cards-body");

  if (!state.rows.length) {
    hideChartPreview();
    body.innerHTML = `<p class="empty">결과가 없습니다.</p>`;
    cards.innerHTML = `<p class="empty">결과가 없습니다.</p>`;
    return;
  }

  body.innerHTML = state.rows
    .map((r) => {
      const on = isFav(r.stock_code);
      const fav = on ? "★" : "☆";
      const cells = cols.map((c) => renderCell(r, c)).join("");
      const gridClass = state.mode === "favorites" ? " favorites-grid" : "";
      return `<div class="row${gridClass}" data-code="${escapeHtml(r.stock_code)}" data-detail="${escapeHtml(r.stock_code)}" data-name="${escapeHtml(r.corp_name)}" role="button" tabindex="0">
        <button type="button" class="btn star${on ? " on" : ""}" data-fav="${escapeHtml(r.stock_code)}" title="즐겨찾기">${fav}</button>
        ${cells}
      </div>`;
    })
    .join("");

  cards.innerHTML = state.rows
    .map((r) => {
      const on = isFav(r.stock_code);
      const fav = on ? "★" : "☆";
      const favLine =
        state.mode === "favorites"
          ? `<p class="mcard-meta mcard-fav">${escapeHtml(r.fav_added_at || "-")} · 등록 ${escapeHtml(
              r.fav_price_at_add || "-"
            )} · <span class="${favReturnClass(r)}">${escapeHtml(r.fav_return_pct_display || "-")}</span></p>`
          : "";
      return `<div class="mcard" data-code="${escapeHtml(r.stock_code)}" data-detail="${escapeHtml(r.stock_code)}" data-name="${escapeHtml(r.corp_name)}" role="button" tabindex="0">
        <div class="mcard-main">
          <div class="mcard-head">
            <div class="mcard-name-row">
              <p class="mcard-name">${escapeHtml(r.corp_name)}</p>
              <button type="button" class="btn star${on ? " on" : ""}" data-fav="${escapeHtml(r.stock_code)}" aria-label="즐겨찾기">${fav}</button>
            </div>
            <p class="mcard-meta">${escapeHtml(r.stock_code)} · ${escapeHtml(r.market)}</p>
            ${favLine}
            ${state.mode === "favorites" ? favRangePlaceholder(r, true) : ""}
          </div>
          <div class="mcard-side">
            <div class="mcard-score">${escapeHtml(String(r.attractiveness ?? "-"))}<span>점</span></div>
            ${gradeBadge(r.grade, r.grade_label)}
          </div>
        </div>
      </div>`;
    })
    .join("");
  if (state.mode === "favorites") refreshFavRanges(state.rows, body, cards);
  if (refreshQuotes && state.rows.length) refreshVisibleQuotes(state.rows);
}

function badgeClass(badge) {
  if (["매우우수", "우수", "보통", "양호"].includes(badge)) return "tile-good";
  if (["주의", "위험", "약세"].includes(badge)) return "tile-bad";
  return "tile-muted";
}

function badgeLabel(badge) {
  if (badge === "보통") return "양호";
  if (badge === "해당없음") return "—";
  return badge || "—";
}

let _detailChartApi = null;
let _detailCandleSeries = null;
let _detailIchi = null;
let _detailBars = null;
let _detailEntryDate = null;
let _detailTf = "M";
let _detailChartRo = null;
let _detailCloudUnsub = null;
let _detailClickUnsub = null;
let _lwChartsPromise = null;
let _trendMode = false;
let _trendDraft = null;
let _trendLines = [];

function clearDetailChart() {
  const host = document.getElementById("detail-chart");
  if (_detailCloudUnsub) {
    try {
      _detailCloudUnsub();
    } catch (_) {}
    _detailCloudUnsub = null;
  }
  if (_detailClickUnsub) {
    try {
      _detailClickUnsub();
    } catch (_) {}
    _detailClickUnsub = null;
  }
  if (_detailChartApi) {
    try {
      _detailChartApi.remove();
    } catch (_) {}
    _detailChartApi = null;
  }
  _detailCandleSeries = null;
  _detailIchi = null;
  _detailBars = null;
  _detailEntryDate = null;
  _detailTf = "M";
  _trendMode = false;
  _trendDraft = null;
  _trendLines = [];
  if (_detailChartRo) {
    try {
      _detailChartRo.disconnect();
    } catch (_) {}
    _detailChartRo = null;
  }
  if (host) host.innerHTML = "";
}

function loadLightweightCharts() {
  if (window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
  if (_lwChartsPromise) return _lwChartsPromise;
  _lwChartsPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://unpkg.com/lightweight-charts@4.2.1/dist/lightweight-charts.standalone.production.js";
    s.async = true;
    s.onload = () => resolve(window.LightweightCharts);
    s.onerror = () => reject(new Error("차트 라이브러리를 불러오지 못했습니다."));
    document.head.appendChild(s);
  });
  return _lwChartsPromise;
}

function aggregateBars(bars, tf) {
  if (!bars?.length) return [];
  if (tf === "D") {
    return bars.map((b) => ({
      time: b.date,
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
    }));
  }
  const map = new Map();
  for (const b of bars) {
    const [y, m, d] = b.date.split("-").map(Number);
    let time;
    let key;
    if (tf === "M") {
      key = `${y}-${String(m).padStart(2, "0")}`;
      time = `${key}-01`;
    } else {
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dn = dt.getUTCDay();
      const diff = dn === 0 ? -6 : 1 - dn;
      dt.setUTCDate(dt.getUTCDate() + diff);
      time = dt.toISOString().slice(0, 10);
      key = time;
    }
    const g = map.get(key);
    if (!g) {
      map.set(key, { time, open: b.o, high: b.h, low: b.l, close: b.c });
    } else {
      g.high = Math.max(g.high, b.h);
      g.low = Math.min(g.low, b.l);
      g.close = b.c;
    }
  }
  return [...map.values()];
}

function addChartPeriods(timeStr, tf, count) {
  const [y0, m0, d0] = timeStr.split("-").map(Number);
  if (tf === "M") {
    let y = y0;
    let m = m0 + count;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    return `${y}-${String(m).padStart(2, "0")}-01`;
  }
  const dt = new Date(Date.UTC(y0, m0 - 1, d0));
  dt.setUTCDate(dt.getUTCDate() + (tf === "W" ? 7 : 1) * count);
  return dt.toISOString().slice(0, 10);
}

function midHighLow(candles, i, period) {
  if (i + 1 < period) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let j = i - period + 1; j <= i; j++) {
    hi = Math.max(hi, candles[j].high);
    lo = Math.min(lo, candles[j].low);
  }
  return (hi + lo) / 2;
}

function computeIchimoku(candles, tf) {
  const tenkanP = 9;
  const kijunP = 26;
  const senkouP = 52;
  const disp = 26;
  const n = candles.length;
  const empty = { tenkan: [], kijun: [], spanA: [], spanB: [], chikou: [], cloud: [] };
  if (n < tenkanP) return empty;

  const tenkanV = new Array(n).fill(null);
  const kijunV = new Array(n).fill(null);
  const senkouBV = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    tenkanV[i] = midHighLow(candles, i, tenkanP);
    kijunV[i] = midHighLow(candles, i, kijunP);
    senkouBV[i] = midHighLow(candles, i, senkouP);
  }

  const tenkan = [];
  const kijun = [];
  for (let i = 0; i < n; i++) {
    if (tenkanV[i] != null) tenkan.push({ time: candles[i].time, value: tenkanV[i] });
    if (kijunV[i] != null) kijun.push({ time: candles[i].time, value: kijunV[i] });
  }

  const spanA = [];
  const spanB = [];
  const cloud = [];
  const lastTime = candles[n - 1].time;
  for (let j = 0; j < n + disp; j++) {
    const src = j - disp;
    if (src < 0) continue;
    const t = tenkanV[src];
    const k = kijunV[src];
    const b = senkouBV[src];
    const time = j < n ? candles[j].time : addChartPeriods(lastTime, tf, j - (n - 1));
    let aVal = null;
    if (t != null && k != null) {
      aVal = (t + k) / 2;
      spanA.push({ time, value: aVal });
    }
    if (b != null) spanB.push({ time, value: b });
    if (aVal != null && b != null) cloud.push({ time, a: aVal, b });
  }

  const chikou = [];
  for (let i = 0; i < n; i++) {
    const ti = i - disp;
    if (ti >= 0) chikou.push({ time: candles[ti].time, value: candles[i].close });
  }

  return { tenkan, kijun, spanA, spanB, chikou, cloud };
}

function ensureOverlaySvg(host, className) {
  let svg = host.querySelector(`svg.${className}`);
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", className);
    host.appendChild(svg);
  }
  return svg;
}

function ensureIchimokuCloudSvg(host) {
  return ensureOverlaySvg(host, "ichi-cloud-svg");
}

function normalizeChartTime(t) {
  if (t == null) return null;
  if (typeof t === "string") return t;
  if (typeof t === "object" && t.year != null) {
    return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
  }
  if (typeof t === "number") {
    const d = new Date(t * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return null;
}

function updateTrendHint() {
  const hint = document.getElementById("trend-hint");
  if (!hint) return;
  if (!_trendMode) {
    hint.hidden = true;
    hint.textContent = "";
    return;
  }
  hint.hidden = false;
  hint.textContent = _trendDraft
    ? "끝점을 클릭하세요 · Esc 취소"
    : "시작점을 클릭하세요 · Esc 끄기";
}

function setTrendMode(on) {
  _trendMode = !!on;
  if (!_trendMode) _trendDraft = null;
  document.querySelector("[data-trend-draw]")?.classList.toggle("active", _trendMode);
  document.getElementById("detail-chart")?.classList.toggle("trend-draw-on", _trendMode);
  updateTrendHint();
  const host = document.getElementById("detail-chart");
  if (host) renderTrendLines(host);
}

function clearTrendLines() {
  _trendLines = [];
  _trendDraft = null;
  updateTrendHint();
  const host = document.getElementById("detail-chart");
  if (host) renderTrendLines(host);
}

function extendTrendToRight(a, b, width, height) {
  // A,B를 지나는 직선을 화면 오른쪽(및 필요 시 상·하단)까지 연장
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) {
    return { x1: a.x, y1: a.y, x2: Math.max(a.x, width), y2: a.y };
  }
  // 화면 오른쪽(+x) 방향으로 향하도록
  let ux = dx / len;
  let uy = dy / len;
  if (ux < 0) {
    ux = -ux;
    uy = -uy;
  } else if (Math.abs(ux) < 1e-9) {
    // 수직에 가까우면 위/아래 중 B쪽 방향 유지, 오른쪽 끝은 x 고정
    return {
      x1: a.x,
      y1: Math.min(a.y, b.y, 0),
      x2: a.x,
      y2: Math.max(a.y, b.y, height),
    };
  }

  const start = a.x <= b.x ? a : b;
  let tMax = Infinity;
  if (ux > 1e-9) tMax = Math.min(tMax, (width + 2 - start.x) / ux);
  if (uy > 1e-9) tMax = Math.min(tMax, (height + 2 - start.y) / uy);
  if (uy < -1e-9) tMax = Math.min(tMax, (0 - 2 - start.y) / uy);
  if (!Number.isFinite(tMax) || tMax < 1) {
    // 최소한 B를 지나도록, 그래도 짧게면 화면 너비만큼
    tMax = Math.max(tMax || 0, len, width);
  }

  return {
    x1: start.x,
    y1: start.y,
    x2: start.x + ux * tMax,
    y2: start.y + uy * tMax,
  };
}

function renderTrendLines(host) {
  const svg = ensureOverlaySvg(host, "trend-line-svg");
  svg.innerHTML = "";
  if (!_detailChartApi || !_detailCandleSeries) return;
  const ts = _detailChartApi.timeScale();
  const width = host.clientWidth || svg.clientWidth || 0;
  const height = host.clientHeight || svg.clientHeight || 0;
  const toXY = (time, price) => {
    const x = ts.timeToCoordinate(time);
    const y = _detailCandleSeries.priceToCoordinate(price);
    if (x == null || y == null) return null;
    return { x, y };
  };
  for (const line of _trendLines) {
    const a = toXY(line.t1, line.p1);
    const b = toXY(line.t2, line.p2);
    if (!a || !b) continue;
    const ext = extendTrendToRight(a, b, width, height);
    const el = document.createElementNS("http://www.w3.org/2000/svg", "line");
    el.setAttribute("x1", ext.x1);
    el.setAttribute("y1", ext.y1);
    el.setAttribute("x2", ext.x2);
    el.setAttribute("y2", ext.y2);
    el.setAttribute("class", "trend-line");
    svg.appendChild(el);
    for (const p of [a, b]) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", p.x);
      c.setAttribute("cy", p.y);
      c.setAttribute("r", "3.5");
      c.setAttribute("class", "trend-dot");
      svg.appendChild(c);
    }
  }
  if (_trendDraft) {
    const p = toXY(_trendDraft.time, _trendDraft.price);
    if (p) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", p.x);
      c.setAttribute("cy", p.y);
      c.setAttribute("r", "4.5");
      c.setAttribute("class", "trend-draft");
      svg.appendChild(c);
    }
  }
}

function redrawChartOverlays(host) {
  if (!host) host = document.getElementById("detail-chart");
  if (!host) return;
  renderIchimokuCloud(host, _detailIchi?.cloud || []);
  renderFavoriteEntryDate(host);
  renderTrendLines(host);
}

function renderFavoriteEntryDate(host) {
  const svg = ensureOverlaySvg(host, "favorite-entry-svg");
  svg.innerHTML = "";
  if (!_detailEntryDate || !_detailBars?.length || !_detailChartApi) return;
  if (_detailEntryDate < _detailBars[0].date) return;
  const entryBar = _detailBars.find((bar) => bar.date >= _detailEntryDate);
  if (!entryBar) return;
  let markerTime = entryBar.date;
  if (_detailTf === "M") markerTime = `${entryBar.date.slice(0, 7)}-01`;
  if (_detailTf === "W") {
    const [y, m, d] = entryBar.date.split("-").map(Number);
    const monday = new Date(Date.UTC(y, m - 1, d));
    const weekday = monday.getUTCDay();
    monday.setUTCDate(monday.getUTCDate() + (weekday === 0 ? -6 : 1 - weekday));
    markerTime = monday.toISOString().slice(0, 10);
  }
  const x = _detailChartApi.timeScale().timeToCoordinate(markerTime);
  const height = host.clientHeight;
  if (x == null || !Number.isFinite(x) || !height) return;
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("x1", x);
  line.setAttribute("x2", x);
  line.setAttribute("y1", "0");
  line.setAttribute("y2", height);
  line.setAttribute("class", "favorite-entry-line");
  svg.appendChild(line);
  const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
  label.setAttribute("x", Math.min(Math.max(x + 5, 5), Math.max(5, host.clientWidth - 78)));
  label.setAttribute("y", "16");
  label.setAttribute("class", "favorite-entry-label");
  label.textContent = `관심등록일 ${_detailEntryDate}`;
  const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
  title.textContent = `관심등록일: ${_detailEntryDate}`;
  label.appendChild(title);
  svg.appendChild(label);
}

function onDetailChartClick(param) {
  if (!_trendMode || !_detailChartApi || !_detailCandleSeries || !param?.point) return;
  const price = _detailCandleSeries.coordinateToPrice(param.point.y);
  let time = _detailChartApi.timeScale().coordinateToTime(param.point.x);
  if (time == null && param.time != null) time = param.time;
  time = normalizeChartTime(time);
  if (price == null || !Number.isFinite(price) || time == null) return;

  if (!_trendDraft) {
    _trendDraft = { time, price };
  } else {
    _trendLines.push({
      t1: _trendDraft.time,
      p1: _trendDraft.price,
      t2: time,
      p2: price,
    });
    _trendDraft = null;
  }
  updateTrendHint();
  redrawChartOverlays();
}

function renderIchimokuCloud(host, cloud) {
  const svg = ensureIchimokuCloudSvg(host);
  svg.innerHTML = "";
  if (!_detailChartApi || !_detailCandleSeries || !cloud?.length) return;
  const ts = _detailChartApi.timeScale();
  const pts = [];
  for (const p of cloud) {
    const x = ts.timeToCoordinate(p.time);
    const yA = _detailCandleSeries.priceToCoordinate(p.a);
    const yB = _detailCandleSeries.priceToCoordinate(p.b);
    if (x == null || yA == null || yB == null) continue;
    pts.push({ x, yA, yB, bull: p.a >= p.b });
  }
  if (pts.length < 2) return;

  const segs = [];
  let cur = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].bull === cur[0].bull) cur.push(pts[i]);
    else {
      segs.push(cur);
      cur = [pts[i]];
    }
  }
  segs.push(cur);

  for (const seg of segs) {
    if (seg.length < 2) continue;
    const top = seg.map((p) => `${p.x},${Math.min(p.yA, p.yB)}`);
    const bot = seg.map((p) => `${p.x},${Math.max(p.yA, p.yB)}`).reverse();
    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.setAttribute("points", [...top, ...bot].join(" "));
    poly.setAttribute("fill", seg[0].bull ? "rgba(61, 214, 140, 0.18)" : "rgba(240, 113, 120, 0.18)");
    svg.appendChild(poly);
  }
}

function applyDetailChartTf(tf) {
  _detailTf = tf;
  document.querySelectorAll("[data-chart-tf]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chartTf === tf);
  });
  if (!_detailCandleSeries || !_detailBars || !_detailIchi) return;
  const data = aggregateBars(_detailBars, tf);
  _detailCandleSeries.setData(data);
  const ichi = computeIchimoku(data, tf);
  _detailIchi.tenkan.setData(ichi.tenkan);
  _detailIchi.kijun.setData(ichi.kijun);
  _detailIchi.spanA.setData(ichi.spanA);
  _detailIchi.spanB.setData(ichi.spanB);
  _detailIchi.chikou.setData(ichi.chikou);
  _detailIchi.cloud = ichi.cloud;
  if (_detailChartApi && data.length) _detailChartApi.timeScale().fitContent();
  requestAnimationFrame(() => redrawChartOverlays());
}

async function mountDetailChart(code) {
  const host = document.getElementById("detail-chart");
  if (!host) return;
  host.innerHTML = `<p class="d-chart-msg muted">차트 불러오는 중…</p>`;
  try {
    const [LW, data] = await Promise.all([
      loadLightweightCharts(),
      api(`/api/chart/${encodeURIComponent(padCode(code))}`),
    ]);
    if (!document.getElementById("detail-chart")) return;
    const bars = data.bars || [];
    if (!bars.length) {
      host.innerHTML = `<p class="d-chart-msg muted">차트 데이터가 없습니다.</p>`;
      return;
    }
    _detailBars = bars;
    host.innerHTML = "";
    const chart = LW.createChart(host, {
      autoSize: true,
      layout: {
        background: { color: "#1c2027" },
        textColor: "#9aa3b5",
      },
      grid: {
        vertLines: { color: "rgba(58, 65, 77, 0.35)" },
        horzLines: { color: "rgba(58, 65, 77, 0.35)" },
      },
      rightPriceScale: { borderColor: "#3a414d" },
      timeScale: { borderColor: "#3a414d" },
      crosshair: { mode: LW.CrosshairMode.Normal },
    });
    const lineOpts = {
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    };
    const series = chart.addCandlestickSeries({
      upColor: "#f07178",
      downColor: "#7eb6ff",
      borderUpColor: "#f07178",
      borderDownColor: "#7eb6ff",
      wickUpColor: "#f07178",
      wickDownColor: "#7eb6ff",
    });
    _detailIchi = {
      tenkan: chart.addLineSeries({
        color: "#f2a93b",
        lineWidth: 2,
        ...lineOpts,
      }),
      kijun: chart.addLineSeries({
        color: "#e85d75",
        lineWidth: 2,
        ...lineOpts,
      }),
      spanA: chart.addLineSeries({
        color: "rgba(61, 214, 140, 0.9)",
        lineWidth: 1,
        lineStyle: LW.LineStyle?.SparseDotted ?? 1,
        ...lineOpts,
      }),
      spanB: chart.addLineSeries({
        color: "rgba(240, 113, 120, 0.9)",
        lineWidth: 1,
        lineStyle: LW.LineStyle?.SparseDotted ?? 1,
        ...lineOpts,
      }),
      chikou: chart.addLineSeries({
        color: "#7eb6ff",
        lineWidth: 1,
        ...lineOpts,
      }),
      cloud: [],
    };
    _detailChartApi = chart;
    _detailCandleSeries = series;
    const redraw = () => redrawChartOverlays(host);
    chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);
    _detailCloudUnsub = () => {
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw);
      } catch (_) {}
    };
    const onClick = (param) => onDetailChartClick(param);
    chart.subscribeClick(onClick);
    _detailClickUnsub = () => {
      try {
        chart.unsubscribeClick(onClick);
      } catch (_) {}
    };
    applyDetailChartTf(_detailTf || "M");
    _detailChartRo = new ResizeObserver(() => {
      try {
        chart.applyOptions({ width: host.clientWidth, height: host.clientHeight });
        redraw();
      } catch (_) {}
    });
    _detailChartRo.observe(host);
  } catch (err) {
    if (!document.getElementById("detail-chart")) return;
    host.innerHTML = `<p class="d-chart-msg muted">${escapeHtml(err.message || "차트를 불러오지 못했습니다.")}</p>`;
  }
}

async function openDetail(code) {
  const modal = $("detail-modal");
  const box = $("detail-content");
  hideChartPreview();
  clearDetailChart();
  hideInfoPop();
  box.innerHTML = `<p class="muted">불러오는 중…</p>`;
  modal.showModal();
  try {
    const d = await api(`/api/detail/${encodeURIComponent(code)}`);
    modal.dataset.detailCode = padCode(d.stock_code || code);
    modal.dataset.detailPrice =
      d.current_price_num != null && Number.isFinite(Number(d.current_price_num))
        ? String(d.current_price_num)
        : "";
    const detailCode = padCode(d.stock_code || code);
    const favorite = loadFavoriteItems().find((item) => item.code === detailCode);
    const listRow = state.rows.find((row) => padCode(row.stock_code) === detailCode);
    const listAdded = listRow?.fav_added_at;
    _detailEntryDate = favorite?.added_at ||
      (validFavRangeDate(listAdded) && isFav(detailCode) ? listAdded : null);
    const chips = (d.category_chips || [])
      .map((c) => {
        const score = c.score == null || !Number.isFinite(Number(c.score)) ? null : Number(c.score);
        const pct = score == null ? 0 : Math.max(0, Math.min(100, score));
        const tone = score == null ? "muted" : score >= 70 ? "good" : score >= 40 ? "mid" : "bad";
        const scoreText = score == null ? "—" : `${score}점`;
        return `<div class="d-catbar" data-tone="${tone}">
          <div class="d-catbar-head">
            <span class="lab">${escapeHtml(c.label)} <em>(${c.weight_pct}%)</em></span>
            <span class="val">${escapeHtml(scoreText)}</span>
          </div>
          <div class="d-catbar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${escapeHtml(
            c.label
          )}">
            <div class="d-catbar-fill" data-pct="${pct}"></div>
          </div>
        </div>`;
      })
      .join("");
    const sections = (d.sections || [])
      .map((sec) => {
        const tiles = (sec.tiles || [])
          .map((t) => {
            const tip = infoBtnHtml(t.help);
            return `<div class="d-tile">
              <div class="lab">${escapeHtml(t.label)}${tip}</div>
              <div class="val">${escapeHtml(t.value)}</div>
              <div class="badge-line ${badgeClass(t.badge)}">${escapeHtml(badgeLabel(t.badge))}</div>
            </div>`;
          })
          .join("");
        const showScore = sec.category_key != null;
        const scoreText = sec.score != null ? `${sec.score}점` : "—";
        const head = `<div class="d-cat-head">
            <div class="d-cat-title">${escapeHtml(sec.title)}</div>
            <div class="d-cat-line"></div>
            ${showScore ? `<div class="d-cat-score">${escapeHtml(scoreText)}</div><div class="d-cat-line-end"></div>` : ""}
          </div>`;
        return `<section class="d-section">
          ${head}
          <div class="d-tiles">${tiles || `<p class="muted">데이터 없음</p>`}</div>
        </section>`;
      })
      .join("");
    box.innerHTML = `
      <div class="d-title">
        <span class="name${d.company_summary ? " has-tip" : ""}"${
          d.company_summary
            ? ` data-info="${escapeHtml(d.company_summary)}" aria-label="기업 소개"`
            : ""
        }>${escapeHtml(d.corp_name)}</span>
        <button type="button" class="btn star${isFav(d.stock_code) ? " on" : ""}" data-detail-fav="${escapeHtml(
          d.stock_code
        )}" title="즐겨찾기">${isFav(d.stock_code) ? "★" : "☆"}</button>
        <span class="code">${escapeHtml(d.stock_code)}</span>
        ${gradeBadge(d.grade, d.grade_label)}
        <a class="d-tv-btn" href="${escapeHtml(d.chart_url)}" target="_blank" rel="noopener">퀀트터미널</a>
      </div>
      <div class="d-score-block">
        <div class="d-score-label">통합 점수 (카테고리 가중)</div>
        <div class="d-score">${d.attractiveness ?? "—"}점</div>
      </div>
      <div class="d-catbars">${chips}</div>
      <section class="d-chart-section">
        <div class="d-cat-head">
          <div class="d-cat-title">차트</div>
          <div class="d-cat-line"></div>
          <div class="d-ichi-legend" title="일목균형표 (9·26·52)">
            <span class="ichi-tenkan">전환</span>
            <span class="ichi-kijun">기준</span>
            <span class="ichi-cloud">구름</span>
            <span class="ichi-chikou">후행</span>
          </div>
          <div class="d-chart-tf" role="group" aria-label="차트 주기">
            <button type="button" data-chart-tf="D">일</button>
            <button type="button" data-chart-tf="W">주</button>
            <button type="button" class="active" data-chart-tf="M">월</button>
          </div>
          <div class="d-chart-tools" role="group" aria-label="차트 도구">
            <button type="button" data-trend-draw title="추세선 그리기">추세선</button>
            <button type="button" data-trend-clear title="추세선 모두 지우기">지우기</button>
          </div>
        </div>
        <p id="trend-hint" class="trend-hint" hidden></p>
        <div id="detail-chart" class="d-chart" aria-label="주가 차트"></div>
      </section>
      ${sections}
    `;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        box.querySelectorAll(".d-catbar-fill").forEach((el, i) => {
          el.style.transitionDelay = `${i * 110}ms`;
          el.style.width = `${el.dataset.pct || 0}%`;
        });
      });
    });
    box.querySelector(".d-chart-tf")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-chart-tf]");
      if (!btn) return;
      applyDetailChartTf(btn.dataset.chartTf);
    });
    box.querySelector("[data-trend-draw]")?.addEventListener("click", () => {
      setTrendMode(!_trendMode);
    });
    box.querySelector("[data-trend-clear]")?.addEventListener("click", () => {
      clearTrendLines();
    });
    mountDetailChart(d.stock_code || code);
    refreshDetailQuote(d.stock_code || code);
  } catch (err) {
    box.innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
  }
}

async function runScreen(extra = {}) {
  const mode = state.mode;
  const reqId = (state.screenReqId = (state.screenReqId || 0) + 1);
  setStatus("조회 중…");
  try {
    const body = {
      mode,
      market: state.market,
      limit: 200,
      ...extra,
    };
    if (mode === "filter") {
      const { filters, abs } = collectFilters();
      body.filters = filters;
      body.abs = abs;
      persistFiltersLocal();
    } else if (mode === "search") {
      body.code = state.selectedCode;
    } else if (mode === "favorites") {
      const items = loadFavoriteItems();
      body.codes = items.map((i) => i.code);
      body.items = items;
    }
    const data = await api("/api/screen", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const rows = data.rows || [];
    let msg = "";
    if (mode === "favorites") msg = `즐겨찾기 ${data.count}개`;
    else if (mode === "search") msg = data.count ? "1개 조회" : "결과 없음";
    else {
      msg = `조건 충족 ${data.count}개`;
      if (data.count > data.shown) msg += ` · 상위 ${data.shown}개 표시`;
    }
    if (data.warning) msg += ` · ${data.warning}`;
    state.resultsByMode[mode] = {
      rows: rows.slice(),
      status: msg,
    };
    // 탭을 이미 바꿨으면 DOM/캐시는 건드리지 않음 (다른 모드 결과로 덮어쓰지 않음)
    if (reqId !== state.screenReqId || state.mode !== mode) return;
    renderList(rows);
    setStatus(msg);
  } catch (err) {
    state.resultsByMode[mode] = { rows: [], status: err.message };
    if (reqId !== state.screenReqId || state.mode !== mode) return;
    setStatus(err.message);
    renderList([]);
  }
  if (isMobileLayout()) closeSidebar();
}

function setMode(mode) {
  if (state.mode === mode) {
    // 같은 탭 재클릭: 캐시가 있으면 유지
    if (mode === "favorites") {
      if (!isPortfolioLoggedIn()) openPortfolioModal();
      else runScreen();
    }
    return;
  }
  // 진행 중 조회 결과를 무시하도록 무효화
  state.screenReqId = (state.screenReqId || 0) + 1;
  state.mode = mode;
  $("main-title").textContent = mode === "angle" ? "각도계산기" : mode === "search" ? "종목 검색" : mode === "favorites" ? "즐겨찾기" : "종목 스크리너";
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  if (state.meta) renderListHead(state.meta);
  $("panel-search").hidden = mode !== "search";
  $("panel-filter").hidden = mode !== "filter";
  $("panel-favorites").hidden = mode !== "favorites";
  $("panel-angle").hidden = mode !== "angle";
  $("filter-actions").hidden = mode !== "filter";
  $("angle-view").hidden = mode !== "angle";
  $("list-head").hidden = mode === "angle";
  $("list-body").hidden = mode === "angle";
  $("cards-body").hidden = mode === "angle";
  if (mode === "angle") {
    renderAngleHistory();
    setStatus("낙폭과 시간을 입력해 기울기를 계산하세요.");
    if (isMobileLayout()) closeSidebar();
    return;
  }

  if (mode === "favorites") {
    if (!isPortfolioLoggedIn()) {
      renderList([]);
      setStatus("포트폴리오 로그인이 필요합니다.");
      openPortfolioModal();
      return;
    }
    runScreen();
    return;
  }

  const cached = state.resultsByMode[mode];
  if (cached) {
    renderList(cached.rows);
    setStatus(cached.status);
  } else {
    state.rows = [];
    renderList([]);
    setStatus("준비됨");
  }
}

function wireEvents() {
  wireInfoTips();
  wireChartPreview();
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  $("btn-angle-calc").addEventListener("click", calculateAngle);
  ["angle-drop", "angle-days"].forEach((id) => $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") calculateAngle(); }));
  document.querySelectorAll('input[name="angle-type"]').forEach((el) => el.addEventListener("change", () => {
    const stock = document.querySelector('input[name="angle-type"]:checked').value === "stock";
    $("angle-name").placeholder = stock ? "종목명 또는 코드 검색" : "예: 비트코인, BTC";
    $("angle-name").value = "";
    $("angle-picked").textContent = "";
    $("angle-suggest").hidden = true;
    $("angle-suggest").innerHTML = "";
    angleSuggestIndex = -1;
    state.angleStock = null;
  }));
  let angleSuggestTimer = null;
  let angleSuggestIndex = -1;
  const angleSuggestItems = () => [...$("angle-suggest").querySelectorAll("li[data-code]")];
  const setAngleSuggestActive = (index) => {
    const items = angleSuggestItems();
    if (!items.length) { angleSuggestIndex = -1; return; }
    angleSuggestIndex = ((index % items.length) + items.length) % items.length;
    items.forEach((item, i) => item.classList.toggle("active", i === angleSuggestIndex));
    items[angleSuggestIndex].scrollIntoView({ block: "nearest" });
  };
  const pickAngleSuggest = (li) => {
    if (!li) return;
    state.angleStock = { code: li.dataset.code, label: li.dataset.label };
    $("angle-name").value = li.dataset.label;
    $("angle-picked").textContent = `선택: ${li.dataset.label}`;
    $("angle-suggest").hidden = true;
    angleSuggestIndex = -1;
  };
  $("angle-name").addEventListener("input", () => {
    state.angleStock = null;
    $("angle-picked").textContent = "";
    angleSuggestIndex = -1;
    const q = $("angle-name").value.trim();
    const isStock = document.querySelector('input[name="angle-type"]:checked').value === "stock";
    clearTimeout(angleSuggestTimer);
    if (!isStock || !q) { $("angle-suggest").hidden = true; return; }
    angleSuggestTimer = setTimeout(async () => {
      try {
        const data = await api(`/api/stocks?q=${encodeURIComponent(q)}&limit=20`);
        const box = $("angle-suggest");
        box.innerHTML = (data.items || []).map((it) => `<li data-code="${escapeHtml(it.stock_code)}" data-label="${escapeHtml(it.label)}">${escapeHtml(it.label)} · ${escapeHtml(it.market)}</li>`).join("");
        box.hidden = !box.innerHTML;
        angleSuggestIndex = -1;
      } catch (_) { $("angle-suggest").hidden = true; }
    }, 180);
  });
  $("angle-name").addEventListener("keydown", (e) => {
    const box = $("angle-suggest");
    const open = !box.hidden && angleSuggestItems().length > 0;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!open) return;
      e.preventDefault();
      setAngleSuggestActive(angleSuggestIndex < 0 ? 0 : angleSuggestIndex + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      pickAngleSuggest(angleSuggestItems()[angleSuggestIndex] || angleSuggestItems()[0]);
    } else if (e.key === "Escape") {
      box.hidden = true;
      angleSuggestIndex = -1;
    }
  });
  $("angle-suggest").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-code]");
    if (!li) return;
    pickAngleSuggest(li);
  });
  $("angle-suggest").addEventListener("mousemove", (e) => {
    const li = e.target.closest("li[data-code]");
    if (!li) return;
    const index = angleSuggestItems().indexOf(li);
    if (index >= 0 && index !== angleSuggestIndex) setAngleSuggestActive(index);
  });
  $("angle-history").addEventListener("click", (e) => {
    const star = e.target.closest("[data-angle-star]");
    const del = e.target.closest("[data-angle-delete]");
    if (star) {
      const row = state.angleHistory.find((r) => r.id === star.dataset.angleStar);
      if (row) row.starred = !row.starred;
    } else if (del) {
      state.angleHistory = state.angleHistory.filter((r) => r.id !== del.dataset.angleDelete);
    } else return;
    saveAngleHistory();
    renderAngleHistory();
  });

  $("btn-portfolio-login")?.addEventListener("click", () => openPortfolioModal());
  $("btn-portfolio-logout")?.addEventListener("click", () => logoutPortfolio());
  $("pf-login")?.addEventListener("click", () => authPortfolio("login"));
  $("pf-create")?.addEventListener("click", () => authPortfolio("create"));
  $("pf-pin")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      authPortfolio("login");
    }
  });
  $("pf-name")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("pf-pin")?.focus();
    }
  });

  $("list-head").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-sort]");
    if (!btn) return;
    setSort(btn.dataset.sort);
  });

  $("market-seg").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-market]");
    if (!btn) return;
    state.market = btn.dataset.market;
    $("market-seg").querySelectorAll("button").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    scheduleAutosaveFilters();
  });

  $("btn-screen").addEventListener("click", () => runScreen());
  $("btn-reset").addEventListener("click", () => confirmResetFilters());
  $("btn-search").addEventListener("click", () => {
    if (!state.selectedCode) {
      setStatus("종목을 선택하세요.");
      return;
    }
    runScreen();
  });
  let suggestTimer = null;
  let suggestIndex = -1;

  function suggestItems() {
    return [...$("stock-suggest").querySelectorAll("li[data-code]")];
  }

  function setSuggestActive(idx) {
    const items = suggestItems();
    if (!items.length) {
      suggestIndex = -1;
      return;
    }
    suggestIndex = ((idx % items.length) + items.length) % items.length;
    items.forEach((li, i) => li.classList.toggle("active", i === suggestIndex));
    items[suggestIndex].scrollIntoView({ block: "nearest" });
  }

  function pickSuggest(li) {
    if (!li) return;
    state.selectedCode = li.dataset.code;
    state.selectedLabel = li.dataset.label;
    $("stock-picked").textContent = `선택: ${state.selectedLabel}`;
    $("stock-q").value = state.selectedLabel;
    $("stock-suggest").hidden = true;
    $("stock-suggest").innerHTML = "";
    suggestIndex = -1;
    runScreen();
  }

  function clearStockSearchField() {
    const q = $("stock-q");
    if (!q.value && !state.selectedCode) return;
    q.value = "";
    state.selectedCode = null;
    state.selectedLabel = "";
    $("stock-picked").textContent = "";
    $("stock-suggest").hidden = true;
    $("stock-suggest").innerHTML = "";
    suggestIndex = -1;
  }

  $("stock-q").addEventListener("focus", () => {
    clearStockSearchField();
  });
  $("stock-q").addEventListener("pointerdown", () => {
    // 이미 포커스된 상태에서 다시 눌러도 비움
    if (document.activeElement === $("stock-q")) clearStockSearchField();
  });

  $("stock-q").addEventListener("input", () => {
    clearTimeout(suggestTimer);
    suggestIndex = -1;
    state.selectedCode = null;
    state.selectedLabel = "";
    $("stock-picked").textContent = "";
    const q = $("stock-q").value.trim();
    suggestTimer = setTimeout(async () => {
      const box = $("stock-suggest");
      if (!q) {
        box.hidden = true;
        box.innerHTML = "";
        return;
      }
      try {
        const data = await api(`/api/stocks?q=${encodeURIComponent(q)}&limit=20`);
        const items = data.items || [];
        if (!items.length) {
          box.hidden = true;
          box.innerHTML = "";
          return;
        }
        box.hidden = false;
        box.innerHTML = items
          .map(
            (it) =>
              `<li data-code="${escapeHtml(it.stock_code)}" data-label="${escapeHtml(
                it.label
              )}">${escapeHtml(it.label)} · ${escapeHtml(it.market)}</li>`
          )
          .join("");
        // 키보드/마우스로 고르기 전엔 하이라이트 없음
      } catch {
        box.hidden = true;
      }
    }, 180);
  });

  $("stock-q").addEventListener("keydown", (e) => {
    const box = $("stock-suggest");
    const open = !box.hidden && suggestItems().length > 0;
    if (e.key === "ArrowDown") {
      if (!open) return;
      e.preventDefault();
      setSuggestActive(suggestIndex < 0 ? 0 : suggestIndex + 1);
    } else if (e.key === "ArrowUp") {
      if (!open) return;
      e.preventDefault();
      setSuggestActive(suggestIndex < 0 ? 0 : suggestIndex - 1);
    } else if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      const items = suggestItems();
      const li = items[suggestIndex] || items[0];
      pickSuggest(li);
    } else if (e.key === "Escape") {
      box.hidden = true;
      suggestIndex = -1;
    }
  });

  $("stock-suggest").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-code]");
    if (!li) return;
    pickSuggest(li);
  });

  $("stock-suggest").addEventListener("mousemove", (e) => {
    const li = e.target.closest("li[data-code]");
    if (!li) return;
    const items = suggestItems();
    const idx = items.indexOf(li);
    if (idx >= 0 && idx !== suggestIndex) setSuggestActive(idx);
  });

  document.addEventListener("click", (e) => {
    const fav = e.target.closest("[data-fav]");
    if (fav) {
      e.preventDefault();
      e.stopPropagation();
      toggleFav(fav.dataset.fav);
      return;
    }
    const detailFav = e.target.closest("[data-detail-fav]");
    if (detailFav) {
      e.preventDefault();
      e.stopPropagation();
      toggleFav(detailFav.dataset.detailFav);
      return;
    }
    if (e.target.closest("[data-chart]")) {
      e.stopPropagation();
      return;
    }
    const row = e.target.closest("[data-detail]");
    if (row) {
      openDetail(row.dataset.detail);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const row = e.target.closest(".row[data-detail], .mcard[data-detail]");
    if (!row || e.target.closest("[data-fav], [data-chart]")) return;
    e.preventDefault();
    openDetail(row.dataset.detail);
  });

  $("menu-btn").addEventListener("click", toggleSidebar);
  $("sidebar-close").addEventListener("click", closeSidebar);
  $("sidebar-overlay").addEventListener("click", closeSidebar);
  $("detail-modal").addEventListener("close", () => {
    hideInfoPop();
    clearDetailChart();
  });
  $("detail-modal").addEventListener("click", (e) => {
    if (e.target.closest(".info-btn, .info-pop-float, [data-info].has-tip")) return;
    const modal = $("detail-modal");
    const rect = modal.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!inside) modal.close();
  });
  window.addEventListener("popstate", () => {
    if (isMobileLayout() && $("sidebar").classList.contains("open")) {
      closeSidebar(true);
    }
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && _trendMode) {
      if (_trendDraft) {
        _trendDraft = null;
        updateTrendHint();
        redrawChartOverlays();
      } else {
        setTrendMode(false);
      }
      e.preventDefault();
      return;
    }
    if (e.key === "Escape" && isMobileLayout()) {
      const modal = $("detail-modal");
      if (modal.open) return;
      closeSidebar();
    }
  });
}

async function init() {
  wireEvents();
  restoreSidebar();
  setStatus("메타 로딩…");
  try {
    await loadFavoritesFromServer();
    const meta = await api("/api/meta");
    state.meta = meta;
    buildFiltersUI(meta);
    renderListHead(meta);
    let saved = null;
    try {
      const raw = localStorage.getItem(FILTER_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {}
    if (!saved || !Object.keys(saved).length) {
      saved = meta.saved_filters;
    }
    applySavedFilters(saved);
    $("meta-cap").textContent = [
      meta.financials_caption,
      meta.price_caption,
      `재무 ${meta.financials_rows} · 주가캐시 ${meta.price_rows}`,
    ]
      .filter(Boolean)
      .join(" · ");
    setStatus("준비됨 — 필터를 고른 뒤 스크리닝하세요.");
  } catch (err) {
    setStatus(`초기화 실패: ${err.message}`);
  }
}

init();
