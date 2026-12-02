/* ==================================================
   STOCK POINT
   ログイン・株式取引・管理者表示・株主優待券
   全企業対応 / 個別印刷対応 完全版
================================================== */

const SUPABASE_URL = "https://hxrtpftlklgwesvanlpk.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_b1tG9o1bXMzZBXGHBJZhZA_Ak-KYmnZ";

const INITIAL_POINTS = 10000;
const REFRESH_INTERVAL = 30000;

let db = null;
let currentUser = null;
let currentProfile = null;

let stockList = [];
let holdingList = [];
let profileList = [];
let transactionList = [];
let benefitClaimList = [];

let refreshTimer = null;
let isLoading = false;
let isSessionLoading = false;
let stockPriceChart = null;
let sp30Chart = null;
let chartRequest = 0;
let currentSessionUserId = null;

const $ = id => document.getElementById(id);

const yen = value =>
  `${Number(value || 0).toLocaleString("ja-JP")} pt`;

const escapeHtml = value =>
  String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

function setMessage(id, message, success = false) {
  const el = $(id);
  if (!el) return;

  el.textContent = message || "";
  el.classList.toggle("success", success);
}

function showGlobalMessage(message, warning = false) {
  const el = $("global-message");
  if (!el) return;

  el.textContent = message || "";
  el.classList.remove("hidden", "warning");

  if (warning) el.classList.add("warning");

  setTimeout(() => {
    el.classList.add("hidden");
  }, 6000);
}

function setLoggedInView(value) {
  $("auth-panel")?.classList.toggle("hidden", value);
  $("app-panel")?.classList.toggle("hidden", !value);
  $("refresh-btn")?.classList.toggle("hidden", !value);
  $("logout-btn")?.classList.toggle("hidden", !value);
}

function selectedSide() {
  return document.querySelector(
    'input[name="side"]:checked'
  )?.value || "buy";
}

function selectedStock() {
  return stockList.find(
    s => String(s.id) === String($("trade-stock")?.value)
  );
}

function myHoldings() {
  return holdingList.filter(
    h => String(h.user_id) === String(currentUser?.id)
  );
}

function isAdmin() {
  return currentProfile?.role === "admin";
}

/* ==================================================
   初期化
================================================== */

async function initializeApp() {
  if (!document.getElementById("login-form")) {
    console.error("login-form が見つかりません。");
    return;
  }

  if (!window.supabase?.createClient) {
    setMessage(
      "login-message",
      "Supabaseライブラリを読み込めません。"
    );
    return;
  }

  db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );

  $("login-form").addEventListener("submit", handleLogin);
  $("logout-btn")?.addEventListener("click", handleLogout);

  $("refresh-btn")?.addEventListener(
    "click",
    () => refreshDashboard(true)
  );

  $("trade-form")?.addEventListener("submit", handleTrade);
  $("trade-stock")?.addEventListener("change", updateEstimate);
  $("quantity")?.addEventListener("input", updateEstimate);

  document.querySelectorAll('input[name="side"]').forEach(el => {
    el.addEventListener("change", updateEstimate);
  });

  db.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION") return;

    if (event === "SIGNED_OUT") {
      handleSession(null);
      return;
    }

    if (
      event === "SIGNED_IN" ||
      event === "TOKEN_REFRESHED" ||
      event === "USER_UPDATED"
    ) {
      handleSession(session);
    }
  });

  try {
    const { data, error } = await db.auth.getSession();
    if (error) throw error;

    if (data.session) {
      await handleSession(data.session);
    } else {
      setLoggedInView(false);
    }
  } catch (e) {
    console.error("初期認証エラー:", e);

    setMessage(
      "login-message",
      friendlyError(e, "ログイン状態を確認できませんでした。")
    );
  }
}

/* ==================================================
   ログイン
================================================== */

async function handleLogin(event) {
  event.preventDefault();

  const email = $("email")?.value.trim();
  const password = $("password")?.value;

  if (!email || !password) {
    setMessage(
      "login-message",
      "メールアドレスとパスワードを入力してください。"
    );
    return;
  }

  const button = $("login-form").querySelector(
    'button[type="submit"]'
  );

  if (button?.disabled) return;

  if (button) {
    button.disabled = true;
    button.textContent = "ログイン中…";
  }

  setMessage("login-message", "認証しています…");

  try {
    const { data, error } = await db.auth.signInWithPassword({
      email,
      password
    });

    if (error) throw error;

    if (!data.session) {
      throw new Error("ログイン情報を取得できませんでした。");
    }

    await handleSession(data.session);

    setMessage(
      "login-message",
      "ログインしました。",
      true
    );

  } catch (e) {
    console.error("ログインエラー:", e);

    setMessage(
      "login-message",
      friendlyError(e, "ログインできませんでした。")
    );

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "ログイン";
    }
  }
}

/* ==================================================
   ログアウト
================================================== */

async function handleLogout() {
  if (!db) return;

  const button = $("logout-btn");
  if (button) button.disabled = true;

  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;

    clearInterval(refreshTimer);
    refreshTimer = null;

    currentUser = null;
    currentProfile = null;
    currentSessionUserId = null;

    clearDashboard();
    setLoggedInView(false);

    setMessage("login-message", "ログアウトしました。", true);

  } catch (e) {
    console.error("ログアウトエラー:", e);

    showGlobalMessage(
      friendlyError(e, "ログアウトできませんでした。"),
      true
    );

  } finally {
    if (button) button.disabled = false;
  }
}

/* ==================================================
   セッション管理
================================================== */

async function handleSession(session) {
  if (!session?.user) {
    currentUser = null;
    currentProfile = null;
    currentSessionUserId = null;

    clearInterval(refreshTimer);
    refreshTimer = null;

    clearDashboard();
    setLoggedInView(false);
    return;
  }

  const user = session.user;

  if (
    currentSessionUserId === user.id &&
    currentProfile
  ) {
    setLoggedInView(true);
    return;
  }

  if (isSessionLoading) return;

  isSessionLoading = true;
  currentUser = user;
  currentSessionUserId = user.id;

  clearInterval(refreshTimer);
  refreshTimer = null;

  setLoggedInView(true);

  if ($("whoami")) {
    $("whoami").textContent = "プロフィール確認中…";
  }

  try {
    const { data, error } = await db
      .from("profiles")
      .select("id,display_name,role,points")
      .eq("id", user.id)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error("プロフィールが見つかりません。");
    }

    currentProfile = data;

    const admin = isAdmin();

    if ($("whoami")) {
      $("whoami").textContent =
        `${data.display_name || "ユーザー"}（${admin ? "管理者" : "一般ユーザー"}）`;
    }

    if ($("history-title")) {
      $("history-title").textContent =
        admin ? "全利用者の取引履歴" : "自分の取引履歴";
    }

    $("history-user-heading")?.classList.toggle("hidden", !admin);
    $("admin-note")?.classList.toggle("hidden", !admin);
    $("admin-index-card")?.classList.toggle("hidden", !admin);

    await refreshDashboard();

    clearInterval(refreshTimer);

    refreshTimer = setInterval(
      () => refreshDashboard(),
      REFRESH_INTERVAL
    );

  } catch (e) {
    console.error("セッション処理エラー:", e);

    showGlobalMessage(
      friendlyError(e, "プロフィールを読み込めませんでした。"),
      true
    );

  } finally {
    isSessionLoading = false;
  }
}

/* ==================================================
   画面リセット
================================================== */

function clearDashboard() {
  stockList = [];
  holdingList = [];
  profileList = [];
  transactionList = [];
  benefitClaimList = [];

  [
    "stocks-body",
    "holdings-body",
    "history-body"
  ].forEach(id => {
    if ($(id)) {
      $(id).innerHTML =
        '<tr><td class="empty">ログインしてください。</td></tr>';
    }
  });

  if ($("benefits-body")) {
    $("benefits-body").innerHTML =
      '<tr><td colspan="4" class="empty">ログインしてください。</td></tr>';
  }

  if ($("benefit-claims-body")) {
    $("benefit-claims-body").innerHTML =
      '<tr><td colspan="4" class="empty">ログインしてください。</td></tr>';
  }

  [
    "cash-value",
    "holdings-value",
    "total-value",
    "profit-value"
  ].forEach(id => {
    if ($(id)) $(id).textContent = "—";
  });

  setMessage("benefit-message", "");
  setMessage("trade-message", "");

  clearBenefitPrint();

  if (stockPriceChart) {
    stockPriceChart.destroy();
    stockPriceChart = null;
  }

  if (sp30Chart) {
    sp30Chart.destroy();
    sp30Chart = null;
  }
}

/* ==================================================
   ダッシュボード更新
================================================== */

async function refreshDashboard(showNotice = false) {
  if (!db || !currentUser || !currentProfile || isLoading) return;

  isLoading = true;

  if ($("refresh-btn")) {
    $("refresh-btn").disabled = true;
  }

  try {
    await Promise.all([
      loadStocks(),
      loadHoldings(),
      loadTransactions(),
      loadProfilesIfAdmin(),
      loadBenefitClaims()
    ]);

    renderDashboard();

    if (isAdmin()) {
      await loadSP30();
    }

    if ($("last-updated")) {
      $("last-updated").textContent =
        `更新 ${new Date().toLocaleTimeString("ja-JP")}`;
    }

    if (showNotice) {
      showGlobalMessage("マーケット情報を更新しました。");
    }

  } catch (e) {
    console.error("ダッシュボード更新エラー:", e);

    showGlobalMessage(
      friendlyError(e, "データを読み込めませんでした。"),
      true
    );

  } finally {
    isLoading = false;

    if ($("refresh-btn")) {
      $("refresh-btn").disabled = false;
    }
  }
}

/* ==================================================
   データ取得
================================================== */

async function loadStocks() {
  const { data, error } = await db
    .from("stocks")
    .select("id,name,price,previous_price,updated_at")
    .order("id");

  if (error) throw error;

  stockList = data || [];
}

async function loadHoldings() {
  let query = db
    .from("holdings")
    .select("user_id,stock_id,quantity");

  if (!isAdmin()) {
    query = query.eq("user_id", currentUser.id);
  }

  const { data, error } = await query;

  if (error) throw error;

  holdingList = data || [];
}

async function loadProfilesIfAdmin() {
  if (!isAdmin()) {
    profileList = [currentProfile];
    return;
  }

  const { data, error } = await db
    .from("profiles")
    .select("id,display_name,role,points");

  if (error) throw error;

  profileList = data || [];
}

async function loadTransactions() {
  let query = db
    .from("transactions")
    .select("id,user_id,stock_id,side,quantity,price,total,created_at")
    .order("created_at", { ascending: false })
    .limit(100);

  if (!isAdmin()) {
    query = query.eq("user_id", currentUser.id);
  }

  const { data, error } = await query;

  if (error) throw error;

  transactionList = data || [];
}

/* ==================================================
   ダッシュボード表示
================================================== */

function renderDashboard() {
  if (!currentProfile) return;

  const byId = Object.fromEntries(
    stockList.map(s => [String(s.id), s])
  );

  const mine = myHoldings();

  const value = mine.reduce((sum, h) => {
    return sum +
      (Number(byId[String(h.stock_id)]?.price) || 0) *
      Number(h.quantity || 0);
  }, 0);

  const cash = Number(currentProfile.points || 0);
  const total = cash + value;
  const profit = total - INITIAL_POINTS;

  if ($("cash-value")) $("cash-value").textContent = yen(cash);
  if ($("holdings-value")) $("holdings-value").textContent = yen(value);
  if ($("total-value")) $("total-value").textContent = yen(total);

  if ($("profit-value")) {
    $("profit-value").textContent =
      `${profit > 0 ? "+" : ""}${yen(profit)}`;

    $("profit-value").classList.toggle("positive", profit > 0);
    $("profit-value").classList.toggle("negative", profit < 0);
  }

  renderStocks(mine);
  renderStockSelect();
  renderHoldings(mine, byId);
  renderHistory(byId);
  renderBenefits(mine);
  updateEstimate();
  setupStockChartSelect();
}

/* ==================================================
   株式一覧
================================================== */

function renderStocks(mine) {
  const body = $("stocks-body");
  if (!body) return;

  if (!stockList.length) {
    body.innerHTML =
      '<tr><td colspan="5" class="empty">銘柄データがありません。</td></tr>';
    return;
  }

  const map = {};

  mine.forEach(h => {
    const id = String(h.stock_id);
    map[id] = (map[id] || 0) + Number(h.quantity || 0);
  });

  body.innerHTML = stockList.map(s => {
    const p = Number(s.price);
    const prev = Number(s.previous_price);
    const diff = p - prev;
    const pct = prev ? diff / prev * 100 : 0;

    const cls =
      diff > 0 ? "change-up" :
      diff < 0 ? "change-down" :
      "change-flat";

    const diffText =
      `${diff > 0 ? "+" : ""}${diff.toLocaleString("ja-JP")} pt`;

    return `
      <tr>
        <td class="stock-name">
          ${escapeHtml(s.name)}
          <span class="stock-code">${escapeHtml(s.id)}</span>
        </td>
        <td class="num price">${yen(p)}</td>
        <td class="${cls}">
          ${diffText}
          <span class="stock-code">
            ${pct > 0 ? "+" : ""}${pct.toFixed(2)}%
          </span>
        </td>
        <td class="num">
          ${(map[String(s.id)] || 0).toLocaleString("ja-JP")} 株
        </td>
        <td>
          <div class="table-action">
            <button class="buy-shortcut"
              data-side="buy"
              data-stock="${escapeHtml(s.id)}">買い</button>
            <button class="sell-shortcut"
              data-side="sell"
              data-stock="${escapeHtml(s.id)}">売り</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  body.querySelectorAll("button[data-stock]").forEach(btn => {
    btn.addEventListener("click", () => {
      if ($("trade-stock")) {
        $("trade-stock").value = btn.dataset.stock;
      }

      const radio = document.querySelector(
        `input[name="side"][value="${btn.dataset.side}"]`
      );

      if (radio) radio.checked = true;

      updateEstimate();

      $("trade-form")?.scrollIntoView({
        behavior: "smooth",
        block: "center"
      });
    });
  });

  if ($("stock-count")) {
    $("stock-count").textContent = `${stockList.length} 銘柄`;
  }
}

/* ==================================================
   売買銘柄選択
================================================== */

function renderStockSelect() {
  const select = $("trade-stock");
  if (!select) return;

  const old = select.value;

  select.innerHTML = stockList.map(s => `
    <option value="${escapeHtml(s.id)}">
      ${escapeHtml(s.name)}（${yen(s.price)}）
    </option>
  `).join("");

  if (stockList.some(s => String(s.id) === old)) {
    select.value = old;
  }
}

/* ==================================================
   保有株一覧
================================================== */

function renderHoldings(mine, byId) {
  const body = $("holdings-body");
  if (!body) return;

  const items = mine.filter(h => Number(h.quantity) > 0);

  if (!items.length) {
    body.innerHTML =
      '<tr><td colspan="4" class="empty">保有銘柄はありません。</td></tr>';
    return;
  }

  body.innerHTML = items.map(h => {
    const s = byId[String(h.stock_id)];
    if (!s) return "";

    return `
      <tr>
        <td class="stock-name">
          ${escapeHtml(s.name)}
          <span class="stock-code">${escapeHtml(s.id)}</span>
        </td>
        <td class="num">${Number(h.quantity).toLocaleString("ja-JP")} 株</td>
        <td class="num">${yen(s.price)}</td>
        <td class="num price">${yen(Number(s.price) * Number(h.quantity))}</td>
      </tr>
    `;
  }).join("");
}

/* ==================================================
   取引履歴
================================================== */

function renderHistory(byId) {
  const body = $("history-body");
  if (!body) return;

  if (!transactionList.length) {
    body.innerHTML =
      '<tr><td colspan="7" class="empty">取引履歴はありません。</td></tr>';
    return;
  }

  const profiles = Object.fromEntries(
    profileList.map(p => [String(p.id), p])
  );

  body.innerHTML = transactionList.map(t => {
    const d = new Date(t.created_at);

    const date = Number.isNaN(d.getTime())
      ? "日時不明"
      : d.toLocaleString("ja-JP");

    const admin = isAdmin();
    const buy = t.side === "buy";

    return `
      <tr>
        <td>${escapeHtml(date)}</td>
        ${admin ? `
          <td>${escapeHtml(profiles[String(t.user_id)]?.display_name || "ユーザー")}</td>
        ` : ""}
        <td>${escapeHtml(byId[String(t.stock_id)]?.name || t.stock_id)}</td>
        <td class="${buy ? "change-up" : "change-down"}">
          ${buy ? "買付" : "売却"}
        </td>
        <td class="num">${Number(t.quantity).toLocaleString("ja-JP")} 株</td>
        <td class="num">${yen(t.price)}</td>
        <td class="num price">${yen(t.total)}</td>
      </tr>
    `;
  }).join("");
}

/* ==================================================
   株主優待券
================================================== */

function benefitToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map(part => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function formatBenefitDate(value) {
  if (!value) return "日付不明";

  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);

  if (match) {
    return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
  }

  const d = new Date(value);

  if (Number.isNaN(d.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(d);
}

async function loadBenefitClaims() {
  if (!currentUser) {
    benefitClaimList = [];
    return;
  }

  const { data, error } = await db
    .from("stock_benefit_claims")
    .select("id,user_id,stock_id,benefit_date,benefit_name,claimed_at")
    .eq("user_id", currentUser.id)
    .order("claimed_at", { ascending: false })
    .limit(100);

  if (error) throw error;

  benefitClaimList = data || [];
}

function renderBenefits(mine) {
  const body = $("benefits-body");
  const history = $("benefit-claims-body");

  if (!body || !history) return;

  const today = benefitToday();
  const holdingMap = {};

  mine.forEach(h => {
    const id = String(h.stock_id);
    holdingMap[id] = (holdingMap[id] || 0) + Number(h.quantity || 0);
  });

  const claimedToday = new Set(
    benefitClaimList
      .filter(c => String(c.benefit_date).slice(0, 10) === today)
      .map(c => String(c.stock_id))
  );

  if (!stockList.length) {
    body.innerHTML =
      '<tr><td colspan="4" class="empty">企業データがありません。</td></tr>';
  } else {
    body.innerHTML = stockList.map(stock => {
      const id = String(stock.id);
      const quantity = holdingMap[id] || 0;
      const eligible = quantity >= 100;
      const claimed = claimedToday.has(id);

      let buttonText = "100株以上で受取可能";
      let disabled = true;
      let status = "対象外";
      let buttonClass = "btn-light";

      if (eligible && claimed) {
        buttonText = "本日受取済み";
        status = "本日受取済み";
      } else if (eligible) {
        buttonText = "優待券を受け取る";
        disabled = false;
        status = "受取可能";
        buttonClass = "btn-primary";
      }

      return `
        <tr>
          <td class="stock-name">
            ${escapeHtml(stock.name)}
            <span class="stock-code">${escapeHtml(stock.id)}</span>
          </td>
          <td class="num">
            ${quantity.toLocaleString("ja-JP")} 株
          </td>
          <td>${escapeHtml(status)}</td>
          <td>
            <button
              type="button"
              class="btn ${buttonClass}"
              data-benefit-stock="${escapeHtml(id)}"
              ${disabled ? "disabled" : ""}
            >
              ${escapeHtml(buttonText)}
            </button>
          </td>
        </tr>
      `;
    }).join("");
  }

  if (!benefitClaimList.length) {
    history.innerHTML =
      '<tr><td colspan="4" class="empty">まだ優待券を受け取っていません。</td></tr>';
  } else {
    history.innerHTML = benefitClaimList.map(claim => {
      const stock = stockList.find(
        s => String(s.id) === String(claim.stock_id)
      );

      const companyName =
        stock?.name || claim.benefit_name || "企業名不明";

      return `
        <tr>
          <td>${escapeHtml(companyName)}</td>
          <td>${escapeHtml(formatBenefitDate(claim.benefit_date))}</td>
          <td class="change-up">受取済み</td>
          <td>
            <button
              type="button"
              class="btn btn-light benefit-print-button"
              data-benefit-print="${escapeHtml(claim.id)}"
            >
              印刷する
            </button>
          </td>
        </tr>
      `;
    }).join("");
  }

  body.querySelectorAll("[data-benefit-stock]").forEach(button => {
    button.addEventListener("click", () => {
      claimBenefit(button.dataset.benefitStock, button);
    });
  });

  history.querySelectorAll("[data-benefit-print]").forEach(button => {
    button.addEventListener("click", () => {
      printBenefit(button.dataset.benefitPrint);
    });
  });
}

/* ==================================================
   優待券受取
================================================== */

async function claimBenefit(stockId, button) {
  if (!currentUser || !db) {
    setMessage("benefit-message", "ログインしてください。");
    return;
  }

  const stock = stockList.find(
    s => String(s.id) === String(stockId)
  );

  if (!stock) {
    setMessage("benefit-message", "企業が見つかりません。");
    return;
  }

  const quantity = myHoldings()
    .filter(h => String(h.stock_id) === String(stockId))
    .reduce((sum, h) => sum + Number(h.quantity || 0), 0);

  if (quantity < 100) {
    setMessage(
      "benefit-message",
      "この優待券には100株以上の保有が必要です。"
    );
    return;
  }

  if (!confirm(
    `${stock.name} の株主優待券を受け取りますか？\n\n` +
    "同じ企業の優待券は日本時間で1日1回までです。"
  )) {
    return;
  }

  if (button) {
    button.disabled = true;
    button.textContent = "受取処理中…";
  }

  setMessage("benefit-message", "");

  try {
    const { data, error } = await db.rpc(
      "claim_stock_benefit",
      { p_stock_id: stockId }
    );

    if (error) throw error;

    if (!data?.success) {
      throw new Error(
        data?.message || "優待券を受け取れませんでした。"
      );
    }

    await loadBenefitClaims();
    renderBenefits(myHoldings());

    setMessage(
      "benefit-message",
      `${stock.name} の株主優待券を受け取りました。受取履歴から印刷できます。`,
      true
    );

  } catch (e) {
    console.error("株主優待券エラー:", e);

    setMessage(
      "benefit-message",
      friendlyError(e, "優待券の受け取りに失敗しました。")
    );

    try {
      await loadBenefitClaims();
      renderBenefits(myHoldings());
    } catch (loadError) {
      console.error("優待履歴再取得エラー:", loadError);
    }

  } finally {
    if (button && button.isConnected &&
        button.textContent === "受取処理中…") {
      button.disabled = false;
      button.textContent = "優待券を受け取る";
    }
  }
}

/* ==================================================
   優待券印刷
   独立した印刷画面を新規作成する方式
================================================== */

function printBenefit(claimId) {
  if (!currentUser) {
    alert("ログインしてください。");
    return;
  }

  const claim = benefitClaimList.find(
    c => String(c.id) === String(claimId)
  );

  if (!claim) {
    setMessage(
      "benefit-message",
      "印刷する優待券が見つかりません。画面を更新してください。"
    );
    return;
  }

  const stock = stockList.find(
    s => String(s.id) === String(claim.stock_id)
  );

  const companyName =
    stock?.name || claim.benefit_name || "企業名不明";

  const holderName =
    currentProfile?.display_name || "利用者";

  const claimDate = formatBenefitDate(claim.benefit_date);
  const couponNumber =
    `SP-${String(claim.id).padStart(8, "0")}`;

  // ポップアップを開く。開けなければ原因を案内する。
  const printWindow = window.open(
    "",
    "_blank",
    "width=850,height=950"
  );

  if (!printWindow) {
    alert(
      "印刷画面を開けませんでした。\n\n" +
      "ブラウザのポップアップブロックを解除して、もう一度お試しください。"
    );
    return;
  }

  const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>株主優待券 - ${escapeHtml(companyName)}</title>

<style>
  * {
    box-sizing: border-box;
  }

  html,
  body {
    margin: 0;
    padding: 0;
    background: #ffffff !important;
    color: #000000 !important;
    font-family: sans-serif;
  }

  body {
    padding: 24px;
  }

  .coupon {
    width: 100%;
    max-width: 700px;
    margin: 0 auto;
    padding: 35px;
    border: 3px solid #111111;
    background: #ffffff !important;
    color: #000000 !important;
  }

  .brand {
    text-align: center;
    font-size: 15px;
    font-weight: bold;
    letter-spacing: 3px;
  }

  .subtitle {
    margin-top: 8px;
    text-align: center;
    font-size: 11px;
    letter-spacing: 2px;
  }

  h1 {
    margin: 28px 0;
    text-align: center;
    font-size: 30px;
    color: #000000;
  }

  .company {
    margin: 25px 0;
    padding: 20px 5px;
    border-top: 1px solid #000000;
    border-bottom: 1px solid #000000;
    text-align: center;
    font-size: 27px;
    font-weight: bold;
    color: #000000;
  }

  .description {
    font-size: 14px;
    line-height: 1.9;
  }

  .detail {
    margin-top: 25px;
    border-top: 1px solid #999999;
  }

  .detail-row {
    display: flex;
    justify-content: space-between;
    gap: 15px;
    padding: 12px 5px;
    border-bottom: 1px solid #cccccc;
    font-size: 14px;
  }

  .detail-row strong {
    text-align: right;
  }

  .number {
    margin-top: 28px;
    padding: 18px;
    border: 2px solid #111111;
    text-align: center;
    font-size: 20px;
    font-weight: bold;
  }

  .notice {
    margin-top: 28px;
    padding: 15px;
    border: 1px solid #777777;
    font-size: 12px;
    line-height: 1.9;
  }

  .footer {
    margin-top: 25px;
    text-align: center;
    font-size: 12px;
    letter-spacing: 2px;
  }

  .print-button {
    display: block;
    margin: 25px auto;
    padding: 13px 35px;
    border: none;
    border-radius: 5px;
    background: #111111;
    color: #ffffff;
    font-size: 16px;
    cursor: pointer;
  }

  @media print {
    @page {
      size: A4 portrait;
      margin: 15mm;
    }

    html,
    body {
      width: 100%;
      margin: 0;
      padding: 0;
      background: #ffffff !important;
      color: #000000 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .coupon {
      width: 100%;
      max-width: none;
      margin: 0;
      padding: 25px;
      border: 2px solid #000000 !important;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .print-button {
      display: none !important;
    }
  }
</style>
</head>

<body>
  <main class="coupon">

    <div class="brand">GATE SQUARE</div>
    <div class="subtitle">STOCK POINT SHAREHOLDER BENEFIT</div>

    <h1>株主優待券</h1>

    <p class="description">
      本券はSTOCK POINT内で発行された電子記録上の優待券です。
    </p>

    <div class="company">
      ${escapeHtml(companyName)}
    </div>

    <div class="detail">

      <div class="detail-row">
        <span>利用者名</span>
        <strong>${escapeHtml(holderName)}</strong>
      </div>

      <div class="detail-row">
        <span>発行日</span>
        <strong>${escapeHtml(claimDate)}</strong>
      </div>

      <div class="detail-row">
        <span>対象企業</span>
        <strong>${escapeHtml(companyName)}</strong>
      </div>

      <div class="detail-row">
        <span>発行条件</span>
        <strong>100株以上保有</strong>
      </div>

    </div>

    <div class="number">
      優待券番号<br>
      ${escapeHtml(couponNumber)}
    </div>

    <div class="notice">
      【ご利用に関する重要なお知らせ】<br>
      本券はSTOCK POINT内で発行された仮想優待券です。
      実店舗での割引、商品交換、金銭との交換には対応していません。
      実際の企業が発行する株主優待券ではありません。
    </div>

    <div class="footer">
      GATE SQUARE / STOCK POINT
    </div>

  </main>

  <button class="print-button" onclick="window.print()">
    印刷する
  </button>

</body>
</html>`;

  try {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();

    printWindow.focus();

    setMessage(
      "benefit-message",
      "印刷専用画面を開きました。新しい画面の「印刷する」を押してください。",
      true
    );

  } catch (e) {
    console.error("印刷画面作成エラー:", e);
    printWindow.close();

    setMessage(
      "benefit-message",
      "印刷画面を作成できませんでした。ブラウザの設定を確認してください。"
    );
  }
}

function clearBenefitPrint() {
  const area = $("benefit-print-area");

  if (area) {
    area.innerHTML = "";
    area.setAttribute("aria-hidden", "true");
  }

  document.body.classList.remove("printing-benefit");
}

/* ==================================================
   売買金額計算
================================================== */

function updateEstimate() {
  const s = selectedStock();
  const qty = Number($("quantity")?.value || 0);

  if (!s || !Number.isInteger(qty) || qty < 1) {
    if ($("estimate")) $("estimate").textContent = "—";
    return;
  }

  $("estimate").textContent =
    yen(Number(s.price) * qty);
}

/* ==================================================
   売買処理
================================================== */

async function handleTrade(event) {
  event.preventDefault();

  if (!db || !currentUser || !currentProfile) {
    setMessage("trade-message", "ログインしてください。");
    return;
  }

  const stockId = $("trade-stock")?.value;
  const side = selectedSide();
  const qty = Number($("quantity")?.value);

  const stock = stockList.find(
    s => String(s.id) === String(stockId)
  );

  if (!stock) {
    setMessage("trade-message", "銘柄を選択してください。");
    return;
  }

  if (!Number.isInteger(qty) || qty < 1 || qty > 100000) {
    setMessage(
      "trade-message",
      "株数は1〜100,000株の整数で入力してください。"
    );
    return;
  }

  const total = Number(stock.price) * qty;

  if (side === "buy" && total > Number(currentProfile.points)) {
    setMessage("trade-message", "ポイントが不足しています。");
    return;
  }

  if (side === "sell") {
    try {
      const { data, error } = await db
        .from("holdings")
        .select("quantity")
        .eq("user_id", currentUser.id)
        .eq("stock_id", stockId);

      if (error) throw error;

      const held = (data || []).reduce(
        (sum, row) => sum + Number(row.quantity || 0),
        0
      );

      if (held < qty) {
        setMessage(
          "trade-message",
          `保有株数は${held.toLocaleString("ja-JP")}株です。`
        );
        return;
      }

    } catch (e) {
      setMessage(
        "trade-message",
        friendlyError(e, "保有株数を確認できませんでした。")
      );
      return;
    }
  }

  if (!confirm(
    `${stock.name}\n` +
    `${side === "buy" ? "買付" : "売却"}：${qty.toLocaleString("ja-JP")}株\n` +
    `概算金額：${yen(total)}\n\n注文を確定しますか？`
  )) {
    return;
  }

  const button = $("trade-submit");

  if (button) {
    button.disabled = true;
    button.textContent = "注文処理中…";
  }

  setMessage("trade-message", "");

  try {
    const { data, error } = await db.rpc("trade_stock", {
      p_stock_id: stockId,
      p_side: side,
      p_quantity: qty
    });

    if (error) throw error;

    if (data?.success === false) {
      throw new Error(data.message || "注文に失敗しました。");
    }

    setMessage(
      "trade-message",
      `${side === "buy" ? "買付" : "売却"}が完了しました。約定金額：${yen(data?.total ?? total)}`,
      true
    );

    await refreshDashboard();

  } catch (e) {
    console.error("売買エラー:", e);

    setMessage(
      "trade-message",
      friendlyError(e, "注文に失敗しました。")
    );

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "注文を確定";
    }
  }
}

/* ==================================================
   チャート共通
================================================== */

function chartDate(value) {
  const d = new Date(value);

  if (Number.isNaN(d.getTime())) return "";

  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(d);
}

function chartOptions(axisTitle) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,

    interaction: {
      intersect: false,
      mode: "index"
    },

    plugins: {
      legend: {
        display: false
      }
    },

    scales: {
      x: {
        ticks: {
          maxTicksLimit: 7,
          maxRotation: 0
        },
        grid: {
          display: false
        }
      },

      y: {
        beginAtZero: false,
        title: {
          display: true,
          text: axisTitle
        },
        grid: {
          color: "#edf0f3"
        }
      }
    }
  };
}

/* ==================================================
   個別株価チャート
================================================== */

async function loadStockChart() {
  if (!db || !currentUser) return;

  const stockId = $("stock-chart-select")?.value;
  if (!stockId) return;

  if (typeof Chart !== "function") {
    if ($("stock-chart-message")) {
      $("stock-chart-message").textContent =
        "チャートライブラリを読み込めません。";
    }
    return;
  }

  const requestId = ++chartRequest;

  const stock = stockList.find(
    s => String(s.id) === String(stockId)
  );

  if (!stock) return;

  $("stock-chart-message").textContent =
    `${stock.name} の履歴を取得中…`;

  try {
    const { data, error } = await db
      .from("stock_price_history")
      .select("price,recorded_at")
      .eq("stock_id", stockId)
      .order("recorded_at", { ascending: false })
      .limit(200);

    if (error) throw error;
    if (requestId !== chartRequest) return;

    const rows = (data || []).reverse();

    if (!rows.length) {
      if (stockPriceChart) {
        stockPriceChart.destroy();
        stockPriceChart = null;
      }

      $("stock-chart-message").textContent =
        "株価履歴がまだありません。";

      $("stock-chart-updated").textContent =
        "最新履歴：---";

      return;
    }

    const labels = rows.map(x => chartDate(x.recorded_at));
    const values = rows.map(x => Number(x.price));
    const canvas = $("stock-price-chart");

    if (!canvas) return;

    if (stockPriceChart) {
      stockPriceChart.data.labels = labels;
      stockPriceChart.data.datasets[0].label =
        `${stock.name}（pt）`;

      stockPriceChart.data.datasets[0].data = values;
      stockPriceChart.update("none");

    } else {
      stockPriceChart = new Chart(canvas, {
        type: "line",

        data: {
          labels,

          datasets: [{
            label: `${stock.name}（pt）`,
            data: values,
            borderColor: "#c92335",
            backgroundColor: "rgba(201,35,53,.08)",
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: true,
            tension: 0.18
          }]
        },

        options: chartOptions("株価（pt）")
      });
    }

    $("stock-chart-message").textContent =
      `${stock.name}：最新${rows.length}件を表示中`;

    $("stock-chart-updated").textContent =
      `最新履歴：${chartDate(rows[rows.length - 1].recorded_at)}`;

  } catch (e) {
    console.error("株価チャートエラー:", e);

    if (requestId === chartRequest) {
      $("stock-chart-message").textContent =
        "株価履歴を取得できません。テーブル権限・列名を確認してください。";
    }
  }
}

/* ==================================================
   チャート銘柄選択
================================================== */

function setupStockChartSelect() {
  const el = $("stock-chart-select");
  if (!el) return;

  const old = el.value;

  el.innerHTML = stockList.map(s => `
    <option value="${escapeHtml(s.id)}">
      ${escapeHtml(s.name)}
    </option>
  `).join("");

  if (stockList.some(s => String(s.id) === old)) {
    el.value = old;
  }

  el.onchange = loadStockChart;

  if (el.value) {
    loadStockChart();
  }
}

/* ==================================================
   SP30指数
================================================== */

async function loadSP30() {
  try {
    const { data: index, error } = await db
      .from("market_indices")
      .select("id,name,current_value,base_value,updated_at")
      .eq("id", "SP30")
      .maybeSingle();

    if (error) throw error;

    if (!index) {
      if ($("sp30-value")) $("sp30-value").textContent = "未設定";

      if ($("sp30-change")) {
        $("sp30-change").textContent =
          "SP30指数データがありません。";
      }

      return;
    }

    const value = Number(index.current_value);
    const base = Number(index.base_value || 1000);
    const pct = base ? (value / base - 1) * 100 : 0;

    if ($("sp30-value")) {
      $("sp30-value").textContent =
        value.toLocaleString("ja-JP", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
    }

    if ($("sp30-change")) {
      $("sp30-change").textContent =
        `基準比 ${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;

      $("sp30-change").className =
        pct > 0 ? "change-up" :
        pct < 0 ? "change-down" :
        "change-flat";
    }

    const { data: history, error: historyError } = await db
      .from("market_index_history")
      .select("value,recorded_at")
      .eq("index_id", "SP30")
      .order("recorded_at", { ascending: false })
      .limit(100);

    if (historyError) throw historyError;

    const rows = (history || []).reverse();

    if (!rows.length || typeof Chart !== "function") return;

    const labels = rows.map(x => chartDate(x.recorded_at));
    const values = rows.map(x => Number(x.value));
    const canvas = $("sp30-chart");

    if (!canvas) return;

    if (sp30Chart) {
      sp30Chart.data.labels = labels;
      sp30Chart.data.datasets[0].data = values;
      sp30Chart.update("none");

    } else {
      sp30Chart = new Chart(canvas, {
        type: "line",

        data: {
          labels,

          datasets: [{
            data: values,
            borderColor: "#c92335",
            backgroundColor: "rgba(201,35,53,.08)",
            fill: true,
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.18
          }]
        },

        options: chartOptions("SP30")
      });
    }

  } catch (e) {
    console.error("SP30エラー:", e);

    if ($("sp30-change")) {
      $("sp30-change").textContent =
        "指数を取得できません。テーブル権限・列名を確認してください。";
    }
  }
}

/* ==================================================
   エラー表示
================================================== */

function friendlyError(error, fallback) {
  const message = String(error?.message || "");

  if (message.includes("Invalid login credentials")) {
    return "メールアドレスまたはパスワードが違います。";
  }

  if (message.includes("Email not confirmed")) {
    return "メールアドレスの確認が必要です。";
  }

  if (message.includes("ポイントが不足")) {
    return "ポイントが不足しています。";
  }

  if (message.includes("保有株数が不足")) {
    return "売却する株数が保有株数を超えています。";
  }

  if (
    message.includes("本日のこの企業の優待券は受取済み") ||
    message.includes("本日はこの企業の優待券を受取済み")
  ) {
    return "本日のこの企業の優待券は受取済みです。";
  }

  if (message.includes("100株以上")) {
    return "この優待券には100株以上の保有が必要です。";
  }

  if (message.includes("claim_stock_benefit")) {
    return "優待券の処理関数が見つからないか、実行権限がありません。Supabase SQLを確認してください。";
  }

  if (message.includes("stock_benefit_claims")) {
    return "株主優待券の履歴テーブルが見つからないか、列名・権限が一致していません。";
  }

  if (message.includes("trade_stock")) {
    return "売買処理関数 trade_stock が見つからないか、実行権限がありません。";
  }

  if (
    message.includes("does not exist") ||
    message.includes("relation")
  ) {
    return "必要なデータベースのテーブルまたは列が見つかりません。";
  }

  if (
    message.includes("permission denied") ||
    message.includes("row-level security") ||
    message.includes("violates row-level security")
  ) {
    return "Supabaseのテーブル権限（RLS）を確認してください。";
  }

  if (
    message.includes("Failed to fetch") ||
    message.includes("NetworkError")
  ) {
    return "Supabaseに接続できません。URLとネットワークを確認してください。";
  }

  if (
    message.includes("504") ||
    message.includes("Gateway Timeout")
  ) {
    return "Supabaseからの応答がタイムアウトしました。時間をおいて再試行してください。";
  }

  return message || fallback || "処理に失敗しました。";
}

/* ==================================================
   起動
================================================== */

document.addEventListener(
  "DOMContentLoaded",
  initializeApp
);
