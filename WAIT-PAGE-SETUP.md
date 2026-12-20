# Easy-Pickup 0.13.6｜乘客等待頁（中英測試版）

如果已部署 0.13.5 且 `/pickup-ready` 正常，只需更新根目錄的 `pickup-wait.html` 和 `pickup-wait.js`，不需改 Render 設定。尚未部署 0.13.5 請看下面完整步驟。

1. 把壓縮包解到 Easy-Pickup/demo **repo 根目錄**。將 `pickup-wait.html`、`pickup-wait.js` 與既有的 `index.html` 放在同一層，並覆蓋 `web-preview/`。保留原本的 `render.yaml`、`web_app.py` 和 GitHub Pages 首頁。
2. Commit → Push。等 Render 和 GitHub Pages 都部署成功，確認 <https://easy-pickup.github.io/demo/pickup-wait.html> 顯示「請從簡訊開啟行程」（沒有帶行程連結，這是正常的）；再打開 <https://easy-pickup-preview.onrender.com/pickup-ready>，確認看到 `{"service":"easy-pickup","ready":true}`。如果等待頁是 404，在 [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) 的 Settings → Pages 確認發布來源為放入這兩個檔案的分支與 `/(root)`。
3. 沒在接送時，在 Render 的 **easy-pickup-preview → Environment** 新增 `PICKUP_WAIT_PAGE`，值為 `1`，儲存並等部署成功。司機頁重新整理後，簡訊草稿採用新入口。無須按「重產簡訊並換連結」；已發的舊連結維持原狀。
4. 用假單把新連結傳到自己的測試手機。關掉兩端頁面，閒置 20 分鐘後再點。先看到「正在開啟您的接機行程…」和「Opening your pickup details…」，後端醒來後應自動進原行程。等待較久時頁面會提醒可回覆原簡訊；無法載入時可手動重試。已綁定的乘客請繼續用原本那個瀏覽器。

關掉開關只影響此後複製的簡訊；已發出的新入口仍需要這兩個 GitHub Pages 檔案與 Render 的 `/pickup-ready`。等待頁只查不含個資的就緒狀態，不查行程或定位；行程代碼保留在網址 # 後面，直到跳轉原頁才由原頁使用，沒有把乘客資料寫進 GitHub。變更沒有升級 Render、變更資料庫或消除喚醒等待。
