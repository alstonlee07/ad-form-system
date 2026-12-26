/***************************************************
 * server.js — v2.0 狀態機架構版 (State Machine)
 * 對應資料庫：request_create, request_resign, request_permission
 ***************************************************/
require("dotenv").config();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const xlsx = require("xlsx");
const path = require("path");
const mysql = require("mysql2");
const { spawn } = require("child_process");
const session = require("express-session");
const bcrypt = require("bcrypt");

const app = express();
app.use(cors());
app.use(bodyParser.json());
// 讓 server 可以直接提供網頁 (解決跨域 Cookie 問題)
app.use(express.static(path.join(__dirname, 'public')));

// 1. Session 設定
app.use(session({
  secret: process.env.SESSION_SECRET, // [Modified]
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 8 * 60 * 60 * 1000 }
}));

// 2. 資料庫連線
const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS, // [Modified] 
  database: process.env.DB_NAME,
  dateStrings: ['DATE'], // DATE 欄位保持 'YYYY-MM-DD' 字串，避免時區偏移，也讓 Python 能解析
});

// Python 執行路徑 (建帳、停用、排程共用)
const PYTHON_EXEC = process.env.PYTHON_PATH || "python";

// 初始密碼前綴 (不可寫死在程式碼中)
const { INIT_PASS_PREFIX_ALPHA, INIT_PASS_PREFIX_NUM } = process.env;
if (!INIT_PASS_PREFIX_ALPHA || !INIT_PASS_PREFIX_NUM || !process.env.SESSION_SECRET) {
  console.error("❌ 請在 .env 設定 SESSION_SECRET、INIT_PASS_PREFIX_ALPHA 與 INIT_PASS_PREFIX_NUM");
  process.exit(1);
}

// 業代格式：2~20 碼英數 (AD sAMAccountName 上限 20 碼)
const SALES_CODE_RE = /^[A-Za-z0-9]{2,20}$/;
function isValidSalesCode(code) {
  return typeof code === "string" && SALES_CODE_RE.test(code);
}

// 業代比對不分大小寫 (與資料庫、AD 一致)
function sameCode(a, b) {
  return String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();
}

// 核對權限申請的簽核主管，回傳錯誤訊息 (空字串代表通過)
// 1. 不可指定自己
// 2. 建檔主管仍可簽核時，必須由該主管簽核
// 3. 建檔主管不存在或已離職時，可改由其他具簽核權限的主管處理
function checkSupervisor(salesCode, supervisorCode, callback) {
  if (sameCode(salesCode, supervisorCode)) return callback(null, "不可指定自己為簽核主管");

  db.query(`
    SELECT c.supervisorCode,
      EXISTS (SELECT 1 FROM web_users w WHERE w.username = c.supervisorCode AND w.role IN ('MANAGER', 'ADMIN')) AS recordedActive,
      EXISTS (SELECT 1 FROM web_users w WHERE w.username = ? AND w.role IN ('MANAGER', 'ADMIN')) AS chosenActive
    FROM request_create c
    WHERE c.salesCode = ? AND c.status = 'Completed'
    ORDER BY c.id DESC LIMIT 1
  `, [supervisorCode, salesCode], (err, rows) => {
    if (err) return callback(err);
    if (rows.length === 0) return callback(null, "找不到申請人帳號或尚未建檔");

    const { supervisorCode: recorded, recordedActive, chosenActive } = rows[0];
    if (recordedActive && !sameCode(recorded, salesCode) && !sameCode(recorded, supervisorCode)) {
      return callback(null, "主管業代與建檔資料不符");
    }
    callback(null, chosenActive ? "" : "指定的主管沒有簽核權限");
  });
}

// 收集 Python 輸出 (含 stderr)；找不到 Python 時也不會讓伺服器當機
function collectOutput(python, append) {
  python.stdout.setEncoding("utf8");
  python.stderr.setEncoding("utf8");
  python.stdout.on("data", append);
  python.stderr.on("data", append);
  python.on("error", e => append(`❌ 無法執行 Python: ${e.message}\n`));
}

// 取出 Python 成功執行但仍需人工處理的警告
function getWarnings(output) {
  return output.split(/\r?\n/).filter(line => line.startsWith("⚠️"));
}

// 3. Middleware (守門員)
function requireLogin(req, res, next) {
  if (req.session.user) next();
  else res.status(401).json({ message: "未登入，請重新登入" });
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ message: "未登入" });
    const r = req.session.user.role;
    // ADMIN 擁有最高權限
    if (r === 'ADMIN' || allowedRoles.includes(r)) next();
    else res.status(403).json({ message: "權限不足" });
  };
}

// 4. OU 快取載入
let OU_CACHE = [];
function initOUCache() {
  try {
    const wb = xlsx.readFile(path.join(__dirname, "OU_Master.xlsx"));
    OU_CACHE = xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]).filter(r => r["公司"]);
    console.log(`✅ OU Cache Loaded: ${OU_CACHE.length} items`);
  } catch (e) { console.error("❌ OU Load Error:", e.message); }
}
initOUCache();

function getLevelCond(company, mailbox) {
  if (company === "GIC") return mailbox === "是" ? "GeneralStaff" : "GeneralStaff(no-email)";
  if (company === "LAW") return mailbox === "是" ? "Staff" : "Staff(no-email)";
  return null;
}
/* ==================================================
   🏢 OU 組織連動 API (補上的部分)
   ================================================== */

// 1. 取得組織分類 (根據 Company + Mailbox 篩選)
app.get("/api/ou/orgCategories", requireRole('HR'), (req, res) => {
  const { company, mailbox } = req.query;
  // 計算對應的層級名稱 (邏輯需與 getLevelCond 一致)
  const levelTarget = getLevelCond(company, mailbox);
  
  if (!levelTarget) return res.json({ items: [] });

  // 篩選並取唯一值
  const items = [...new Set(
    OU_CACHE
      .filter(r => r["公司"] === company && r["層級"] === levelTarget)
      .map(r => r["組織分類"])
      .filter(Boolean) // 去除空值
  )];
  res.json({ items });
});

// 2. 取得處室 (Divisions)
app.get("/api/ou/divisions", requireRole('HR'), (req, res) => {
  const { company, mailbox, orgCategory } = req.query;
  const levelTarget = getLevelCond(company, mailbox);

  const items = [...new Set(
    OU_CACHE
      .filter(r => 
        r["公司"] === company && 
        r["層級"] === levelTarget && 
        r["組織分類"] === orgCategory
      )
      .map(r => r["處室"])
      .filter(Boolean)
  )];
  res.json({ items });
});

// 3. 取得部門 (Departments)
app.get("/api/ou/departments", requireRole('HR'), (req, res) => {
  const { company, mailbox, orgCategory, division } = req.query;
  const levelTarget = getLevelCond(company, mailbox);

  const items = [...new Set(
    OU_CACHE
      .filter(r => 
        r["公司"] === company && 
        r["層級"] === levelTarget && 
        r["組織分類"] === orgCategory && 
        r["處室"] === division
      )
      .map(r => r["部門"])
      .filter(Boolean)
  )];
  res.json({ items });
});

// 4. 取得科室 (Sections)
app.get("/api/ou/sections", requireRole('HR'), (req, res) => {
  const { company, mailbox, orgCategory, division, department } = req.query;
  const levelTarget = getLevelCond(company, mailbox);

  const items = [...new Set(
    OU_CACHE
      .filter(r => 
        r["公司"] === company && 
        r["層級"] === levelTarget && 
        r["組織分類"] === orgCategory && 
        r["處室"] === division && 
        r["部門"] === department
      )
      .map(r => r["科室"])
      .filter(Boolean)
  )];
  res.json({ items });
});

/* ==================================================
   🟢 流程一：新進帳號 (request_create)
   ================================================== */

// 仍有效的入職申請 (用於查重)
const ACTIVE_CREATE_SQL = `
  SELECT c.id FROM request_create c
  WHERE c.salesCode=? AND c.status != 'Rejected'
    AND NOT (c.status = 'Completed' AND EXISTS (
      SELECT 1 FROM request_resign r
      WHERE r.salesCode = c.salesCode AND r.status = 'Completed' AND r.completedAt >= c.completedAt
    ))
`;

// 1. 提交申請 (HR)
app.post("/api/submit", requireRole('HR'), (req, res) => {
  const {
    salesCode, name, company, systemRole, mailbox,
    orgCategory, division, department, section,
    supervisorCode, supervisorName, effectiveDate // 🔥 新增：生效日期
  } = req.body;
  
  const submitter = req.session.user.name;

  if (!isValidSalesCode(salesCode)) {
    return res.status(400).json({message: "業代格式錯誤：只能是 2~20 碼英文與數字"});
  }
  if (sameCode(salesCode, supervisorCode)) {
    return res.status(400).json({message: "主管不可為申請人本人"});
  }
  // 不可透過申請單取得 ADMIN 權限
  if (systemRole && !['USER', 'MANAGER', 'HR'].includes(systemRole)) {
    return res.status(400).json({message: "不允許的系統身分"});
  }

  // 在查重 (db.query) 之前加入：
  if (salesCode.startsWith("Z0") && company !== "LAW") {
    return res.status(400).json({message: "資料異常：Z0 業代必須對應 LAW"});
  }
  if (salesCode.startsWith("ZZ") && company !== "GIC") {
    return res.status(400).json({message: "資料異常：ZZ 業代必須對應 GIC"});
  }
  
  // 查重：排除「被退回 (Rejected)」與「建帳後已完成離職」的紀錄，這兩種可以重新申請
  db.query(ACTIVE_CREATE_SQL, [salesCode], (err, rows) => {
    if (err) return res.status(500).json({message: "資料庫查詢錯誤"});
    if (rows.length > 0) return res.json({status: "duplicate", message: "此業代已在流程中或已建立"});

    // OU 計算
    const levelCond = getLevelCond(company, mailbox);
    const matched = OU_CACHE.find(r => 
      r["公司"] === company && r["層級"] === levelCond &&
      (!orgCategory || r["組織分類"] === orgCategory) &&
      (!division || r["處室"] === division) &&
      (!department || r["部門"] === department) &&
      (!section || r["科室"] === section)
    );
    const ouPath = matched ? matched["OU路徑"] : "❌ Unknown OU";

    // 寫入 DB (Status 預設為 Pending)
    const sql = `
      INSERT INTO request_create 
      (salesCode, name, company, system_role, mailbox, orgCategory, division, department, section,
       supervisorCode, supervisorName, levelCond, ouPath, effectiveDate, status, submitter, submitterCode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `;
    const values = [
      salesCode, name, company, systemRole || 'USER', mailbox, 
      orgCategory, division || '', department || '', section || '', 
      supervisorCode, supervisorName, levelCond, ouPath, effectiveDate, submitter, req.session.user.username
    ];

    db.query(sql, values, (err) => {
      if (err) { console.error(err); return res.status(500).json({message: "寫入失敗"}); }
      res.json({status: "success", message: "新進申請已送出"});
    });
  });
});

// 2. 通用審核 API (核准/退回) - 適用新進 & 離職
// 前端需傳入 category: 'create' 或 'resign'
app.post("/api/updateStatus", requireRole('ADMIN'), (req, res) => {
  const { id, action, reason, category } = req.body; 
  
  let table = "";
  if (category === 'create') table = "request_create";
  else if (category === 'resign') table = "request_resign";
  else return res.status(400).json({message: "未知類別"});

  const newStatus = (action === 'approve') ? 'Approved' : 'Rejected';
  
  // 🔥 重點：只更新狀態，不搬移資料；提交者不可審核自己送出的申請
  const sql = `UPDATE ${table} SET status=?, reject_reason=? WHERE id=? AND status='Pending' AND NOT (submitterCode <=> ?)`;
  
  db.query(sql, [newStatus, reason || null, id, req.session.user.username], (err, result) => {
    if (err) return res.status(500).json({message: "更新狀態失敗"});
    if (result.affectedRows === 0) return res.status(409).json({message: "此申請不存在、已審核過，或由您本人提交"});
    res.json({ message: action === 'approve' ? "已核准" : "已退回" });
  });
});

// 3. 執行建帳 (Python) -> 更新狀態為 Completed
app.post("/api/createADUser/:id", requireRole('ADMIN'), (req, res) => {
  const id = req.params.id;
  const operator = req.session.user.display_name || req.session.user.username;

  db.query("SELECT * FROM request_create WHERE id=?", [id], (err, rows) => {
    if (err) return res.status(500).json({message: "資料庫查詢錯誤"});
    if (!rows.length) return res.status(404).json({message: "無資料"});
    const row = rows[0];
    if (row.status !== 'Approved') return res.status(409).json({message: "此申請尚未核准或已處理"});

    // 密碼邏輯
    const password = row.salesCode[1].match(/[A-Z]/) ? `${INIT_PASS_PREFIX_ALPHA}${row.salesCode.slice(-4)}` : `${INIT_PASS_PREFIX_NUM}${row.salesCode.slice(-5)}`;
    const createdDate = new Date().toISOString().split("T")[0];

    // Python 路徑 (請確認路徑正確)
    const pyPath = PYTHON_EXEC; 
    const script = path.join(__dirname, "create_users_all.py");
    
    // 參數順序必須對應 Python 腳本
    const args = [
      "-u", script, 
      row.salesCode, row.name, row.company, row.mailbox, row.ouPath, 
      password, createdDate, row.supervisorCode || "", row.supervisorName || ""
    ];

    const python = spawn(pyPath, args);
    let output = "";
    collectOutput(python, d => output += d);

    python.on("close", (code) => {
      // 失敗：只記錄錯誤訊息，狀態不變 (或可設為 Failed)
      if (code !== 0) {
        db.query("UPDATE request_create SET errorMsg=? WHERE id=?", [output, id]);
        return res.status(500).json({message: "建帳失敗", error: output});
      }

      // 成功：解析 DN，更新狀態為 Completed
      const match = output.match(/AD_USER_DN=(.+)/);
      const userDN = match ? match[1].trim() : "";
      const warnings = getWarnings(output);

      // 🔥 更新 DB
      db.query(
        "UPDATE request_create SET status='Completed', userDN=?, completedAt=NOW(), errorMsg=NULL WHERE id=?",
        [userDN, id]
      );

      // 🔥 自動開通 Web User
      const role = row.system_role || 'USER';

      // 1. 先加密密碼
      bcrypt.hash(password, 10, (err, hash) => {
        if (err) {
          console.error("加密失敗:", err);
          return; // 雖然加密失敗，但不阻擋流程，只是無法登入 Web
        }

        // 2. 將「雜湊後的密碼 (hash)」存入資料庫，而非原始密碼
        db.query(
          "INSERT INTO web_users (username, password, display_name, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE role=?", 
          [row.salesCode, hash, row.name, role, role]
        );
      });

      // Log
      db.query(
        "INSERT INTO audit_logs (action_type, salesCode, name, operator, details, created_at) VALUES (?,?,?,?,?,NOW())",
        ['建立帳號', row.salesCode, row.name, operator, JSON.stringify({dn: userDN, effective: row.effectiveDate, warnings})]
      );

      res.json({ message: ["建帳成功", ...warnings].join("\n"), output });
    });
  });
});

/* ==================================================
   🔴 流程二：離職作業 (request_resign)
   ================================================== */
app.post("/api/verify-user", requireLogin, (req, res) => {
  const { salesCode, inputName } = req.body;
  // 簡易驗證：查 request_create 是否有建立成功的紀錄
  db.query("SELECT name FROM request_create WHERE salesCode=? AND status='Completed' LIMIT 1", [salesCode], (err, rows) => {
    if (err) return res.status(500).json({ valid: false, message: "DB Error" });
    if (rows.length === 0) return res.json({ valid: false, message: "找不到此帳號或尚未建檔" });
    
    // 簡單比對名字
    if (rows[0].name !== inputName) {
      return res.json({ valid: false, message: "姓名與系統紀錄不符" });
    }
    res.json({ valid: true });
  });
});

// 1. 提交離職 (HR)
app.post("/api/resign/submit", requireRole('HR'), (req, res) => {
  const { salesCode, name, resignDate, resignReason } = req.body;
  const submitter = req.session.user.name;

  if (!isValidSalesCode(salesCode)) return res.status(400).json({message: "業代格式錯誤"});

  // 自動補全資訊：去 request_create 找這個人當初建帳的資料
  // 找 status='Completed' 且最新的那一筆
  db.query("SELECT company, department, section, ouPath, userDN FROM request_create WHERE salesCode=? AND status='Completed' ORDER BY id DESC LIMIT 1", [salesCode], (err, rows) => {
    if (err) return res.status(500).json({message: "資料庫查詢錯誤"});
    const info = rows.length ? rows[0] : {};
    
    const sql = `
      INSERT INTO request_resign 
      (salesCode, name, resignDate, resignReason, company, department, section, ouPath, userDN, status, submitter, submitterCode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `;
    const vals = [
      salesCode, name, resignDate, resignReason, 
      info.company, info.department, info.section, info.ouPath, info.userDN, 
      submitter, req.session.user.username
    ];
    
    db.query(sql, vals, (err) => {
      if (err) return res.status(500).json({message: "提交失敗"});
      res.json({message: "離職申請已送出"});
    });
  });
});

// 2. 執行停用 (Python) -> 更新狀態為 Completed
app.post("/api/resign/disable/:id", requireRole('ADMIN'), (req, res) => {
  const id = req.params.id;
  // 記得這裡之前改過，要用 display_name 避免 audit log 為 null
  const operator = req.session.user.display_name || req.session.user.username;

  db.query("SELECT * FROM request_resign WHERE id=?", [id], (err, rows) => {
    if (err) return res.status(500).json({message: "資料庫查詢錯誤"});
    if (!rows.length) return res.status(404).json({message: "無資料"});
    const row = rows[0];
    if (row.status !== 'Approved') return res.status(409).json({message: "此申請尚未核准或已處理"});

    const pyPath = PYTHON_EXEC; 
    const script = path.join(__dirname, "disable_user.py");
    const args = ["-u", script, row.salesCode, row.name, row.userDN || "UNKNOWN", row.resignDate];

    const python = spawn(pyPath, args);
    let output = "";
    collectOutput(python, d => output += d);

    python.on("close", (code) => {
      // 1. 如果 Python 腳本執行失敗，直接回傳錯誤，不刪除帳號
      if (code !== 0) return res.status(500).json({message: "停用失敗", error: output});

      const warnings = getWarnings(output);

      // 2. 更新申請單狀態為 Completed
      db.query("UPDATE request_resign SET status='Completed', completedAt=NOW() WHERE id=?", [id]);
      
      // 3. 寫入稽核紀錄
      db.query(
        "INSERT INTO audit_logs (action_type, salesCode, name, operator, details, created_at) VALUES (?,?,?,?,?,NOW())",
        ['停用帳號', row.salesCode, row.name, operator, JSON.stringify({date: row.resignDate, warnings})]
      );

      // 🔥 4. 新增邏輯：刪除 web_users 中的登入權限
      // 使用 row.salesCode 對應 web_users 的 username 欄位
      db.query("DELETE FROM web_users WHERE username=?", [row.salesCode], (delErr) => {
        if (delErr) console.error("刪除 Web 使用者失敗:", delErr);
        else console.log(`已移除 ${row.salesCode} 的 Web 登入權限`);
      });

      res.json({message: ["已停用成功，並移除系統登入權限", ...warnings].join("\n"), output});
    });
  });
});

/* ==================================================
   🔵 流程三：權限申請 (request_permission)
   ================================================== */
app.post("/api/permissions/submit", requireLogin, (req, res) => {
  const { salesCode, name, supervisorCode, ...perms } = req.body;
  const submitter = req.session.user.name;

  if (!isValidSalesCode(salesCode) || !isValidSalesCode(supervisorCode)) {
    return res.status(400).json({message: "申請人或主管業代格式錯誤"});
  }
  // 「其他資料夾需求」併入資料夾權限清單
  const folders = [...(perms.folder || [])];
  if (perms.otherFolder) folders.push(`其他：${perms.otherFolder}`);
  
  const sql = `
    INSERT INTO request_permission 
    (salesCode, name, network_perms, email_perms, folder_perms, other_software, folder_reason, public_mailbox_reason, supervisor_code, submitter, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending_Manager')
  `;
  const vals = [
    salesCode, name, 
    JSON.stringify(perms.network), JSON.stringify(perms.email), JSON.stringify(folders), 
    perms.otherSoftware, perms.reason, perms.publicMailTarget || "", 
    supervisorCode, submitter
  ];
  
  checkSupervisor(salesCode, supervisorCode, (checkErr, problem) => {
    if (checkErr) { console.error(checkErr); return res.status(500).json({message: "資料庫查詢錯誤"}); }
    if (problem) return res.status(400).json({message: problem});

    db.query(sql, vals, (err) => {
      if (err) { console.error(err); return res.status(500).json({message: "提交失敗"}); }
      res.json({message: "權限申請已送出，請通知主管簽核"});
    });
  });
});

// 主管查詢待簽
app.get("/api/manager/pending", requireRole('MANAGER'), (req, res) => {
  const myCode = req.session.user.username;
  db.query("SELECT * FROM request_permission WHERE supervisor_code=? AND status='Pending_Manager'", [myCode], (err, rows) => res.json(rows));
});

// 主管審核 -> 狀態變 Pending_IT (待維運)
app.post("/api/manager/review", requireRole('MANAGER'), (req, res) => {
  const { id, action, comment } = req.body;
  const newStatus = action === 'approve' ? 'Pending_IT' : 'Rejected';
  // 只能審核指定給自己、尚未簽核，且申請人不是自己的申請單
  db.query(
    "UPDATE request_permission SET status=?, manager_status=?, manager_comment=? WHERE id=? AND supervisor_code=? AND salesCode<>? AND status='Pending_Manager'",
    [newStatus, action === 'approve' ? 'Approved' : 'Rejected', comment, id, req.session.user.username, req.session.user.username],
    (err, result) => {
      if (err) return res.status(500).json({message: "審核失敗"});
      if (result.affectedRows === 0) return res.status(409).json({message: "此申請不屬於您、已審核過，或為您本人的申請"});
      res.json({message: "已審核"});
    }
  );
});

// IT 處理 -> 權限於各系統設定完成後結案 (Completed)，或退回 (Rejected)
app.post("/api/permissions/process", requireRole('ADMIN'), (req, res) => {
  const { id, action, comment } = req.body;
  if (!['complete', 'reject'].includes(action)) return res.status(400).json({message: "未知動作"});
  const newStatus = action === 'complete' ? 'Completed' : 'Rejected';
  const operator = req.session.user.display_name || req.session.user.username;

  db.query("UPDATE request_permission SET status=? WHERE id=? AND status='Pending_IT'", [newStatus, id], (err, result) => {
    if (err) return res.status(500).json({message: "更新狀態失敗"});
    if (result.affectedRows === 0) return res.status(409).json({message: "此申請不在待處理狀態"});

    db.query(
      "INSERT INTO audit_logs (action_type, salesCode, name, operator, details, created_at) SELECT ?, salesCode, name, ?, ?, NOW() FROM request_permission WHERE id=?",
      [action === 'complete' ? '權限開通' : '權限退回', operator, JSON.stringify({requestId: id, comment: comment || ""}), id],
      (logErr) => { if (logErr) console.error("稽核紀錄寫入失敗:", logErr); }
    );
    res.json({message: action === 'complete' ? "已結案" : "已退回"});
  });
});

/* ==================================================
   🔎 查詢與工具 API
   ================================================== */

// 🔥 [修正版] 維運面板通用查詢接口
app.get("/api/review/list", requireRole('ADMIN'), (req, res) => {
  const { category, status } = req.query; 
  
  let table = "";
  if (category === 'create') table = "request_create";
  else if (category === 'resign') table = "request_resign";
  else if (category === 'permission') table = "request_permission";
  
  if (!table) return res.json([]);

  // 將前端傳來的 status (小寫) 對應到 DB 的 Status (大寫/CamelCase)
  let dbStatus = 'Pending'; // 預設值
  const s = status ? status.toLowerCase() : 'pending';

  if (s === 'approved') {
    dbStatus = 'Approved';
  } else if (s === 'rejected') {
    dbStatus = 'Rejected';
  } else if (s === 'completed' || s === 'created' || s === 'finished') {
    // 💡 修正點：加上 completed，確保前端傳 completed 時能對應到資料庫的 Completed
    dbStatus = 'Completed';
  } else if (category === 'permission' && s === 'pending_it') {
    dbStatus = 'Pending_IT';
  }

  // Debug 訊息 (選用，方便你在 console 看有沒有收到正確請求)
  console.log(`查詢表: ${table}, 前端狀態: ${status}, 對應 DB 狀態: ${dbStatus}`);

  db.query(`SELECT * FROM ${table} WHERE status=? ORDER BY createdAt DESC`, [dbStatus], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json([]);
    }
    res.json(rows || []);
  });
});

// 全域進度查詢 (for App.js)
app.get("/api/status/:salesCode", requireRole('HR'), (req, res) => {
  const code = req.params.salesCode;
  const type = req.query.type; // 接收前端傳來的 type

  let sql = "";
  
  if (type === 'create') {
    // 只查 request_create
    sql = "SELECT '新進' as type, status, createdAt, reject_reason, errorMsg FROM request_create WHERE salesCode=?";
    
    db.query(sql, [code], (err, rows) => {
      if (err) { console.error(err); return res.json({ exists: false, records: [] }); }
      res.json({ exists: rows.length > 0, records: rows });
    });

  } else if (type === 'resign') {
    // 🔥 修正：request_resign 沒有 errorMsg，所以不選取該欄位，或者選 NULL
    // 這裡我們只選取存在的欄位即可
    sql = "SELECT '離職' as type, status, createdAt, reject_reason, NULL as errorMsg FROM request_resign WHERE salesCode=?";
    
    db.query(sql, [code], (err, rows) => {
      if (err) { console.error(err); return res.json({ exists: false, records: [] }); }
      res.json({ exists: rows.length > 0, records: rows });
    });

  } else {
    // 沒指定時的 UNION 查詢 (例如輸入框的自動檢查)
    // 🔥 修正：request_resign 缺 errorMsg，使用 'NULL as errorMsg' 來補位
    sql = `
      SELECT '新進' as type, status, createdAt, reject_reason, errorMsg FROM request_create WHERE salesCode=?
      UNION
      SELECT '離職' as type, status, createdAt, reject_reason, NULL as errorMsg FROM request_resign WHERE salesCode=?
    `;
    
    db.query(sql, [code, code], (err, rows) => {
      // 🔥 補上錯誤檢查，防止伺服器崩潰
      if (err) { 
        console.error("SQL Error in /api/status:", err); 
        return res.json({ exists: false, records: [] }); 
      }
      // active：是否仍有有效的入職申請 (已離職者可重新申請)
      db.query(ACTIVE_CREATE_SQL, [code], (activeErr, activeRows) => {
        if (activeErr) { console.error(activeErr); return res.status(500).json({ message: "資料庫查詢錯誤" }); }
        res.json({ exists: rows.length > 0, records: rows, active: activeRows.length > 0 });
      });
    });
  }
});

// 稽核紀錄
app.get("/api/audit-logs", requireRole('ADMIN'), (req, res) => {
  db.query("SELECT * FROM audit_logs ORDER BY created_at DESC", (err, rows) => res.json(rows));
});
// 🔥 [新增] 查詢特定使用者的完整稽核軌跡 (用於時間軸)
app.get("/api/audit-logs/:salesCode", requireRole('ADMIN'), (req, res) => {
  const code = req.params.salesCode;
  
  // 這裡我們把 audit_logs 的紀錄撈出來，並按時間「由新到舊」排序
  const sql = "SELECT * FROM audit_logs WHERE salesCode=? ORDER BY created_at DESC";
  
  db.query(sql, [code], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json([]);
    }
    res.json(rows);
  });
});

// 登入
app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({success: false, message: "請輸入帳號與密碼"});
  }

  // 1. 只根據 username 搜尋使用者
  db.query("SELECT * FROM web_users WHERE username=?", [username], async (err, rows) => {
    if (err) return res.status(500).json({success: false, message: "資料庫錯誤"});
    
    // 2. 如果找不到使用者
    if (rows.length === 0) {
      return res.json({success: false, message: "帳號或密碼錯誤"});
    }

    const user = rows[0];

    // 3. 使用 bcrypt.compare 比對「輸入的密碼」與「資料庫的加密密碼」
    // 注意：這裡假設資料庫的密碼都已經是加密過的
    const match = await bcrypt.compare(password, user.password || "");

    if (match) {
      // 登入成功
      // 只保留必要欄位，不可將密碼雜湊放進 Session 或回傳給瀏覽器
      req.session.user = {
        id: user.id, username: user.username, role: user.role,
        display_name: user.display_name, name: user.display_name || user.username
      };
      res.json({success: true, user: req.session.user});
    } else {
      // 密碼錯誤
      res.json({success: false, message: "帳號或密碼錯誤"});
    }
  });
});

// 登出
app.post("/api/logout", (req, res) => { 
  req.session.destroy(); 
  res.json({success:true}); 
});

// server.js 新增修改密碼 API

app.post("/api/change-password", requireLogin, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  const username = req.session.user.username; // 從 Session 抓人，確保改的是自己的密碼

  if (!oldPassword || !newPassword || typeof oldPassword !== "string" || typeof newPassword !== "string") {
    return res.status(400).json({ message: "請輸入舊密碼與新密碼" });
  }

  // 1. 先去資料庫抓出目前的使用者資料 (包含加密密碼)
  db.query("SELECT * FROM web_users WHERE username=?", [username], async (err, rows) => {
    if (err) return res.status(500).json({ message: "資料庫查詢錯誤" });
    if (rows.length === 0) return res.status(404).json({ message: "找不到使用者" });

    const user = rows[0];

    // 2. 比對「舊密碼」是否正確
    const match = await bcrypt.compare(oldPassword, user.password);
    if (!match) {
      return res.status(401).json({ message: "❌ 舊密碼輸入錯誤，無法修改" });
    }

    // 3. 舊密碼正確，開始加密「新密碼」
    bcrypt.hash(newPassword, 10, (err, newHash) => {
      if (err) return res.status(500).json({ message: "加密失敗" });

      // 4. 更新資料庫
      db.query("UPDATE web_users SET password=? WHERE username=?", [newHash, username], (err) => {
        if (err) return res.status(500).json({ message: "更新失敗" });
        
        console.log(`使用者 ${username} 已修改密碼`);
        res.json({ success: true, message: "✅ 密碼修改成功！下次登入請使用新密碼。" });
      });
    });
  });
});

// 檢查身分
app.get("/api/me", (req, res) => {
  if (req.session.user) res.json({loggedIn: true, user: req.session.user});
  else res.json({loggedIn: false});
});

/* ==================================================
   ⏰ 自動化排程 (Cron Job) - 每天早上 08:00 執行
   任務：檢查「已核准 (Approved)」且「日期已到」的單據，自動執行 Python
   ================================================== */
const cron = require('node-cron');

// 定義排程：每天早上 08:00:00 執行 ('0 8 * * *')
// 若要測試，可改為每分鐘執行 ('* * * * *')
cron.schedule('0 8 * * *', async () => {
  console.log(`[Cron] ⏰ 開始執行每日自動化作業: ${new Date().toLocaleString()}`);

  // --- 🟢 任務一：自動執行「入職建帳」 ---
  // 邏輯：找出 Status='Approved' 且 生效日 <= 今天
  const sqlCreate = "SELECT * FROM request_create WHERE status='Approved' AND effectiveDate <= CURDATE()";
  
  db.query(sqlCreate, async (err, rows) => {
    if (err) return console.error("[Cron] 查詢新進失敗:", err);
    if (rows.length === 0) console.log("[Cron] 今日無待執行的新進名單");

    for (const row of rows) {
      console.log(`[Cron] 正在建立帳號: ${row.salesCode} (${row.name})...`);
      try {
        // 呼叫封裝好的 Python 執行函式
        const output = await runCreateUserScript(row);
        
        // 成功：更新 DB
        const match = output.match(/AD_USER_DN=(.+)/);
        const userDN = match ? match[1].trim() : "";
        
        // 1. 更新狀態
        db.query("UPDATE request_create SET status='Completed', userDN=?, completedAt=NOW(), errorMsg=NULL WHERE id=?", [userDN, row.id]);
        
        // 2. 寫入 Web User (密碼加密邏輯需與 API 一致)
        const password = row.salesCode[1].match(/[A-Z]/) ? `${INIT_PASS_PREFIX_ALPHA}${row.salesCode.slice(-4)}` : `${INIT_PASS_PREFIX_NUM}${row.salesCode.slice(-5)}`;
        const hash = await bcrypt.hash(password, 10);
        const role = row.system_role || 'USER';
        db.query("INSERT INTO web_users (username, password, display_name, role) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE role=?", [row.salesCode, hash, row.name, role, role]);

        // 3. 寫入 Log
        db.query("INSERT INTO audit_logs (action_type, salesCode, name, operator, details, created_at) VALUES (?,?,?,?,?,NOW())",
          ['系統自動建帳', row.salesCode, row.name, 'SYSTEM(Cron)', JSON.stringify({msg: 'Auto Created', warnings: getWarnings(output)})]
        );
        console.log(`✅ [Cron] ${row.name} 建帳成功`);

      } catch (error) {
        console.error(`❌ [Cron] ${row.name} 建帳失敗:`, error);
        db.query("UPDATE request_create SET errorMsg=? WHERE id=?", [`Auto-Fail: ${error}`, row.id]);
      }
    }
  });

  // --- 🔴 任務二：自動執行「離職停用」 ---
  // 邏輯：找出 Status='Approved' 且 離職日 <= 今天
  const sqlResign = "SELECT * FROM request_resign WHERE status='Approved' AND resignDate <= CURDATE()";

  db.query(sqlResign, async (err, rows) => {
    if (err) return console.error("[Cron] 查詢離職失敗:", err);
    if (rows.length === 0) console.log("[Cron] 今日無待執行的離職名單");

    for (const row of rows) {
      console.log(`[Cron] 正在停用帳號: ${row.salesCode} (${row.name})...`);
      try {
        const output = await runDisableUserScript(row);
        
        // 成功：更新 DB
        db.query("UPDATE request_resign SET status='Completed', completedAt=NOW() WHERE id=?", [row.id]);
        
        // 移除 Web 登入權限
        db.query("DELETE FROM web_users WHERE username=?", [row.salesCode]);

        // 寫入 Log
        db.query("INSERT INTO audit_logs (action_type, salesCode, name, operator, details, created_at) VALUES (?,?,?,?,?,NOW())",
          ['系統自動停用', row.salesCode, row.name, 'SYSTEM(Cron)', JSON.stringify({msg: 'Auto Disabled', warnings: getWarnings(output)})]
        );
        console.log(`✅ [Cron] ${row.name} 停用成功`);

      } catch (error) {
        console.error(`❌ [Cron] ${row.name} 停用失敗:`, error);
        // 離職比較特殊，通常不會特別寫 errorMsg 欄位，或可選擇略過
      }
    }
  });
});

// --- 🛠️ 輔助函式：將 Python 執行封裝成 Promise (為了讓 Cron 可以 await) ---

function runCreateUserScript(row) {
  return new Promise((resolve, reject) => {
    const password = row.salesCode[1].match(/[A-Z]/) ? `${INIT_PASS_PREFIX_ALPHA}${row.salesCode.slice(-4)}` : `${INIT_PASS_PREFIX_NUM}${row.salesCode.slice(-5)}`;
    const createdDate = new Date().toISOString().split("T")[0];
    const script = path.join(__dirname, "create_users_all.py");
    const args = [
      "-u", script, 
      row.salesCode, row.name, row.company, row.mailbox, row.ouPath, 
      password, createdDate, row.supervisorCode || "", row.supervisorName || ""
    ];

    const python = spawn(PYTHON_EXEC, args);
    let output = "";
    collectOutput(python, d => output += d);
    python.on("close", (code) => {
      if (code !== 0) reject(output);
      else resolve(output);
    });
  });
}

function runDisableUserScript(row) {
  return new Promise((resolve, reject) => {
    const script = path.join(__dirname, "disable_user.py");
    const args = ["-u", script, row.salesCode, row.name, row.userDN || "UNKNOWN", row.resignDate];
    
    const python = spawn(PYTHON_EXEC, args);
    let output = "";
    collectOutput(python, d => output += d);
    python.on("close", (code) => {
      if (code !== 0) reject(output);
      else resolve(output);
    });
  });
}

// 啟動 Server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Server Started on port ${PORT}`));