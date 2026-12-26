# -*- coding: utf-8 -*-
"""
AD 使用者停用腳本 (v2.1)
包含：全域搜尋、停用、移除群組、設定過期日、移動 OU
"""

import sys
import os
import traceback
from datetime import datetime
from ldap3 import Server, Connection, ALL, MODIFY_REPLACE, MODIFY_DELETE
from ldap3.core.exceptions import LDAPNoSuchObjectResult

sys.stdout.reconfigure(encoding='utf-8')

AD_SERVER = os.getenv("AD_SERVER")
AD_USER   = os.getenv("AD_USER")
AD_PASS   = os.getenv("AD_PASS")

# AD 預設拒絕在未加密連線上設定密碼；AD 裝好憑證後，在 .env 設 AD_USE_SSL=true 改走 LDAPS (636)
AD_USE_SSL = os.getenv("AD_USE_SSL", "").strip().lower() == "true"

if not all([AD_SERVER, AD_USER, AD_PASS]):
    print("❌ [Python] 錯誤：缺少 AD 環境變數 (AD_SERVER, AD_USER, AD_PASS)")
    sys.exit(1)

if len(sys.argv) < 5:
    print("❌ [Python] 參數不足")
    sys.exit(1)

# 參數接收
salesCode  = sys.argv[1]
name       = sys.argv[2]
db_provided_dn = sys.argv[3]
resignDate = sys.argv[4] if len(sys.argv) >= 5 else ""

try:
    server = Server(AD_SERVER, use_ssl=AD_USE_SSL, get_info=ALL)
    conn = Connection(server, AD_USER, AD_PASS, auto_bind=True)
except Exception as e:
    print(f"❌ AD 連線失敗: {e}")
    sys.exit(1)

# 1. 全域搜尋使用者最新 DN (防止 User 換過部門)
print(f"🔍 搜尋使用者: {salesCode}")
conn.search("DC=example,DC=local", f"(sAMAccountName={salesCode})", attributes=["distinguishedName"])

if conn.entries:
    real_dn = conn.entries[0].distinguishedName.value
    print(f"📍 鎖定使用者 DN: {real_dn}")
else:
    print(f"🔍 無法透過 sAMAccountName 找到使用者，嘗試使用 DB 紀錄的 DN...")
    real_dn = db_provided_dn

# 2. 停用帳號 (UAC 514)
try:
    # ldap3 失敗時只回傳 False、不會丟出例外，必須檢查回傳值
    if not conn.modify(real_dn, {"userAccountControl": [(MODIFY_REPLACE, [514])]}):
        print(f"❌ 停用失敗: {conn.result}")
        conn.unbind()
        sys.exit(1)
    print("✅ 帳號已停用 (Disable)")
except Exception as e:
    print(f"❌ 停用失敗 (可能找不到物件): {e}")
    sys.exit(1)

# 3. 移除群組 (MemberOf)
try:
    conn.search(search_base=real_dn, search_filter="(objectClass=*)", attributes=["memberOf"])
    if conn.entries and conn.entries[0].memberOf:
        groups = conn.entries[0].memberOf.values
        count = 0
        for group_dn in groups:
            # 保護 Domain Users 不被移除 (雖然通常不在 memberOf 裡)
            if "Domain Users" in group_dn: continue
            
            try:
                removed = conn.modify(group_dn, {'member': [(MODIFY_DELETE, [real_dn])]})
            except Exception:
                removed = False
            if removed:
                count += 1
            else:
                print(f"⚠️ 無法退出群組: {group_dn}")
        print(f"✅ 已退出 {count} 個群組")
except Exception as e:
    print(f"⚠️ 群組移除過程發生錯誤: {e}")

# 4. 設定 Account Expires
if resignDate:
    try:
        dt = datetime.strptime(resignDate, "%Y-%m-%d")
        ad_epoch = datetime(1601, 1, 1)
        expire_val = int((dt - ad_epoch).total_seconds() * 1e7)
        if conn.modify(real_dn, {"accountExpires": [(MODIFY_REPLACE, [expire_val])]}):
            print(f"📅 帳號過期日已設定: {resignDate}")
        else:
            print(f"⚠️ 過期日設定失敗: {conn.result}")
    except Exception:
        print("⚠️ 日期格式錯誤，略過過期日設定")

# 5. 移動至離職 OU
# 邏輯：Z0開頭去 LAW 離職區，其餘去 GIC 離職區
company = "LAW" if salesCode.upper().startswith("Z0") else "GIC"
target_ou = f"OU={company},OU=離職,DC=example,DC=local"

# 檢查目標 OU 是否存在
conn.search(search_base=target_ou, search_filter="(objectClass=organizationalUnit)")
if not conn.entries:
    print(f"⚠️ 移動失敗：目標 OU 不存在 ({target_ou})")
    # 這裡不 exit，因為帳號已經停用了，算是部分成功
else:
    try:
        if not real_dn.endswith(target_ou):
            if conn.modify_dn(real_dn, f"CN={salesCode}", new_superior=target_ou):
                print(f"✅ 已移動至離職區: {target_ou}")
            else:
                print(f"⚠️ 移動失敗: {conn.result}")
        else:
            print("ℹ️ 使用者已在離職區，不需移動")
    except Exception as e:
        print(f"⚠️ 移動失敗: {e}")

conn.unbind()