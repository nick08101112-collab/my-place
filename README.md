# 我的地標（第一階段）

手機網頁（PWA）：顯示目前位置、你存在 Google 地圖的地點，可搜尋、依距離排序、類別／清單／距離篩選，一鍵導航。
資料只存在手機瀏覽器，網站程式本身不含任何個人資料（可放公開的 GitHub Pages）。

## 匯入你的地點
1. 電腦打開 takeout.google.com → 全部取消 → 只勾「已儲存的地點」（Saved／地圖（您的地點））→ 匯出 → 下載 zip。
2. 把 zip 傳到手機（AirDrop／iCloud Drive／LINE 給自己），在網頁右上角「⋯」→「匯入 Google Takeout 檔案」選它。
   （Saved 清單的 CSV 只有名稱和連結、常常沒有座標；有座標的 Saved Places.json 最好。沒有座標的目前不顯示，第二階段補。）

## 放上網路（iPhone 要 HTTPS 才能定位）
GitHub Pages：建立 repository → 上傳這個資料夾的內容（不要放 sample-takeout）→ Settings → Pages → Deploy from branch → main / root。
手機 Safari 打開網址 → 分享 → 加入主畫面。

## 本機測試
python -m http.server 8791 --bind 127.0.0.1 → 瀏覽器開 http://127.0.0.1:8791/（localhost 可以定位）
