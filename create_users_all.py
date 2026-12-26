# -*- coding: utf-8 -*-
"""
AD 使用者自動建立腳本 (v2.2 Fix - No SSL)
1. 改回 Port 389 非加密連線 (解決連線被拒問題)
2. 修正建帳邏輯：先停用(514) -> 改密碼 -> 再啟用(512) (解決 AD 拒絕建立問題)
"""

import sys
import os
import re
import traceback
import time
from ldap3 import Server, Connection, ALL, MODIFY_REPLACE

# 設定標準輸出編碼
sys.stdout.reconfigure(encoding='utf-8')

# ======== AD 設定 ========
AD_SERVER = os.getenv("AD_SERVER")
AD_USER   = os.getenv("AD_USER")
AD_PASS   = os.getenv("AD_PASS")

# AD 預設拒絕在未加密連線上設定密碼；AD 裝好憑證後，在 .env 設 AD_USE_SSL=true 改走 LDAPS (636)
AD_USE_SSL = os.getenv("AD_USE_SSL", "").strip().lower() == "true"

if not all([AD_SERVER, AD_USER, AD_PASS]):
    print("❌ [Python] 錯誤：缺少 AD 環境變數 (AD_SERVER, AD_USER, AD_PASS)")
    sys.exit(1)

# ======== 參數檢查 ========
if len(sys.argv) < 10:
    print("❌ [Python] 錯誤：參數不足")
    sys.exit(1)

(
    salesCode, name, company, mailbox, ouPath, 
    password, created_date, supervisorCode, supervisorName
) = sys.argv[1:10]

# 業代格式檢查
if not re.match(r"^[A-Za-z0-9]+$", salesCode):
    print(f"❌ [Python] 業代格式錯誤 ({salesCode})")
    sys.exit(1)

# 電子郵件邏輯
email = None
if mailbox == "是":
    email = f"{salesCode.lower()}@mail.example.com"

# ======== 連線 AD ========
try:
    server = Server(AD_SERVER, use_ssl=AD_USE_SSL, get_info=ALL)
    conn = Connection(server, AD_USER, AD_PASS, auto_bind=True)
    print(f"✅ AD 連線成功 (Port {server.port})")
except Exception as e:
    print(f"❌ AD 連線失敗: {e}")
    sys.exit(1)

# ======== 檢查 OU 是否存在 ========
conn.search(search_base=ouPath, search_filter="(objectClass=organizationalUnit)")
if not conn.entries:
    print(f"❌ [Python] 找不到指定 OU: {ouPath}")
    conn.unbind()
    sys.exit(1)

# ======== 建立帳號流程 ========
dn = f"CN={salesCode},{ouPath}"
print(f"AD_USER_DN={dn}") 

user_attrs = {
    "objectClass": ["top", "person", "organizationalPerson", "user"],
    "cn": salesCode,
    "sAMAccountName": salesCode,
    "userPrincipalName": f"{salesCode}@example.local",
    "displayName": name,
    "givenName": name, 
    "sn": salesCode,   
    "description": f"Created on {created_date}",
    # 🔥 重點修正：初始建立時設為 514 (停用)，AD 才允許不設密碼
    "userAccountControl": 514 
}

if email:
    user_attrs["mail"] = email

RESIGNED_OU = "OU=離職,DC=example,DC=local"
created_new = False

def fail(message):
    """結束並回報失敗；本次新建的物件要刪除，否則重試時會因帳號已存在而失敗"""
    print(f"❌ {message}: {conn.result}")
    if created_new and not conn.delete(dn):
        print(f"❌ 無法清除未完成的帳號，請手動刪除: {dn}")
    conn.unbind()
    sys.exit(1)

try:
    # 1. 建立物件 (停用狀態)；若是離職後回任，則沿用離職區的舊帳號
    conn.search("DC=example,DC=local", f"(sAMAccountName={salesCode})", attributes=["displayName"])
    if conn.entries:
        old = conn.entries[0]
        old_dn = old.entry_dn
        if not old_dn.lower().endswith("," + RESIGNED_OU.lower()):
            fail(f"帳號已存在且不在離職區 ({old_dn})")
        if old.displayName.value != name:
            fail(f"離職區的同業代帳號屬於另一人 ({old.displayName.value})，請人工確認")

        # 先確保停用，再移回新部門並重設屬性
        if not conn.modify(old_dn, {"userAccountControl": [(MODIFY_REPLACE, [514])]}):
            fail("回任帳號重設失敗")
        if not conn.modify_dn(old_dn, f"CN={salesCode}", new_superior=ouPath):
            fail("回任帳號移動失敗")
        if not conn.modify(dn, {
            "description": [(MODIFY_REPLACE, [user_attrs["description"]])],
            "mail": [(MODIFY_REPLACE, [email] if email else [])],
            "manager": [(MODIFY_REPLACE, [])],
            "accountExpires": [(MODIFY_REPLACE, [0])],
        }):
            fail("回任帳號屬性更新失敗")
        print(f"✅ 已沿用離職區帳號: {name}")
    elif conn.add(dn, attributes=user_attrs):
        created_new = True
        print(f"✅ 使用者物件已建立 (初始停用): {name}")
    else:
        fail("建立失敗")

    # 2. 設定密碼
    # ldap3 失敗時只回傳 False、不會丟出例外，所以每一步都要檢查回傳值
    if not conn.extend.microsoft.modify_password(dn, password):
        fail("密碼設定失敗 (AD 通常要求加密連線，請設定 AD_USE_SSL=true)")
    print("✅ 密碼設定成功")

    # 3. 啟用帳號 (512)
    # 只有密碼設定成功後，才將帳號啟用
    if not conn.modify(dn, {"userAccountControl": [(MODIFY_REPLACE, [512])]}):
        fail("啟用帳號失敗")
    print("✅ 帳號已啟用 (Enable)")

    # 4. 設定主管
    if supervisorCode and supervisorCode.lower() != "none" and supervisorCode.strip() != "":
        conn.search("DC=example,DC=local", f"(sAMAccountName={supervisorCode})", attributes=["distinguishedName"])
        if conn.entries:
            manager_dn = conn.entries[0].distinguishedName.value
            if conn.modify(dn, {"manager": [(MODIFY_REPLACE, [manager_dn])]}):
                print(f"✅ 主管已設定: {supervisorName}")
            else:
                print(f"⚠️ 主管設定失敗: {conn.result}")
        else:
            print(f"⚠️ 找不到主管帳號 ({supervisorCode})")

except Exception as e:
    print("❌ 執行過程發生錯誤")
    traceback.print_exc()
    conn.unbind()
    sys.exit(1)

conn.unbind()