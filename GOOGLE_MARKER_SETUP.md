# EP Google Maps 動態定位候選版
基準 f9ff2fb（正式程式保持不動）。此版本預設停用新地圖，需專用金鑰與 Map ID，既有 ETA、OSM／Embed 備援保留。

## Google Cloud 設定（未啟用、未產生付費請求）
1. 在原有專案確認計費帳號已啟用；啟用 Maps JavaScript API，不變更現有 Routes 或 Embed API。
2. 建立新的 Browser API key：Application restrictions = Websites，指定 https://easy-pickup-preview.onrender.com/*；API restrictions = Maps JavaScript API。開發測試可另建僅限 127.0.0.1 的金鑰，勿把任何 key 貼在聊天、程式碼、Git 或截圖。
3. Maps Management 建立 JavaScript map ID。正式候選需真實 Map ID，不使用 DEMO_MAP_ID。
4. Render 既有服務 Environment 加入 PICKUP_GOOGLE_JS_KEY 及 PICKUP_GOOGLE_MAP_ID；既有 PICKUP_GOOGLE_ROUTES_KEY 和 PICKUP_GOOGLE_EMBED_KEY 保持不動。沒有兩個值或金鑰重複，一律維持舊地圖。
5. 啟用前檢查 Cloud 專案可使用的 Maps JS quota、Billing 帳號 Dynamic Maps 既有月用量；若有每日硬上限設 150 以內（若介面僅支援分鐘上限則設較低並加 Billing 警示，應用程式另有每日及每月保護）。預算通知不是硬性停止。
6. 使用假行程先驗證實際 Maps SDK、Safari/LINE、兩端定位及取消分享。只有真正地圖能載入且 referrer key restriction 通過，才允許正式套用。若 sandbox 與真實 Maps SDK 不相容，先調整隔離設計，不放寬主應用 CSP 或網站金鑰限制。

## 成本
官方 Dynamic Maps 每帳單帳戶月 10,000 次免費，初級超額 US$7/1,000。每趟雙端一次載入，以 6 趟/日 × 2 × 30 = 360 次，重開三次為 1,080 次。GPS 更新只是 marker.position / panTo，而非重新 new Map。應用程式獨立預留每日 150、每月 4,500 次；失敗也保留計數；這不是 Google 帳戶級硬上限，不能防止外部金鑰濫用，需配合 Google Cloud 限制。既有 ETA 5 分鐘節流與 Routes 預算未改。
官方: https://developers.google.com/maps/billing-and-pricing/pricing
https://developers.google.com/maps/documentation/javascript/content-security-policy
https://developers.google.com/maps/documentation/javascript/advanced-markers/start

## 安全及切換
動態地圖 iframe 只接收座標、公開受限金鑰、map ID 及圖示類型。sandbox 不允許 same-origin，主頁腳本/connect CSP 不放寬。未授權、撤回、過期、離開行程即不顯示；異步設定回來不得重新打開已撤回的定位。SDK/額度失敗用原本地圖，不重試轟炸。乘客端不因未確認接送或 ETA 尚未就緒而限制動態地圖；ETA 自己按既有條件啟動。
