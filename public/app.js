/***************************************************
 * app.js — v2.1 (修正 HR 權限與側邊欄邏輯)
 ***************************************************/
console.log("app.js v2.1 loaded");

const API_BASE = window.location.origin;

// 將使用者輸入轉為純文字，避免被當成 HTML 執行
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// 將權限申請內容整理成一行文字
function permSummary(row) {
  const list = v => Array.isArray(v) ? v.join("、") : "";
  return [
    ["網路", list(row.network_perms)], ["Email", list(row.email_perms)],
    ["公用信箱", row.public_mailbox_reason], ["資料夾", list(row.folder_perms)],
    ["軟體", row.other_software]
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("；") || "無";
}

// DOM 元素參考
const formLoading = document.getElementById("formLoading");
const resignLoading = document.getElementById("resignLoading");
const resignForm = document.getElementById("resignForm");
const resignSalesCodeEl = document.getElementById("resignSalesCode");
const resignNameEl = document.getElementById("resignName");

const selects = {
  mailbox: document.getElementById("mailbox"),
  orgCategory: document.getElementById("orgCategory"),
  division: document.getElementById("division"),
  department: document.getElementById("department"),
  section: document.getElementById("section"),
};

/* ==================================================
   🚀 1. 系統初始化
   ================================================== */
document.addEventListener("DOMContentLoaded", async () => {
  try {
    const res = await fetch(`${API_BASE}/api/me`);
    const data = await res.json();

    if (!data.loggedIn) {
      window.location.href = "login.html";
      return;
    }

    const welcomeEl = document.getElementById("welcomeMsg");
    if (welcomeEl) welcomeEl.innerText = `(使用者: ${data.user.name} - ${data.user.role})`;
    
    // 初始化側邊欄
    initSidebar(data.user.role);

    // 根據角色決定預設首頁
    if (data.user.role === 'USER' || data.user.role === 'MANAGER') {
        const permBtn = document.querySelector("#permBtn");
        if(permBtn) switchPage('permPage', permBtn);
    } else {
        // HR 或 ADMIN 預設進入入職申請
        const joinBtn = document.querySelector("#joinBtn");
        if(joinBtn) switchPage('formPage', joinBtn);
    }

  } catch (e) {
    console.error("Auth Error", e);
    window.location.href = "login.html";
  }
  
  initLockState();
});

/* ==================================================
   🎨 2. 動態側邊欄 (修正 HR 與 ADMIN 的區別)
   ================================================== */
function initSidebar(role) {
  const sidebar = document.getElementById("sidebar");
  let html = "";

  // --- 區塊 1: 入職與離職 (HR 與 ADMIN 共有) ---
  if (role === 'HR' || role === 'ADMIN') {
    html += `
      <div class="sidebar-section">
        <div class="sidebar-title">人員管理作業</div>
        <button id="joinBtn" class="menu-btn" onclick="switchPage('formPage', this)">
          <img src="https://cdn-icons-png.flaticon.com/512/1250/1250617.png"> 新進帳號申請
        </button>
        <button class="menu-btn" onclick="switchPage('resignPage', this)">
          <img src="https://cdn-icons-png.flaticon.com/512/4021/4021663.png"> 離職帳號停用
        </button>
      </div>`;
  }

  // --- 區塊 2: 查詢功能 (HR 專用) ---
  // 💡 修改點：HR 只能看到查詢進度，不能進後台
  if (role === 'HR') {
    html += `
      <div class="sidebar-section">
        <div class="sidebar-title">查詢作業</div>
        <button class="menu-btn" onclick="switchPage('statusPage', this)">
          <img src="https://cdn-icons-png.flaticon.com/512/1243/1243565.png"> 申請進度查詢
        </button>
      </div>`;
  }

  // --- 區塊 3: 系統管理 (ADMIN 專用) ---
  // 💡 修改點：只有 ADMIN 可以看到審核後台按鈕
  if (role === 'ADMIN') {
    html += `
      <div class="sidebar-section">
        <div class="sidebar-title">系統管理</div>
        <button class="menu-btn" onclick="window.location.href='review.html'">
          <img src="https://cdn-icons-png.flaticon.com/512/2622/2622039.png"> 維運審核後台
        </button>
      </div>`;
  }

  // --- 區塊 4: 權限申請 (所有人) ---
  html += `
    <div class="sidebar-section">
      <div class="sidebar-title">權限管理</div>
      <button id="permBtn" class="menu-btn" onclick="switchPage('permPage', this)">
        <img src="https://cdn-icons-png.flaticon.com/512/3524/3524752.png"> 系統權限申請
      </button>
    </div>`;

  // --- 區塊 5: 主管簽核 (主管或 ADMIN) ---
  if (role === 'MANAGER' || role === 'ADMIN') {
    html += `
      <div class="sidebar-section">
        <div class="sidebar-title">主管專區</div>
        <button class="menu-btn" onclick="loadManagerPending(this)">
          <img src="https://cdn-icons-png.flaticon.com/512/1001/1001371.png"> 待簽核文件
        </button>
      </div>`;
  }

// 個人設定與登出 (修改版)
  html += `
    <div class="sidebar-section" style="margin-top:auto;">
      <button class="menu-btn" onclick="switchPage('passwordPage', this)">
        <img src="https://cdn-icons-png.flaticon.com/512/3064/3064155.png"> 修改密碼
      </button>
      <button class="menu-btn" onclick="logout()">
        <img src="https://cdn-icons-png.flaticon.com/512/1828/1828479.png"> 登出系統
      </button>
    </div>`;

  sidebar.innerHTML = html;
}
function switchPage(pageId, btnEl) {
  document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
  document.getElementById(pageId).classList.add("active");
  if(btnEl) {
    document.querySelectorAll(".menu-btn").forEach(b => b.classList.remove("active"));
    btnEl.classList.add("active");
  }
}

// 登出功能
async function logout() {
  await fetch(`${API_BASE}/api/logout`, { method: "POST" });
  window.location.href = "login.html";
}

/* ==================================================
   👔 3. 主管簽核功能
   ================================================== */
async function loadManagerPending(btn) {
  switchPage('managerPage', btn);
  const div = document.getElementById("managerList");
  div.innerHTML = "<p style='text-align:center;'>資料載入中...</p>";

  try {
    const res = await fetch(`${API_BASE}/api/manager/pending`);
    const list = await res.json();

    if (!list.length) {
      div.innerHTML = "<p style='text-align:center;color:#666;padding:20px;'>🎉 目前沒有待簽核的申請單。</p>";
      return;
    }

    let html = list.map(item => `
      <div style="border-bottom:1px solid #eee; padding:15px; display:flex; justify-content:space-between; align-items:center; background:#fff;">
        <div>
          <div style="font-weight:bold; color:#333; font-size:16px;">${esc(item.name)} <span style="font-size:12px; color:#888;">(${esc(item.salesCode)})</span></div>
          <div style="font-size:13px; color:#555; margin-top:5px;">申請權限：${esc(permSummary(item))}</div>
          <div style="font-size:13px; color:#555; margin-top:5px;">申請原因：${esc(item.folder_reason || '無')}</div>
          <div style="font-size:12px; color:#999; margin-top:2px;">申請時間：${new Date(item.createdAt).toLocaleString()}</div>
        </div>
        <div style="display:flex; gap:10px;">
          <button onclick="reviewPerm(${item.id}, 'approve')" style="background:#10b981; color:white; border:none; padding:8px 16px; border-radius:6px; cursor:pointer; font-weight:bold;">核准</button>
          <button onclick="reviewPerm(${item.id}, 'reject')" style="background:#ef4444; color:white; border:none; padding:8px 16px; border-radius:6px; cursor:pointer; font-weight:bold;">駁回</button>
        </div>
      </div>
    `).join("");
    
    div.innerHTML = html;

  } catch (e) {
    div.innerHTML = "<p style='color:red; text-align:center;'>載入失敗，請確認後端連線。</p>";
  }
}

async function reviewPerm(id, action) {
  const comment = prompt(action === 'approve' ? "確認核准？(可選填備註)" : "請輸入駁回原因(必填)：");
  if (comment === null) return; // 按取消
  if (action === 'reject' && !comment) return alert("駁回必須填寫原因！");

  const res = await fetch(`${API_BASE}/api/manager/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, action, comment })
  });
  
  const data = await res.json();
  alert(res.ok ? "處理完成！" : `❌ ${data.message}`);
  loadManagerPending(); // 重新整理列表
}

/* ==================================================
   🛠️ 4. 工具函式 (鎖定/解鎖/查重/自動填寫)
   ================================================== */
function lock(id) { selects[id].disabled = true; selects[id].classList.add("locked"); }
function unlock(id) { selects[id].disabled = false; selects[id].classList.remove("locked"); }
function resetSelect(id) { selects[id].innerHTML = `<option value="">請選擇</option>`; }

function initLockState() {
  if(!selects.mailbox) return;
  lock("mailbox"); lock("orgCategory"); lock("division"); lock("department"); lock("section");
}

/* ==================================================
   🛠️ [修改] Part 1: 輸入時限制 (只針對特定的業代欄位)
   說明：使用白名單陣列，確保不會誤鎖「姓名」等中文欄位
   ================================================== */
const restrictedFieldIds = [
  "salesCode",        // 新進申請 - 業代
  "supervisorCode",   // 新進申請 - 主管業代
  "resignSalesCode",  // 離職申請 - 業代
  "permSalesCode",    // 權限申請 - 業代
  "permSupervisor",   // 權限申請 - 主管業代
  "queryCodeCreate",  // 查詢 - 新進
  "queryCodeResign"   // 查詢 - 離職
];

restrictedFieldIds.forEach(id => {
  const el = document.getElementById(id);
  if (el) { // 確保該欄位存在於當前頁面
    el.addEventListener("input", (e) => {
      // 1. 去除所有非英數符號 (保留 A-Z, a-z, 0-9)
      // 中文、全形符號都會在這裡被清空
      let val = e.target.value.replace(/[^a-zA-Z0-9]/g, '');
      
      // 2. 強制轉大寫
      e.target.value = val.toUpperCase();
    });
  }
});

// 新進表單查重
document.getElementById("salesCode")?.addEventListener("blur", async () => {
  const code = document.getElementById("salesCode").value.trim();
  if (!code) return;
  try {
    // 呼叫新版查重 API (現在只查 request_create 表)
    // 註：這裡可以直接用 api/status/:code 判斷是否存在
    const res = await fetch(`${API_BASE}/api/status/${code}`);
    const data = await res.json();
    // active 由後端判斷：被退回或已離職者可以重新申請
    const exist = data.active;
    
    if (exist) {
      alert(`業代「${code}」已申請過，無法再次申請`);
      document.getElementById("salesCode").value = "";
      return;
    }
    autoDetectCompany();
  } catch (err) { console.error("查詢錯誤", err); }
});

// 自動判斷公司
function autoDetectCompany() {
  const salesCode = document.getElementById("salesCode").value.trim();
  if (!salesCode) return;
  const company = /^Z0/i.test(salesCode) ? "LAW" : "GIC";
  document.getElementById("company").value = company;
  triggerCompanyChange(); // 觸發連動
}

// 在 app.js 中取代原本的查詢邏輯

async function queryStatus(type) {
  let code, resultEl;
  
  // 根據類型取得對應的 input 和 顯示區塊
  if (type === 'create') {
    code = document.getElementById("queryCodeCreate").value.trim().toUpperCase();
    resultEl = document.getElementById("statusResultCreate");
  } else {
    code = document.getElementById("queryCodeResign").value.trim().toUpperCase();
    resultEl = document.getElementById("statusResultResign");
  }

  if (!code) return alert("請輸入業代");

  resultEl.innerHTML = "查詢中...";

  try {
    // 呼叫後端，並帶上 type 參數
    const res = await fetch(`${API_BASE}/api/status/${code}?type=${type}`);
    const data = await res.json();

    if (!data.exists || data.records.length === 0) {
      resultEl.innerHTML = `<div class="status-empty">查無資料</div>`;
      return;
    }

    // 渲染結果 (只會顯示該類型的資料)
    let html = "";
    data.records.forEach(r => {
      // 中文狀態轉換
      let statusText = r.status;
      let badgeClass = "";
      
      if(r.status === 'Pending') { statusText = "審核中"; badgeClass = "status-待審核"; }
      else if(r.status === 'Approved') { statusText = "審核通過 (等待建立)"; badgeClass = "status-已核准"; }
      else if(r.status === 'Completed') { statusText = "已完成"; badgeClass = "status-已建立帳號"; }
      else if(r.status === 'Rejected') { statusText = "已退回"; badgeClass = "status-退回"; }

      html += `
        <div class="status-record">
          <span class="status-chip ${badgeClass}">${statusText}</span>
          <div style="font-size:14px; margin-top:5px;">申請時間：${new Date(r.createdAt).toLocaleString()}</div>
          ${r.reject_reason ? `<div style="color:red; font-size:13px; margin-top:5px;">退回原因：${r.reject_reason}</div>` : ''}
          ${r.errorMsg ? `<div style="color:red; font-size:13px; margin-top:5px;">系統訊息：${r.errorMsg}</div>` : ''}
        </div>
      `;
    });
    resultEl.innerHTML = html;

  } catch (e) {
    console.error(e);
    resultEl.innerHTML = "查詢失敗";
  }
}

// 手動切換公司
document.getElementById("company")?.addEventListener("change", triggerCompanyChange);

function triggerCompanyChange() {
  const company = document.getElementById("company").value;
  resetSelect("orgCategory"); resetSelect("division"); resetSelect("department"); resetSelect("section");
  if (!company) { initLockState(); return; }
  unlock("mailbox"); lock("orgCategory"); lock("division"); lock("department"); lock("section");
}

// Mailbox -> 組織分類
selects.mailbox?.addEventListener("change", async () => {
  const company = document.getElementById("company").value;
  const mailbox = selects.mailbox.value;
  resetSelect("orgCategory"); resetSelect("division"); resetSelect("department"); resetSelect("section");
  if (!mailbox || !company) return;
  
  formLoading.classList.remove("hidden");
  try {
    const res = await fetch(`${API_BASE}/api/ou/orgCategories?company=${company}&mailbox=${mailbox}`);
    const data = await res.json();
    (data.items || []).forEach(v => selects.orgCategory.innerHTML += `<option value="${v}">${v}</option>`);
    unlock("orgCategory");
  } catch (err) { alert("載入失敗"); } finally { formLoading.classList.add("hidden"); }
});

// 組織分類 -> 處室 (Cascade Logic)
selects.orgCategory?.addEventListener("change", async () => {
  const vals = getCascadeValues();
  if(!vals) return;
  loadCascadeData("divisions", vals, "division");
});
// 處室 -> 部門
selects.division?.addEventListener("change", async () => {
  const vals = getCascadeValues();
  if(!vals) return;
  loadCascadeData("departments", vals, "department");
});
// 部門 -> 科室
selects.department?.addEventListener("change", async () => {
  const vals = getCascadeValues();
  if(!vals) return;
  loadCascadeData("sections", vals, "section");
});

function getCascadeValues() {
  const company = document.getElementById("company").value;
  const mailbox = selects.mailbox.value;
  const org = selects.orgCategory.value;
  const div = selects.division.value;
  const dept = selects.department.value;
  if (!company || !mailbox || !org) return null;
  return { company, mailbox, orgCategory: org, division: div, department: dept };
}

async function loadCascadeData(endpoint, params, targetId) {
  formLoading.classList.remove("hidden");
  resetSelect(targetId);
  // 重置下層
  if(targetId === 'division') { resetSelect("department"); resetSelect("section"); lock("department"); lock("section"); }
  if(targetId === 'department') { resetSelect("section"); lock("section"); }

  const qs = new URLSearchParams(params).toString();
  try {
    const res = await fetch(`${API_BASE}/api/ou/${endpoint}?${qs}`);
    const data = await res.json();
    (data.items || []).forEach(v => selects[targetId].innerHTML += `<option value="${v}">${v}</option>`);
    unlock(targetId);
  } catch (err) { alert("載入失敗"); } finally { formLoading.classList.add("hidden"); }
}

/* ==================================================
   🛡️ 5. AD 身分驗證 (守門員)
   ================================================== */
async function verifyADUser(salesCode, name) {
  try {
    const res = await fetch(`${API_BASE}/api/verify-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ salesCode, inputName: name })
    });
    const data = await res.json();
    return data; 
  } catch (err) { return { valid: false, message: "伺服器連線驗證失敗" }; }
}

/* ==================================================
   📝 6. 表單提交邏輯
   ================================================== */
// (A) 新進帳號申請 Submit (已加入邏輯檢查)
document.getElementById("adForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();

  // 1. 驗證下拉選單層級邏輯
  const section = selects.section.value;
  const department = selects.department.value;
  const division = selects.division.value;

  if (section && !department) return alert("選擇科室前需先選部門");
  if (department && !division) return alert("選擇部門前需先選處室");

  // 2. 驗證必填欄位
  const effectiveDateEl = document.getElementById("effectiveDate");
  const effectiveDateValue = effectiveDateEl ? effectiveDateEl.value : '';
  if (!effectiveDateValue) return alert("請填寫預計生效日期！");

  // 3. 取得業代與公司 (使用變數儲存)
  const salesCodeInput = document.getElementById("salesCode").value.trim();
  const companyInput = document.getElementById("company").value;

  // 🛡️ [新增] 嚴格規則檢查：業代格式與公司匹配
  const prefix = salesCodeInput.substring(0, 2); // 取得前兩碼

  // 規則一：Z0 開頭必須是 LAW
  if (prefix === "Z0" && companyInput !== "LAW") {
    alert(`❌ 規則錯誤：\n業代「${salesCodeInput}」以 Z0 開頭，公司必須選擇「LAW」！`);
    return; // 阻擋提交
  }

  // 規則二：ZZ 開頭必須是 GIC
  if (prefix === "ZZ" && companyInput !== "GIC") {
    alert(`❌ 規則錯誤：\n業代「${salesCodeInput}」以 ZZ 開頭，公司必須選擇「GIC」！`);
    return; // 阻擋提交
  }

  // 規則三：確保業代格式真的是英數 (雙重保險)
  if (!/^[A-Z0-9]+$/.test(salesCodeInput)) {
    alert("❌ 格式錯誤：業代只能包含英文與數字！");
    return;
  }
  
  // 4. 準備傳送資料 (Payload)
  const payload = {
    salesCode: salesCodeInput, // 直接使用檢查過的變數
    name: document.getElementById("name").value.trim(),
    company: companyInput,     // 直接使用檢查過的變數
    
    // 防呆：如果找不到 systemRole 元素，預設 USER
    systemRole: document.getElementById("systemRole") ? document.getElementById("systemRole").value : 'USER', 
    effectiveDate: effectiveDateValue, 

    mailbox: selects.mailbox.value,
    orgCategory: selects.orgCategory.value,
    division: division || "",
    department: department || "",
    section: section || "",
    supervisorCode: document.getElementById("supervisorCode").value.trim(),
    supervisorName: document.getElementById("supervisorName").value.trim()
  };

  formLoading.classList.remove("hidden");
  try {
    const res = await fetch(`${API_BASE}/api/submit`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    const data = await res.json();
    alert(data.message);
    if (data.status === "success") {
      document.getElementById("adForm").reset();
      initLockState();
    }
  } catch (err) { 
    alert("送出失敗"); 
  } finally { 
    formLoading.classList.add("hidden"); 
  }
});

// (B) 離職申請 (含 AD 姓名帶入 & 驗證)
resignSalesCodeEl?.addEventListener("blur", async () => {
  const code = resignSalesCodeEl.value.trim();
  if(!code) return;
  try {
    // 改用新版 status API 查詢
    const res = await fetch(`${API_BASE}/api/status/${code}`);
    const data = await res.json();
    
    // 從回傳紀錄中找名字 (優先找已完成建帳的)
    if (data.exists && data.records.length > 0) {
      // 假設後端 status API 有回傳 name 欄位 (server.js 需修改 SQL 加入 name 查詢)
      // 若後端 status API 沒回傳 name，這裡可能抓不到，建議後端 status API 加欄位
      // 暫時解法：假設 AD 驗證會幫忙檢查名字
    }
  } catch (e) {}
});

resignForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const salesCode = resignSalesCodeEl.value.trim();
  const name = resignNameEl.value.trim();
  const resignDate = document.getElementById("resignDate").value;
  const resignReason = document.getElementById("resignReason").value.trim();

  // 🛑 守門員：驗證 AD 帳號與姓名是否相符
  resignLoading.classList.remove("hidden");
  const check = await verifyADUser(salesCode, name);
  if (!check.valid) {
    resignLoading.classList.add("hidden");
    alert(`❌ 無法提交：${check.message}`);
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/resign/submit`, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ salesCode, name, resignDate, resignReason })
    });
    const data = await res.json();
    alert(data.message);
    if(res.ok) resignForm.reset();
  } catch(err) { alert("錯誤"); } finally { resignLoading.classList.add("hidden"); }
});

// (C) 權限申請 (含 AD 驗證 & 收集 Checkbox)
const permForm = document.getElementById("permForm");
if (permForm) {
  permForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = permForm.querySelector("button[type='submit']");
    const originalText = btn.innerText;

    const salesCode = document.getElementById("permSalesCode").value.trim();
    const name = document.getElementById("permName").value.trim();
    const supervisorCode = document.getElementById("permSupervisor").value.trim();
    
    if(!supervisorCode) return alert("直屬主管業代為必填！");

    // 🛑 守門員
    btn.innerText = "驗證身分中..."; btn.disabled = true;
    const check = await verifyADUser(salesCode, name);
    if (!check.valid) {
      btn.innerText = originalText; btn.disabled = false;
      alert(`❌ 無法提交：${check.message}`);
      return;
    }

    // 收集 checkbox
    const networks = Array.from(document.querySelectorAll('input[name="network"]:checked')).map(el => el.value);
    const emails = Array.from(document.querySelectorAll('input[name="email"]:checked')).map(el => el.value);
    const folders = Array.from(document.querySelectorAll('input[name="folder"]:checked')).map(el => el.value);

    const payload = {
      salesCode, name, supervisorCode,
      network: networks,
      email: emails,
      publicMailTarget: document.getElementById("publicMailTarget").value,
      folder: folders,
      otherFolder: document.getElementById("otherFolder").value,
      otherSoftware: document.getElementById("otherSoftware").value,
      reason: document.getElementById("permReason").value
    };

    try {
      const res = await fetch(`${API_BASE}/api/permissions/submit`, {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)
      });
      const data = await res.json();
      alert(data.message);
      if(res.ok) permForm.reset();
    } catch(err) { alert("錯誤"); } finally { 
      btn.innerText = originalText; btn.disabled = false; 
    }
  });
}

/* ==================================================
   🔐 7. 修改密碼邏輯
   ================================================== */
const passwordForm = document.getElementById("passwordForm");
if (passwordForm) {
  passwordForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const oldPassword = document.getElementById("oldPass").value;
    const newPassword = document.getElementById("newPass").value;
    const confirmPassword = document.getElementById("confirmPass").value;

    // 前端防呆檢查
    if (newPassword !== confirmPassword) {
      alert("❌ 新密碼與確認密碼不一致！");
      return;
    }
    if (newPassword.length < 4) {
      alert("❌ 為了安全，新密碼長度請至少 4 碼");
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldPassword, newPassword })
      });
      const data = await res.json();

      if (res.ok) {
        alert(data.message);
        passwordForm.reset(); // 清空表單
        // 選用：如果要強制重新登入，可以呼叫 logout()
      } else {
        alert(data.message); // 顯示錯誤訊息 (如舊密碼錯誤)
      }
    } catch (err) {
      console.error(err);
      alert("連線錯誤，請稍後再試");
    }
  });
}