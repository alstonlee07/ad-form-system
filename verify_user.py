# -*- coding: utf-8 -*-
import sys
import os
import traceback
from ldap3 import Server, Connection, ALL

# 確保輸出編碼為 UTF-8 (避免 Node.js 讀到亂碼)
sys.stdout.reconfigure(encoding='utf-8')

# ======== AD 設定 (建議改用環境變數) ========
AD_SERVER = os.getenv("AD_SERVER")
AD_USER   = os.getenv("AD_USER")
AD_PASS   = os.getenv("AD_PASS")

if not all([AD_SERVER, AD_USER, AD_PASS]):
    print("❌ [Python] 錯誤：缺少 AD 環境變數 (AD_SERVER, AD_USER, AD_PASS)")
    sys.exit(1)

if len(sys.argv) < 2:
    # 輸出 JSON 格式錯誤，或者直接簡單字串
    print("ERROR: Missing salesCode")
    sys.exit(1)

salesCode = sys.argv[1]

try:
    # 建立連線
    server = Server(AD_SERVER, get_info=ALL)
    conn = Connection(server, AD_USER, AD_PASS, auto_bind=True)
    
    # 搜尋使用者 (以 sAMAccountName 為準)
    search_filter = f"(sAMAccountName={salesCode})"
    
    # 抓取 displayName 與 name
    conn.search("DC=example,DC=local", search_filter, attributes=["displayName", "name"])

    if conn.entries:
        user = conn.entries[0]
        # 優先回傳 displayName，若無則回傳 CN (name)
        # 注意：使用 .value 取得實際字串
        display_name = user.displayName.value if user.displayName else user.name.value
        
        # 成功：直接印出名字
        print(display_name)
    else:
        # 失敗：印出特定關鍵字供 Node.js 判斷
        print("NOT_FOUND")

    conn.unbind()

except Exception as e:
    # 發生意外錯誤
    # print(f"DEBUG: {e}") # 除錯用
    print("ERROR")
    sys.exit(1)