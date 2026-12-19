# Easy-Pickup 0.12.8｜航班備援

既有桃園機場公開資料照常使用。不必修改資料庫或重新開單。若有交通部 TDX 憑證，可啟用接機、送機兩種備援：

1. 到 [交通部 TDX](https://tdx.transportdata.tw/) 的會員帳號建立 API 金鑰。若原本已在 Render 設定 TDX 帳密，沿用即可。
2. Render → easy-pickup-preview → Environment → Edit，設定 `TDX_CLIENT_ID` 與 `TDX_CLIENT_SECRET` 兩個變數。值只貼在 Render，不要放入 GitHub、聊天、截圖或這個檔案；保留現有的 `PICKUP_DATABASE_URL`。
3. 接送告一段落再部署。進入一筆桃機當天航班，展開「航班資訊」檢查「資料來源」與官方看板相符。送機要核對起飛日，接機看表定抵達日。若要驗證備援真的生效，可留意 Render 日誌的 `Airport feed 交通部 TDX arrival/departure available`；這表示讀到資料，不代表每一筆都能找到航廈。網站行程詳情顯示 TDX 才代表該筆實際用了備援。

比對班號（忽略號碼前多餘的零）、表定航班日期、方向；預計時間不是匹配條件。桃機資料沒有那班或讀不到時，才使用符合條件的 TDX 資料。桃機若有該班但缺航廈，備援須與其表定時間及往來地點一致才使用。不以最接近的時間或航空公司的常用航廈猜測。

來源：[機場即時入境航班](https://data.gov.tw/dataset/161168)、[機場即時出境航班](https://data.gov.tw/dataset/161169)。航廈是選填欄位，無法確認時以桃機或航空公司當班通知為準。
