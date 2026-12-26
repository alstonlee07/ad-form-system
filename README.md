# AD 帳號生命週期管理系統

以網頁表單管理 Active Directory 帳號的入職建立、離職停用與權限申請。

- 後端：Node.js (Express)、MySQL
- AD 操作：Python (ldap3)
- 前端：原生 HTML / JavaScript

> 網域、信箱與組織資料皆為範例 (`example.local`)，使用前請換成自己的設定。

## 角色與流程

| 角色 | 可執行的操作 |
|---|---|
| `USER` | 提交權限申請 |
| `MANAGER` | 簽核指定給自己的權限申請 |
| `HR` | 提交入職、離職申請，查詢進度 |
| `ADMIN` | 審核、執行建帳與停用、處理權限申請、檢視稽核紀錄 |

- **入職／離職**：`Pending` → `Approved` / `Rejected` → `Completed`。核准後可手動執行，或由每天 08:00 的排程處理日期已到的申請。
- **權限申請**：`Pending_Manager` → `Pending_IT` → `Completed` / `Rejected`。權限本身由 IT 於各系統手動設定。

### 審核限制

- 提交者不能審核自己送出的入職、離職申請。管理員自己送單時，需由另一位管理員審核。
- 主管不能簽核自己的權限申請。
- 權限申請的主管必須與建檔資料相符。只有建檔主管不存在或已離職時，才能改由其他主管簽核。
- 系統目前沒有「變更主管」功能，員工調動後需由管理員更新 `request_create.supervisorCode`。

既有資料庫需先補上欄位：

```sql
ALTER TABLE request_create ADD COLUMN submitterCode varchar(50) DEFAULT NULL AFTER submitter;
ALTER TABLE request_resign ADD COLUMN submitterCode varchar(50) DEFAULT NULL AFTER submitter;
```

## 安裝

需要 Node.js 18 以上、Python 3.8 以上、MySQL 8，以及一台 AD 伺服器。

1. 建立資料庫並匯入資料表結構：

   ```sql
   CREATE DATABASE ad_form CHARACTER SET utf8mb4;
   USE ad_form;
   SOURCE schema.sql;
   ```

2. 安裝套件：

   ```
   npm install
   pip install ldap3
   ```

3. 將 `.env.example` 複製為 `.env` 並填入設定。

4. 換成自己的 AD 環境：
   - 將 `create_users_all.py`、`disable_user.py`、`verify_user.py` 內的 `example.local` 與 `mail.example.com` 換成自己的網域。
   - 將 `OU_Master.xlsx` 換成自己的組織對照，欄位需相同，且 OU 必須已存在於 AD。
   - 在 AD 建立 `OU=離職`，並在其下建立 `OU=GIC` 與 `OU=LAW`。

5. 建立第一個管理員。先產生密碼雜湊：

   ```
   node make_pass.js 您的密碼
   ```

   再將輸出的雜湊寫入資料庫：

   ```sql
   INSERT INTO web_users (username, password, display_name, role)
   VALUES ('admin', '貼上雜湊', '系統管理員', 'ADMIN');
   ```

6. 執行 `node server.js`，開啟 <http://localhost:3000>。

## 設定說明

- `AD_USE_SSL=true`：使用 LDAPS (636)。AD 通常拒絕在未加密的 389 埠設定密碼，因此 AD 需先安裝憑證。程式目前不驗證憑證真偽，正式環境請自行加上。
- `PYTHON_PATH`：必須是已安裝 ldap3 的 Python。
- `INIT_PASS_PREFIX_ALPHA`、`INIT_PASS_PREFIX_NUM`：初始密碼的前綴，後面接業代末 4 或 5 碼。前者用於第二碼為英文大寫的業代，後者用於其他業代。請使用不易猜測的值，並要求使用者更改密碼。
