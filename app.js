/* ==================================================
   STOCK POINT
   ログイン・株式取引・管理者表示・株主優待券
   全企業対応 / 24日分割給付 / A4個別印刷 完全版
================================================== */

const SUPABASE_URL = "https://hxrtpftlklgwesvanlpk.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_b1tG9o1bXMzZBXGHBJZhZA_Ak-KYmnZ";

const INITIAL_POINTS = 10000;
const REFRESH_INTERVAL = 30000;
const BENEFIT_DAYS = 24;

let db = null;
let currentUser = null;
let currentProfile = null;
let savingsBalance = 0;

let stockList = [];
let holdingList = [];
let profileList = [];
let transactionList = [];

let benefitClaimList = [];
let benefitRuleList = [];
let benefitInstallmentList = [];
let benefitEntitlementList = [];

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

  installSavingsWithdrawalUI();
  $("savings-withdraw-form")?.addEventListener("submit", handleSavingsWithdrawal);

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

    setMessage("login-message", "ログインしました。", true);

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
  savingsBalance = 0;
  stockList = [];
  holdingList = [];
  profileList = [];
  transactionList = [];

  benefitClaimList = [];
  benefitRuleList = [];
  benefitInstallmentList = [];
  benefitEntitlementList = [];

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
    "profit-value",
    "savings-value"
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
      loadBenefitData(),
      loadSavings()
    ]);

    renderDashboard();

    if (isAdmin()) {
      await loadSP30();
    }

    if (showNotice) {
      showGlobalMessage("最新情報に更新しました。");
    }

  } catch (e) {
    console.error("更新エラー:", e);
    showGlobalMessage(
      friendlyError(e, "情報を更新できませんでした。"),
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
   画面リセット
================================================== */

function clearDashboard() {
  savingsBalance = 0;
  stockList = [];
  holdingList = [];
  profileList = [];
  transactionList = [];

  benefitClaimList = [];
  benefitRuleList = [];
  benefitInstallmentList = [];
  benefitEntitlementList = [];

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
    "profit-value",
    "savings-value"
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
      loadBenefitData(),
      loadSavings()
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
   個人貯金の引き出しUI・処理
================================================== */

function installSavingsWithdrawalUI() {
  if ($("savings-withdraw-form")) return;

  const stats = document.querySelector(".stats-grid");
  if (!stats) return;

  const panel = document.createElement("section");
  panel.className = "panel";
  panel.style.marginBottom = "18px";
  panel.innerHTML = `
    <div class="panel-header">
      <div>
        <h2>個人貯金の引き出し</h2>
        <div class="muted">貯金残高からポイントへ戻します。</div>
      </div>
      <strong id="savings-withdraw-balance">${yen(savingsBalance)}</strong>
    </div>
    <form id="savings-withdraw-form">
      <label for="savings-withdraw-amount">引き出すポイント数</label>
      <input id="savings-withdraw-amount" type="number" min="1" step="1" inputmode="numeric" placeholder="例：1000" required>
      <button type="submit" class="btn btn-primary" id="savings-withdraw-btn" style="margin-top:12px;width:100%;">貯金を引き出す</button>
      <div id="savings-withdraw-message" class="message" aria-live="polite"></div>
    </form>`;

  stats.insertAdjacentElement("afterend", panel);
  $("savings-withdraw-form")?.addEventListener("submit", handleSavingsWithdrawal);
}

async function handleSavingsWithdrawal(event) {
  event.preventDefault();

  if (!currentUser || !db) {
    setMessage("savings-withdraw-message", "ログインしてください。");
    return;
  }

  const amount = Number($("savings-withdraw-amount")?.value);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    setMessage("savings-withdraw-message", "1以上の整数を入力してください。");
    return;
  }

  if (amount > savingsBalance) {
    setMessage("savings-withdraw-message", "貯金残高を超える金額は引き出せません。");
    return;
  }

  const button = $("savings-withdraw-btn");
  if (button?.disabled) return;
  if (button) { button.disabled = true; button.textContent = "処理中…"; }
  setMessage("savings-withdraw-message", "");

  try {
    const { data, error } = await db.rpc("withdraw_stock_point_savings", {
      p_amount: amount
    });
    if (error) throw error;

    if (data && data.success === false) {
      throw new Error(data.message || "引き出しに失敗しました。");
    }

    $("savings-withdraw-amount").value = "";
    await refreshDashboard(false);
    setMessage("savings-withdraw-message", `${yen(amount)}をポイントへ戻しました。`, true);

  } catch (e) {
    console.error("貯金引き出しエラー:", e);
    setMessage("savings-withdraw-message", friendlyError(e, "貯金を引き出せませんでした。"));
  } finally {
    if (button) { button.disabled = false; button.textContent = "貯金を引き出す"; }
  }
}

/* ==================================================
   個人貯金データ取得
================================================== */

async function loadSavings() {
  if (!currentUser) {
    savingsBalance = 0;
    return;
  }

  const { data, error } = await db
    .from("stock_point_savings")
    .select("balance")
    .eq("user_id", currentUser.id)
    .maybeSingle();

  if (error) throw error;

  savingsBalance = Number(data?.balance || 0);
}

/* ==================================================
   優待データ取得
================================================== */

async function loadBenefitData() {
  if (!currentUser) {
    benefitClaimList = [];
    benefitRuleList = [];
    benefitInstallmentList = [];
    benefitEntitlementList = [];
    return;
  }

  const [
    claimsResult,
    rulesResult,
    installmentsResult,
    entitlementsResult
  ] = await Promise.all([
    db
      .from("stock_benefit_claims")
      .select("id,user_id,stock_id,stock_name,claim_date,benefit_date,benefit_name,claimed_at")
      .eq("user_id", currentUser.id)
      .order("claimed_at", { ascending: false })
      .limit(100),

    db
      .from("stock_benefit_rules")
      .select("stock_id,benefit_type,points_total,membership_tier,benefit_description,active")
      .eq("active", true),

    db
      .from("stock_benefit_installments")
      .select("id,claim_id,user_id,stock_id,installment_no,due_date,points_amount,paid_at")
      .eq("user_id", currentUser.id)
      .order("installment_no", { ascending: true }),

    db
      .from("stock_benefit_entitlements")
      .select("id,claim_id,user_id,stock_id,membership_tier,benefit_description,granted_at")
      .eq("user_id", currentUser.id)
  ]);

  if (claimsResult.error) throw claimsResult.error;
  if (rulesResult.error) throw rulesResult.error;
  if (installmentsResult.error) throw installmentsResult.error;
  if (entitlementsResult.error) throw entitlementsResult.error;

  benefitClaimList = claimsResult.data || [];
  benefitRuleList = rulesResult.data || [];
  benefitInstallmentList = installmentsResult.data || [];
  benefitEntitlementList = entitlementsResult.data || [];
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
  if ($("savings-value")) $("savings-value").textContent = yen(savingsBalance);
  if ($("savings-withdraw-balance")) $("savings-withdraw-balance").textContent = yen(savingsBalance);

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
   株主優待 共通関数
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

function getBenefitRule(stockId) {
  return benefitRuleList.find(
    r => String(r.stock_id) === String(stockId)
  );
}

function getClaimInstallments(claimId) {
  return benefitInstallmentList.filter(
    item => String(item.claim_id) === String(claimId)
  );
}

function getClaimEntitlement(claimId) {
  return benefitEntitlementList.find(
    item => String(item.claim_id) === String(claimId)
  );
}

function getBenefitDescription(rule) {
  if (!rule) return "株主優待";

  if (rule.benefit_description) {
    return rule.benefit_description;
  }

  const points = Number(rule.points_total || 0);
  const tier = rule.membership_tier;

  const parts = [];

  if (points > 0) {
    parts.push(`${points.toLocaleString("ja-JP")}ポイント給付`);
  }

  if (tier === "premium") {
    parts.push("プレミアム会員資格");
  }

  if (tier === "special") {
    parts.push("特別会員資格");
  }

  return parts.join(" ＋ ") || "株主優待";
}

function getInstallmentSummary(claimId) {
  const rows = getClaimInstallments(claimId);

  const paidRows = rows.filter(row => row.paid_at);
  const paidPoints = paidRows.reduce(
    (sum, row) => sum + Number(row.points_amount || 0),
    0
  );

  const totalPoints = rows.reduce(
    (sum, row) => sum + Number(row.points_amount || 0),
    0
  );

  const remainingPoints = Math.max(0, totalPoints - paidPoints);

  return {
    rows,
    paidRows,
    paidCount: paidRows.length,
    totalCount: rows.length,
    paidPoints,
    totalPoints,
    remainingPoints
  };
}

/* ==================================================
   株主優待 一覧表示
================================================== */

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
      .filter(c => {
        const claimDate = c.claim_date || c.benefit_date;
        return String(claimDate || "").slice(0, 10) === today;
      })
      .map(c => String(c.stock_id))
  );

  if (!stockList.length) {
    body.innerHTML =
      '<tr><td colspan="4" class="empty">企業データがありません。</td></tr>';
  } else {
    body.innerHTML = stockList.map(stock => {
      const id = String(stock.id);
      const quantity = holdingMap[id] || 0;
      const rule = getBenefitRule(id);
      const eligible = quantity >= 100 && Boolean(rule);
      const claimed = claimedToday.has(id);

      let buttonText = "100株以上で受取可能";
      let disabled = true;
      let status = quantity < 100 ? "100株未満" : "優待設定確認中";
      let buttonClass = "btn-light";

      if (eligible && claimed) {
        buttonText = "本日受取済み";
        status = "本日受取済み";
      } else if (eligible) {
        buttonText = "優待を受け取る";
        disabled = false;
        status = "受取可能";
        buttonClass = "btn-primary";
      }

      const description = getBenefitDescription(rule);

      return `
        <tr>
          <td class="stock-name">
            ${escapeHtml(stock.name)}
            <span class="stock-code">${escapeHtml(stock.id)}</span>
            <div class="stock-code">${escapeHtml(description)}</div>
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
      '<tr><td colspan="4" class="empty">まだ優待を受け取っていません。</td></tr>';
  } else {
    history.innerHTML = benefitClaimList.map(claim => {
      const stock = stockList.find(
        s => String(s.id) === String(claim.stock_id)
      );

      const companyName =
        stock?.name || claim.stock_name || "企業名不明";

      const claimDate =
        claim.claim_date || claim.benefit_date || claim.claimed_at;

      const summary = getInstallmentSummary(claim.id);
      const progress = summary.totalCount
        ? `${summary.paidCount}/${summary.totalCount}日給付済み`
        : "会員資格特典";

      return `
        <tr>
          <td>${escapeHtml(companyName)}</td>
          <td>${escapeHtml(formatBenefitDate(claimDate))}</td>
          <td class="change-up">${escapeHtml(progress)}</td>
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
   優待受取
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

  const rule = getBenefitRule(stockId);

  if (!rule) {
    setMessage(
      "benefit-message",
      "この企業の優待内容が設定されていません。"
    );
    return;
  }

  const quantity = myHoldings()
    .filter(h => String(h.stock_id) === String(stockId))
    .reduce((sum, h) => sum + Number(h.quantity || 0), 0);

  if (quantity < 100) {
    setMessage(
      "benefit-message",
      "この優待には100株以上の保有が必要です。"
    );
    return;
  }

  const description = getBenefitDescription(rule);

  if (!confirm(
    `${stock.name} の株主優待を受け取りますか？\n\n` +
    `優待内容：${description}\n\n` +
    "ポイント給付は24日間に分割されます。\n" +
    "同じ企業の優待は日本時間で1日1回までです。"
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
        data?.message || data?.error || "優待を受け取れませんでした。"
      );
    }

    /*
      優待の初回給付が発生する場合があるため、
      プロフィールのポイントも再取得する。
    */
    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("id,display_name,role,points")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (profileError) throw profileError;
    if (profile) currentProfile = profile;

    await refreshDashboard();

    const totalPoints = Number(data.total_points || 0);
    const dailyPoints = Number(data.daily_points || 0);
    const tier = data.membership_tier;

    let resultText = `${stock.name} の優待を受け取りました。`;

    if (totalPoints > 0) {
      resultText +=
        ` 合計${totalPoints.toLocaleString("ja-JP")}ポイントを24日間で給付します。`;
      if (dailyPoints > 0) {
        resultText += ` 初回給付の目安は${dailyPoints.toLocaleString("ja-JP")}ポイントです。`;
      }
    }

    if (tier === "premium") {
      resultText += " プレミアム会員資格が付与されました。";
    } else if (tier === "special") {
      resultText += " 特別会員資格が付与されました。";
    }

    resultText += " 受取履歴から優待券を印刷できます。";

    setMessage("benefit-message", resultText, true);

  } catch (e) {
    console.error("株主優待エラー:", e);

    setMessage(
      "benefit-message",
      friendlyError(e, "優待の受け取りに失敗しました。")
    );

    try {
      await loadBenefitData();
      renderBenefits(myHoldings());
    } catch (loadError) {
      console.error("優待履歴再取得エラー:", loadError);
    }

  } finally {
    if (button && button.isConnected &&
        button.textContent === "受取処理中…") {
      button.disabled = false;
      button.textContent = "優待を受け取る";
    }
  }
}
/* ==================================================
   優待券印刷
   A4縦・1ページ・企業別特典表示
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

  const rule = getBenefitRule(claim.stock_id);

  const companyName =
    stock?.name || claim.stock_name || "企業名不明";

  const holderName =
    currentProfile?.display_name || "利用者";

  const claimDate =
    claim.claim_date || claim.benefit_date || claim.claimed_at;

  const couponNumber =
    `SP-${String(claim.id).padStart(8, "0")}`;

  const description =
    getBenefitDescription(rule) ||
    claim.benefit_name ||
    "株主優待";

  const summary = getInstallmentSummary(claim.id);

  const totalPoints = Number(
    rule?.points_total || summary.totalPoints || 0
  );

  const paidPoints = summary.paidPoints;
  const remainingPoints = Math.max(
    0,
    totalPoints - paidPoints
  );

  const paidCount = summary.paidCount;
  const totalCount = summary.totalCount || BENEFIT_DAYS;
  const remainingDays = Math.max(0, totalCount - paidCount);

  const membershipTier =
    rule?.membership_tier ||
    getClaimEntitlement(claim.id)?.membership_tier ||
    "";

  let membershipText = "ポイント優待";

  if (membershipTier === "premium") {
    membershipText = "プレミアム会員資格";
  } else if (membershipTier === "special") {
    membershipText = "特別会員資格";
  }

  if (membershipTier && totalPoints > 0) {
    membershipText += " ＋ ポイント優待";
  }

  const installmentRows = summary.rows
    .slice()
    .sort((a, b) =>
      Number(a.installment_no) - Number(b.installment_no)
    );

  const firstDue = installmentRows[0]?.due_date;
  const lastDue = installmentRows[installmentRows.length - 1]?.due_date;

  const installmentText = totalPoints > 0
    ? `${totalCount}日間分割給付`
    : "ポイント分割給付なし";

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
    background: #fff;
    color: #111;
    font-family:
      "Noto Sans JP",
      "Yu Gothic",
      Meiryo,
      sans-serif;
  }

  body {
    padding: 22px;
  }

  .coupon {
    width: 100%;
    max-width: 720px;
    margin: 0 auto;
    padding: 30px;
    border: 2px solid #17263b;
    background: #fff;
  }

  .brand {
    text-align: center;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 3px;
  }

  .subtitle {
    margin-top: 5px;
    text-align: center;
    font-size: 9px;
    color: #667085;
    letter-spacing: 2px;
  }

  h1 {
    margin: 22px 0 8px;
    text-align: center;
    font-size: 28px;
    letter-spacing: 5px;
  }

  .heading-line {
    width: 55px;
    height: 3px;
    margin: 0 auto 22px;
    background: #b42335;
  }

  .company {
    margin: 18px 0;
    padding: 16px 8px;
    border-top: 1px solid #cbd2dc;
    border-bottom: 1px solid #cbd2dc;
    text-align: center;
    font-size: 24px;
    font-weight: 800;
  }

  .benefit-label {
    margin: 20px 0 8px;
    font-size: 11px;
    font-weight: 700;
    color: #667085;
    letter-spacing: 1px;
  }

  .benefit-description {
    padding: 15px;
    border: 1px solid #d7dce4;
    background: #f8fafc;
    font-size: 17px;
    font-weight: 700;
    line-height: 1.7;
    text-align: center;
  }

  .detail {
    margin-top: 18px;
    border-top: 1px solid #d7dce4;
  }

  .detail-row {
    display: flex;
    justify-content: space-between;
    gap: 15px;
    padding: 9px 4px;
    border-bottom: 1px solid #e5e7eb;
    font-size: 12px;
  }

  .detail-row span {
    color: #667085;
  }

  .detail-row strong {
    text-align: right;
    font-weight: 700;
  }

  .progress-title {
    margin-top: 20px;
    font-size: 12px;
    font-weight: 800;
  }

  .progress-box {
    margin-top: 8px;
    padding: 13px;
    border: 1px solid #d7dce4;
  }

  .progress-main {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
    font-weight: 700;
  }

  .progress-bar {
    height: 8px;
    margin-top: 9px;
    overflow: hidden;
    border-radius: 20px;
    background: #e8edf3;
  }

  .progress-fill {
    width: ${totalCount > 0
      ? Math.min(100, paidCount / totalCount * 100)
      : 0}%;
    height: 100%;
    background: #17263b;
  }

  .points-grid {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 8px;
    margin-top: 12px;
  }

  .points-card {
    padding: 10px 5px;
    border: 1px solid #e1e5eb;
    text-align: center;
  }

  .points-card span {
    display: block;
    margin-bottom: 5px;
    font-size: 10px;
    color: #667085;
  }

  .points-card strong {
    font-size: 13px;
  }

  .number {
    margin-top: 20px;
    padding: 12px;
    border: 1px solid #17263b;
    text-align: center;
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 1px;
  }

  .footer {
    margin-top: 18px;
    padding-top: 12px;
    border-top: 1px solid #d7dce4;
    text-align: center;
    font-size: 10px;
    color: #667085;
    letter-spacing: 1px;
  }

  .print-button {
    display: block;
    margin: 22px auto;
    padding: 12px 32px;
    border: 0;
    border-radius: 5px;
    background: #17263b;
    color: #fff;
    font-size: 15px;
    cursor: pointer;
  }

  @media print {
    @page {
      size: A4 portrait;
      margin: 12mm;
    }

    html,
    body {
      width: 100%;
      margin: 0;
      padding: 0;
      background: #fff !important;
      color: #111 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .coupon {
      width: 100%;
      max-width: none;
      margin: 0;
      padding: 20px;
      border: 2px solid #17263b !important;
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
    <div class="heading-line"></div>

    <div class="company">
      ${escapeHtml(companyName)}
    </div>

    <div class="benefit-label">BENEFIT DETAILS / 優待内容</div>

    <div class="benefit-description">
      ${escapeHtml(description)}
    </div>

    <div class="detail">

      <div class="detail-row">
        <span>利用者名</span>
        <strong>${escapeHtml(holderName)}</strong>
      </div>

      <div class="detail-row">
        <span>銘柄コード</span>
        <strong>${escapeHtml(claim.stock_id)}</strong>
      </div>

      <div class="detail-row">
        <span>受取日</span>
        <strong>${escapeHtml(formatBenefitDate(claimDate))}</strong>
      </div>

      <div class="detail-row">
        <span>受取条件</span>
        <strong>受取時点で100株以上保有</strong>
      </div>

      <div class="detail-row">
        <span>優待種別</span>
        <strong>${escapeHtml(membershipText)}</strong>
      </div>

      <div class="detail-row">
        <span>給付方式</span>
        <strong>${escapeHtml(installmentText)}</strong>
      </div>

      ${firstDue ? `
        <div class="detail-row">
          <span>初回給付予定日</span>
          <strong>${escapeHtml(formatBenefitDate(firstDue))}</strong>
        </div>
      ` : ""}

      ${lastDue ? `
        <div class="detail-row">
          <span>最終給付予定日</span>
          <strong>${escapeHtml(formatBenefitDate(lastDue))}</strong>
        </div>
      ` : ""}

    </div>

    ${totalPoints > 0 ? `
      <div class="progress-title">ポイント給付状況</div>

      <div class="progress-box">
        <div class="progress-main">
          <span>${paidCount}日 / ${totalCount}日 給付済み</span>
          <span>残り${remainingDays}日</span>
        </div>

        <div class="progress-bar">
          <div class="progress-fill"></div>
        </div>

        <div class="points-grid">
          <div class="points-card">
            <span>給付総額</span>
            <strong>${totalPoints.toLocaleString("ja-JP")} pt</strong>
          </div>

          <div class="points-card">
            <span>給付済み</span>
            <strong>${paidPoints.toLocaleString("ja-JP")} pt</strong>
          </div>

          <div class="points-card">
            <span>残り</span>
            <strong>${remainingPoints.toLocaleString("ja-JP")} pt</strong>
          </div>
        </div>
      </div>
    ` : `
      <div class="progress-title">会員資格</div>
      <div class="progress-box">
        ${escapeHtml(membershipText)}が優待として記録されています。
      </div>
    `}

    <div class="number">
      優待券番号<br>
      ${escapeHtml(couponNumber)}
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

/* ==================================================
   印刷画面クリア
================================================== */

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
    return "この優待には100株以上の保有が必要です。";
  }

  if (
    message.includes("stock_benefit_rules") ||
    message.includes("stock_benefit_installments") ||
    message.includes("stock_benefit_entitlements")
  ) {
    return "株主優待用テーブルが見つからないか、列名・権限が一致していません。Supabaseの優待用SQLを確認してください。";
  }

  if (message.includes("claim_stock_benefit")) {
    return "優待処理関数が見つからないか、実行権限がありません。Supabase SQLを確認してください。";
  }

  if (message.includes("stock_benefit_claims")) {
    return "株主優待の履歴テーブルが見つからないか、列名・権限が一致していません。";
  }

  if (message.includes("trade_stock")) {
    return "売買処理関数 trade_stock が見つからないか、実行権限がありません。";
  }

  if (message.includes("stock_point_savings")) {
    return "個人貯金テーブルが見つからないか、閲覧権限がありません。Supabaseの貯金用SQLを実行してください。";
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
