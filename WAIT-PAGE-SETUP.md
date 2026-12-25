# Easy-Pickup 0.13.7｜雙語等待頁＋接機待命

如果等候入口已部署並啟用，解壓更新後 Commit → Push 就好，不需改 Render 環境變數。第一次上線請照下面完整步驟。

1. 把壓縮包解到 Easy-Pickup/demo **repo 根目錄**。將 `pickup-wait.html`、`pickup-wait.js`、`p/index.html` 與既有的 `index.html` 放在專案根目錄的對應位置，並覆蓋 `web-preview/`。保留原本的 `render.yaml`、`web_app.py` 和 GitHub Pages 首頁。
2. Commit → Push。等 Render 和 GitHub Pages 都部署成功，確認新入口 <https://easy-pickup.github.io/demo/p/> 及舊入口 <https://easy-pickup.github.io/demo/pickup-wait.html> 都顯示「請從簡訊開啟行程」（沒有帶行程連結，這是正常的）；再打開 <https://easy-pickup-preview.onrender.com/pickup-ready>，確認看到 `{"service":"easy-pickup","ready":true}`。如果等待頁是 404，在 [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) 的 Settings → Pages 確認發布來源為放入這些檔案的分支與 `/(root)`。
3. 沒在接送時，在 Render 的 **easy-pickup-preview → Environment** 新增 `PICKUP_WAIT_PAGE`，值為 `1`，儲存並等部署成功。司機頁重新整理後，簡訊草稿採用新入口。無須按「重產簡訊並換連結」；已發的舊連結維持原狀。
4. 用假單把新連結傳到自己的測試手機。關掉兩端頁面，閒置 20 分鐘後再點。先看到「正在開啟接送協助…」和「Opening pickup assistance…」，後端醒來後應自動進原行程。等待較久時頁面會提醒可回覆原簡訊；無法載入時可手動重試。已綁定的乘客請繼續用原本那個瀏覽器。

關掉開關只影響此後複製的簡訊；已發出的新入口仍需要這些 GitHub Pages 檔案與 Render 的 `/pickup-ready`。等待頁只查不含個資的就緒狀態，不查行程或定位；行程代碼保留在網址 # 後面，直到跳轉原頁才由原頁使用，沒有把乘客資料寫進 GitHub。變更沒有升級 Render、變更資料庫或消除喚醒等待。

## 司機端接機待命
司機登入後預設開始待命，頁面在前景時立即連線並每 10 分鐘再連一次，最多 2 小時。切換背景會暫停，兩小時內回來會再連線。登出、結束行程或按「停止待命」會關掉；同一分頁刷新保留狀態和原本的到期時間，停掉後可按「開始待命」。按鈕不會打開定位、不會更新已發簡訊，也不會讓手機螢幕常亮。若手機鎖屏睡回去，乘客仍由雙語等待頁接住。

先用假單驗司機按鈕，再按「停止待命」、關掉前後台網頁，等 20 分鐘才從手機簡訊點同一條假單連結驗冷開機。

新版短連結格式為 `https://easy-pickup.github.io/demo/p/#<22 字元專屬代碼>`，不包含聯絡資料。代碼對應原邀請，舊連結仍可開啟原行程；同一瀏覽器身份、換發、失效與完成保護一致。伺服器完全無法連線時，新短網址不能取得電話或 LINE 快照，請使用原簡訊中的手機號碼或直接回覆。請等 GitHub Pages 與 Render 都部署完成才使用新連結。
