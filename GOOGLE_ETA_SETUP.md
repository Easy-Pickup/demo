# Easy Pickup 選配 Google Routes ETA（0.15.38）
 
## 使用範圍
- 初期只支援可確認桃園國際機場 T1／T2 的接機。其他機場、未確定航廈、不可靠 GPS 都不估算。
- 乘客開啟行程，司機已確認「請司機出發」或等車位置，且正在有效分享定位，才計算前往航廈的 Google 路況 ETA。
- 每 5 分鐘最多呼叫一次 Routes API。ETA 是當次 Google 回傳的時間估計，不是自行倒數、不會宣告實際到點。
- 暫停分享時隱藏 ETA；同一乘客頁重新分享，若航廈相同、前次顯示仍在有效期、暫停前後 GPS 相距不超過約 200 公尺，即恢復原畫面及原更新時間，不增加 Routes 次數。不合條件則等原定查詢時間，不重計額外五分鐘。無新鮮 GPS 不查。
- Google 地圖與 ETA 同時顯示；無效、無額度、未啟用、GPS 過期、停分享、行程結束，ETA 自動隱藏並恢復原有定位行為。無需修改現有簡訊或乘客回報。
 
## Google Cloud 設定（由帳戶擁有者執行）
1. 開啟 [Google Cloud Console](https://console.cloud.google.com/)，建立專用 EP 專案，確認所屬計費帳戶，啟用 **Routes API** 與 **Maps Embed API**。使用按量計費，不需要訂閱方案。必須啟用 Billing，請在同意後才操作。
2. 在「APIs & Services → Credentials」建立兩把不同 API Key：
   - Routes Key：只允許 Routes API，保存在 Render 伺服器。若有可固定的伺服器出口 IP，使用 IP 限制；不放到前端、Git、簡訊或聊天。
   - Embed Key：只允許 Maps Embed API；網站限制填正式 Render 站的來源（例如 https://easy-pickup-preview.onrender.com/*）。不得授權其他付費 API。這把受網站限制的 Key 會被瀏覽器讀取，以載入 Google 地圖。
3. 在 Google Cloud「Google Maps Platform → Quotas」或「APIs & Services → Routes API → Quotas & System Limits」限制每日 Compute Routes 次數至 100（若該帳戶允許設定）。在 Cloud Monitoring 建立用量接近上限的告警（例如每日 80 次），Email 通知帳戶擁有者；在 Billing → Budgets & alerts 建立此專案小額預算警示。警示並不自動停止收費；要使用配額與應用程式硬上限。免費額度是計費帳戶跨專案合計，這個專案的防呆不能限制同帳戶其他專案。若 Google 控制台沒有每日配額欄位，仍有 EP 伺服器的每日／每月限制。
4. 在 Render → Easy Pickup Web Service → Environment 增加兩個項目：
 
   Key: PICKUP_GOOGLE_ROUTES_KEY   Value: 私有 Routes API 金鑰
   Key: PICKUP_GOOGLE_EMBED_KEY    Value: 受網站限制的 Embed API 金鑰
 
   原本 PICKUP_DATABASE_URL 必須保留。兩個金鑰必須不同；少任何一個、沒有持久化 DB 時不會查詢。儲存後部署。不要將金鑰貼進聊天室。
5. 上線後先用去識別化測試行程（桃機 T2）確認 Google Maps 可載入與 ETA 合理，再真實接機。若要立即關閉，清空或刪除兩個新增的環境變數並部署；不影響 GPS 原功能。
 
## 額度與隱私
- 目前 Google Routes Pro 免費額度每計費帳戶每月 5,000 次，Maps Embed API 不計費；實際費用及限制以帳戶為準。
- EP 持久化每台服務所有行程的每日 100 次、每月 3,100 次上限，在發出每次外部請求前原子扣計數（即使錯誤也計入），跨程序及重啟保留。資料庫不可用時不發請求；無背景或無行程輪詢。每日/每月採台灣時間，留安全餘裕；若另有其他 Google 專案共用免費額度，需在 Google Console 調整全帳戶控管。
- Routes API 傳入的資料只有司機有效分享的 GPS 座標與公開航廈名稱。無乘客地址、電話、名稱、行程 ID 或邀請連結。ETA 結果僅在當前畫面當次顯示，不保存 Google 路線或行程 GPS 歷史；不與 OSM 地圖同時顯示。
- [Routes 費率](https://developers.google.com/maps/billing-and-pricing/pricing)
- [費用與通知控管](https://developers.google.com/maps/billing-and-pricing/manage-costs)
- [Routes API 計費](https://developers.google.com/maps/documentation/routes/usage-and-billing)
- [Embed API 計費](https://developers.google.com/maps/documentation/embed/usage-and-billing)
- [金鑰安全](https://developers.google.com/maps/api-security-best-practices)
- [Routes API 使用政策](https://developers.google.com/maps/documentation/routes/policies)
 
## 驗證
本機單元／HTTP 隔離測試使用假 Google API 回應，不發送真實位置或產生 Google 帳務。真實金鑰、Google 查詢結果、實際路況與嵌入地圖權限尚待帳號擁有者啟用後現場驗收。
