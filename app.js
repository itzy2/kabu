/* STOCK POINT - Rakuten Securities inspired original UI */
const SUPABASE_URL = "https://qwswjasrorhstzueixcr.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_WarHJF6XeJEaAqhmu9djFA_puVUA4Br";
const INITIAL_POINTS = 10000;
const REFRESH_INTERVAL = 30000;

let db=null,currentUser=null,currentProfile=null,stockList=[],holdingList=[],profileList=[],transactionList=[];
let refreshTimer=null,isLoading=false,stockPriceChart=null,sp30Chart=null,chartRequest=0;

const $=id=>document.getElementById(id);
const yen=value=>`${Number(value||0).toLocaleString("ja-JP")} pt`;
const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function setMessage(id,message,success=false){const el=$(id);if(!el)return;el.textContent=message;el.classList.toggle("success",success);}
function showGlobalMessage(message,warning=false){const el=$("global-message");if(!el)return;el.textContent=message;el.classList.remove("hidden","warning");if(warning)el.classList.add("warning");setTimeout(()=>el.classList.add("hidden"),6000);}
function setLoggedInView(value){$("auth-panel")?.classList.toggle("hidden",value);$("app-panel")?.classList.toggle("hidden",!value);$("refresh-btn")?.classList.toggle("hidden",!value);$("logout-btn")?.classList.toggle("hidden",!value);}
function selectedSide(){return document.querySelector('input[name="side"]:checked')?.value||"buy";}
function selectedStock(){return stockList.find(s=>String(s.id)===String($("trade-stock")?.value));}
function myHoldings(){return holdingList.filter(h=>String(h.user_id)===String(currentUser?.id));}

async function initializeApp(){
  if(!$("login-form")){console.error("login-form not found");return;}
  if(!window.supabase?.createClient){setMessage("login-message","Supabaseライブラリを読み込めません。");return;}
  db=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
  $("login-form").addEventListener("submit",handleLogin);
  $("logout-btn")?.addEventListener("click",handleLogout);
  $("refresh-btn")?.addEventListener("click",()=>refreshDashboard(true));
  $("trade-form")?.addEventListener("submit",handleTrade);
  $("trade-stock")?.addEventListener("change",updateEstimate);
  $("quantity")?.addEventListener("input",updateEstimate);
  document.querySelectorAll('input[name="side"]').forEach(el=>el.addEventListener("change",updateEstimate));
  try{const {data,error}=await db.auth.getSession();if(error)throw error;if(data.session)await handleSession(data.session);}
  catch(e){console.error(e);setMessage("login-message",friendlyError(e,"ログイン状態を確認できませんでした。"));}
  db.auth.onAuthStateChange((_event,session)=>setTimeout(()=>handleSession(session),0));
}

async function handleLogin(event){
  event.preventDefault();const email=$("email")?.value.trim(),password=$("password")?.value;
  if(!email||!password){setMessage("login-message","メールアドレスとパスワードを入力してください。");return;}
  const button=$("login-form").querySelector('button[type="submit"]');button.disabled=true;button.textContent="ログイン中…";setMessage("login-message","");
  try{const {data,error}=await db.auth.signInWithPassword({email,password});if(error)throw error;await handleSession(data.session);}
  catch(e){console.error(e);setMessage("login-message",friendlyError(e,"ログインできませんでした。"));}
  finally{button.disabled=false;button.textContent="ログイン";}
}
async function handleLogout(){
  if(!db)return;const button=$("logout-btn");if(button)button.disabled=true;
  try{const {error}=await db.auth.signOut();if(error)throw error;clearInterval(refreshTimer);refreshTimer=null;currentUser=null;currentProfile=null;clearDashboard();setLoggedInView(false);setMessage("login-message","ログアウトしました。",true);}
  catch(e){showGlobalMessage(friendlyError(e,"ログアウトできませんでした。"),true);}
  finally{if(button)button.disabled=false;}
}
async function handleSession(session){
  if(!session?.user){currentUser=null;currentProfile=null;clearInterval(refreshTimer);refreshTimer=null;setLoggedInView(false);return;}
  if(currentUser?.id===session.user.id&&currentProfile){setLoggedInView(true);return;}
  currentUser=session.user;setLoggedInView(true);if($("whoami"))$("whoami").textContent="プロフィール確認中…";
  try{
    const {data,error}=await db.from("profiles").select("id,display_name,role,points").eq("id",currentUser.id).maybeSingle();
    if(error)throw error;if(!data)throw new Error("プロフィールが見つかりません。");
    currentProfile=data;
    const admin=data.role==="admin";
    $("whoami").textContent=`${data.display_name||"ユーザー"}（${admin?"管理者":"一般ユーザー"}）`;
    $("history-title").textContent=admin?"全利用者の取引履歴":"自分の取引履歴";
    $("history-user-heading").classList.toggle("hidden",!admin);
    $("admin-note")?.classList.toggle("hidden",!admin);
    $("admin-index-card")?.classList.toggle("hidden",!admin);
    await refreshDashboard();
    clearInterval(refreshTimer);refreshTimer=setInterval(()=>refreshDashboard(),REFRESH_INTERVAL);
  }catch(e){console.error(e);showGlobalMessage(friendlyError(e,"プロフィールを読み込めませんでした。"),true);}
}
function clearDashboard(){
  stockList=[];holdingList=[];profileList=[];transactionList=[];
  ["stocks-body","holdings-body","history-body"].forEach(id=>{if($(id))$(id).innerHTML='<tr><td class="empty">ログインしてください。</td></tr>';});
  ["cash-value","holdings-value","total-value","profit-value"].forEach(id=>{if($(id))$(id).textContent="—";});
  if(stockPriceChart){stockPriceChart.destroy();stockPriceChart=null;}if(sp30Chart){sp30Chart.destroy();sp30Chart=null;}
}

async function refreshDashboard(showNotice=false){
  if(!db||!currentUser||isLoading)return;isLoading=true;if($("refresh-btn"))$("refresh-btn").disabled=true;
  try{
    await Promise.all([loadStocks(),loadHoldings(),loadTransactions()]);
    await loadProfilesIfAdmin();
    renderDashboard();
    if(currentProfile?.role==="admin")await loadSP30();
    $("last-updated").textContent=`更新 ${new Date().toLocaleTimeString("ja-JP")}`;
    if(showNotice)showGlobalMessage("マーケット情報を更新しました。");
  }catch(e){console.error("refresh",e);showGlobalMessage(friendlyError(e,"データを読み込めませんでした。"),true);}
  finally{isLoading=false;if($("refresh-btn"))$("refresh-btn").disabled=false;}
}
async function loadStocks(){const {data,error}=await db.from("stocks").select("id,name,price,previous_price,updated_at").order("id");if(error)throw error;stockList=data||[];}
async function loadHoldings(){const {data,error}=await db.from("holdings").select("user_id,stock_id,quantity");if(error)throw error;holdingList=data||[];}
async function loadProfilesIfAdmin(){
  if(currentProfile?.role!=="admin"){profileList=[currentProfile];return;}
  const {data,error}=await db.from("profiles").select("id,display_name,role,points");if(error)throw error;profileList=data||[];
}
async function loadTransactions(){
  let q=db.from("transactions").select("id,user_id,stock_id,side,quantity,price,total,created_at").order("created_at",{ascending:false}).limit(100);
  if(currentProfile?.role!=="admin")q=q.eq("user_id",currentUser.id);
  const {data,error}=await q;if(error)throw error;transactionList=data||[];
}
function renderDashboard(){
  if(!currentProfile)return;
  const byId=Object.fromEntries(stockList.map(s=>[String(s.id),s]));
  const mine=myHoldings();
  const value=mine.reduce((sum,h)=>sum+(Number(byId[String(h.stock_id)]?.price)||0)*Number(h.quantity||0),0);
  const cash=Number(currentProfile.points||0),total=cash+value,profit=total-INITIAL_POINTS;
  $("cash-value").textContent=yen(cash);$("holdings-value").textContent=yen(value);$("total-value").textContent=yen(total);
  $("profit-value").textContent=`${profit>0?"+":""}${yen(profit)}`;$("profit-value").classList.toggle("positive",profit>0);$("profit-value").classList.toggle("negative",profit<0);
  renderStocks(mine);renderStockSelect();renderHoldings(mine,byId);renderHistory(byId);updateEstimate();
}
function renderStocks(mine){
  const body=$("stocks-body");if(!stockList.length){body.innerHTML='<tr><td colspan="5" class="empty">銘柄データがありません。</td></tr>';return;}
  const map=Object.fromEntries(mine.map(h=>[String(h.stock_id),Number(h.quantity)]));
  body.innerHTML=stockList.map(s=>{
    const p=Number(s.price),prev=Number(s.previous_price),diff=p-prev,pct=prev?(diff/prev*100):0;
    const cls=diff>0?"change-up":diff<0?"change-down":"change-flat";
    const diffText=`${diff>0?"+":""}${diff.toLocaleString("ja-JP")} pt`;
    return `<tr><td class="stock-name">${escapeHtml(s.name)}<span class="stock-code">${escapeHtml(s.id)}</span></td><td class="num price">${yen(p)}</td><td class="${cls}">${diffText}<span class="stock-code">${pct>0?"+":""}${pct.toFixed(2)}%</span></td><td class="num">${(map[String(s.id)]||0).toLocaleString("ja-JP")} 株</td><td><div class="table-action"><button class="buy-shortcut" data-side="buy" data-stock="${escapeHtml(s.id)}">買い</button><button class="sell-shortcut" data-side="sell" data-stock="${escapeHtml(s.id)}">売り</button></div></td></tr>`;
  }).join("");
  body.querySelectorAll("button[data-stock]").forEach(btn=>btn.addEventListener("click",()=>{
    $("trade-stock").value=btn.dataset.stock;const radio=document.querySelector(`input[name="side"][value="${btn.dataset.side}"]`);if(radio)radio.checked=true;updateEstimate();$("trade-form").scrollIntoView({behavior:"smooth",block:"center"});
  }));
  $("stock-count").textContent=`${stockList.length} 銘柄`;
}
function renderStockSelect(){
  const select=$("trade-stock"),old=select.value;
  select.innerHTML=stockList.map(s=>`<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}（${yen(s.price)}）</option>`).join("");
  if(stockList.some(s=>String(s.id)===old))select.value=old;
}
function renderHoldings(mine,byId){
  const body=$("holdings-body"),items=mine.filter(h=>Number(h.quantity)>0);
  if(!items.length){body.innerHTML='<tr><td colspan="4" class="empty">保有銘柄はありません。</td></tr>';return;}
  body.innerHTML=items.map(h=>{const s=byId[String(h.stock_id)];if(!s)return "";return `<tr><td class="stock-name">${escapeHtml(s.name)}<span class="stock-code">${escapeHtml(s.id)}</span></td><td class="num">${Number(h.quantity).toLocaleString("ja-JP")} 株</td><td class="num">${yen(s.price)}</td><td class="num price">${yen(Number(s.price)*Number(h.quantity))}</td></tr>`;}).join("");
}
function renderHistory(byId){
  const body=$("history-body");if(!transactionList.length){body.innerHTML='<tr><td colspan="7" class="empty">取引履歴はありません。</td></tr>';return;}
  const profiles=Object.fromEntries(profileList.map(p=>[String(p.id),p]));
  body.innerHTML=transactionList.map(t=>{
    const d=new Date(t.created_at),date=Number.isNaN(d.getTime())?"日時不明":d.toLocaleString("ja-JP");
    const admin=currentProfile?.role==="admin",buy=t.side==="buy";
    return `<tr><td>${escapeHtml(date)}</td>${admin?`<td>${escapeHtml(profiles[String(t.user_id)]?.display_name||"ユーザー")}</td>`:""}<td>${escapeHtml(byId[String(t.stock_id)]?.name||t.stock_id)}</td><td class="${buy?"change-up":"change-down"}">${buy?"買付":"売却"}</td><td class="num">${Number(t.quantity).toLocaleString("ja-JP")} 株</td><td class="num">${yen(t.price)}</td><td class="num price">${yen(t.total)}</td></tr>`;
  }).join("");
}
function updateEstimate(){
  const s=selectedStock(),qty=Number($("quantity")?.value||0);
  $("estimate").textContent=(!s||!Number.isInteger(qty)||qty<1)?"—":yen(Number(s.price)*qty);
}
async function handleTrade(event){
  event.preventDefault();if(!db||!currentUser||!currentProfile){setMessage("trade-message","ログインしてください。");return;}
  const stockId=$("trade-stock").value,side=selectedSide(),qty=Number($("quantity").value),s=stockList.find(x=>String(x.id)===String(stockId));
  if(!s){setMessage("trade-message","銘柄を選択してください。");return;}
  if(!Number.isInteger(qty)||qty<1||qty>100000){setMessage("trade-message","株数は1〜100,000株の整数で入力してください。");return;}
  const total=Number(s.price)*qty;
  if(side==="buy"&&total>Number(currentProfile.points)){setMessage("trade-message","ポイントが不足しています。");return;}
  if(side==="sell"){
    try{const {data,error}=await db.from("holdings").select("quantity").eq("user_id",currentUser.id).eq("stock_id",stockId).maybeSingle();if(error)throw error;const held=Number(data?.quantity||0);if(held<qty){setMessage("trade-message",`保有株数は${held.toLocaleString("ja-JP")}株です。`);return;}}
    catch(e){setMessage("trade-message",friendlyError(e,"保有株数を確認できませんでした。"));return;}
  }
  if(!confirm(`${s.name}\n${side==="buy"?"買付":"売却"}：${qty.toLocaleString("ja-JP")}株\n概算金額：${yen(total)}\n\n注文を確定しますか？`))return;
  const btn=$("trade-submit");btn.disabled=true;btn.textContent="注文処理中…";setMessage("trade-message","");
  try{
    const {data,error}=await db.rpc("trade_stock",{p_stock_id:stockId,p_side:side,p_quantity:qty});if(error)throw error;
    if(!data?.success)throw new Error(data?.message||"注文結果を確認できませんでした。");
    setMessage("trade-message",`${side==="buy"?"買付":"売却"}が完了しました。約定金額：${yen(data.total??total)}`,true);
    await refreshDashboard();
  }catch(e){console.error("trade",e);setMessage("trade-message",friendlyError(e,"注文に失敗しました。"));}
  finally{btn.disabled=false;btn.textContent="注文を確定";}
}

function chartDate(value){const d=new Date(value);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(d);}
async function loadStockChart(){
  if(!db||!currentUser)return;const select=$("stock-chart-select"),stockId=select?.value;if(!stockId)return;
  if(typeof Chart!=="function"){$("stock-chart-message").textContent="チャートライブラリを読み込めません。";return;}
  const id=++chartRequest,s=stockList.find(x=>String(x.id)===String(stockId));if(!s)return;
  $("stock-chart-message").textContent=`${s.name} の履歴を取得中…`;
  try{
    const {data,error}=await db.from("stock_price_history").select("price,recorded_at").eq("stock_id",stockId).order("recorded_at",{ascending:false}).limit(200);if(error)throw error;if(id!==chartRequest)return;
    const rows=(data||[]).reverse();if(!rows.length){if(stockPriceChart){stockPriceChart.destroy();stockPriceChart=null;}$("stock-chart-message").textContent="株価履歴がまだありません。";return;}
    const labels=rows.map(x=>chartDate(x.recorded_at)),values=rows.map(x=>Number(x.price)),ctx=$("stock-price-chart");
    if(stockPriceChart){stockPriceChart.data.labels=labels;stockPriceChart.data.datasets[0].label=`${s.name}（pt）`;stockPriceChart.data.datasets[0].data=values;stockPriceChart.update("none");}
    else stockPriceChart=new Chart(ctx,{type:"line",data:{labels,datasets:[{label:`${s.name}（pt）`,data:values,borderColor:"#c92335",backgroundColor:"rgba(201,35,53,.08)",borderWidth:2,pointRadius:0,pointHoverRadius:4,fill:true,tension:.18}]},options:chartOptions("株価（pt）")});
    $("stock-chart-message").textContent=`${s.name}：最新${rows.length}件を表示中`;$("stock-chart-updated").textContent=`最新履歴：${chartDate(rows[rows.length-1].recorded_at)}`;
  }catch(e){console.error("stock chart",e);if(id===chartRequest)$("stock-chart-message").textContent="株価履歴を取得できません。テーブル権限・列名を確認してください。";}
}
function chartOptions(axisTitle){return {responsive:true,maintainAspectRatio:false,animation:false,interaction:{intersect:false,mode:"index"},plugins:{legend:{display:false}},scales:{x:{ticks:{maxTicksLimit:7,maxRotation:0},grid:{display:false}},y:{beginAtZero:false,title:{display:true,text:axisTitle},grid:{color:"#edf0f3"}}}};}
function setupStockChartSelect(){
  const el=$("stock-chart-select"),old=el.value;el.innerHTML=stockList.map(s=>`<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("");if(stockList.some(s=>String(s.id)===old))el.value=old;el.onchange=loadStockChart;if(el.value)loadStockChart();
}
async function loadSP30(){
  try{
    const {data:idx,error}=await db.from("market_indices").select("id,name,current_value,base_value,updated_at").eq("id","SP30").maybeSingle();if(error)throw error;
    if(!idx){$("sp30-value").textContent="未設定";$("sp30-change").textContent="SP30指数データがありません";return;}
    const value=Number(idx.current_value),base=Number(idx.base_value||1000),pct=base?(value/base-1)*100:0;
    $("sp30-value").textContent=value.toLocaleString("ja-JP",{minimumFractionDigits:2,maximumFractionDigits:2});
    $("sp30-change").textContent=`基準比 ${pct>0?"+":""}${pct.toFixed(2)}%`; $("sp30-change").className=pct>0?"change-up":pct<0?"change-down":"change-flat";
    const {data:hist,error:histError}=await db.from("market_index_history").select("value,recorded_at").eq("index_id","SP30").order("recorded_at",{ascending:false}).limit(100);if(histError)throw histError;
    const rows=(hist||[]).reverse();if(!rows.length)return;
    const labels=rows.map(x=>chartDate(x.recorded_at)),values=rows.map(x=>Number(x.value));
    if(sp30Chart){sp30Chart.data.labels=labels;sp30Chart.data.datasets[0].data=values;sp30Chart.update("none");}
    else sp30Chart=new Chart($("sp30-chart"),{type:"line",data:{labels,datasets:[{data:values,borderColor:"#c92335",backgroundColor:"rgba(201,35,53,.08)",fill:true,borderWidth:2,pointRadius:0,tension:.18}]},options:chartOptions("SP30")});
  }catch(e){console.error("SP30",e);$("sp30-change").textContent="指数を取得できません。テーブル権限・列名を確認してください。";}
}
function friendlyError(error,fallback){
  const m=String(error?.message||"");
  if(m.includes("Invalid login credentials"))return "メールアドレスまたはパスワードが違います。";
  if(m.includes("Email not confirmed"))return "メールアドレスの確認が必要です。";
  if(m.includes("ポイントが不足"))return "ポイントが不足しています。";
  if(m.includes("保有株数が不足"))return "売却する株数が保有株数を超えています。";
  if(m.includes("trade_stock"))return "売買処理関数 trade_stock が見つからないか、実行権限がありません。";
  if(m.includes("does not exist")||m.includes("relation"))return "必要なデータベースのテーブルまたは列が見つかりません。";
  if(m.includes("permission denied")||m.includes("row-level security")||m.includes("violates row-level security"))return "Supabaseのテーブル権限（RLS）を確認してください。";
  if(m.includes("Failed to fetch")||m.includes("NetworkError"))return "Supabaseに接続できません。URLとネットワークを確認してください。";
  return m||fallback;
}
document.addEventListener("DOMContentLoaded",initializeApp);

/* refresh後に銘柄チャートの選択肢も最新化 */
const _renderDashboard=renderDashboard;
renderDashboard=function(){_renderDashboard();setupStockChartSelect();};
