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

## 安全說明
- 網站是純靜態網頁：沒有伺服器、沒有帳號、沒有資料庫。你的地點只存在你手機瀏覽器的 localStorage，不會上傳。
- 程式庫（Leaflet 1.9.4、JSZip 3.10.1）放在 vendor 資料夾，不從 CDN 載入，執行時不依賴第三方腳本。
- 內容安全政策（CSP）只允許自己的腳本；網路連線只允許 OpenStreetMap 的地圖圖磚；不允許內嵌腳本、外部腳本、表單送出。
- 匯入的檔案視為不可信：連結只接受 http(s)，所有文字都經過跳脫後才顯示，檔案大小與筆數有上限。
- 地圖圖磚來自 OpenStreetMap：它會看到你瀏覽的大約區域（圖磚座標）與網站網址，看不到你的地標清單。
- GitHub Pages 的同一個帳號底下所有專案網站共用同一個網域（nick08101112-collab.github.io），瀏覽器儲存空間也共用。不要在這個帳號下放不信任的網頁。

## 使用的開源程式庫（皆已放在 vendor 資料夾）
- Leaflet 1.9.4（BSD-2-Clause）：地圖
- Leaflet.markercluster 1.5.3（MIT）：把密集的標記聚合成數字
- Fuse.js 7.0.0（Apache-2.0）：模糊搜尋
- JSZip 3.10.1（MIT／GPLv3 雙授權，這裡以 MIT 使用）：讀 Takeout 的 zip
- 地圖圖磚：OpenStreetMap（© OpenStreetMap contributors，ODbL），用 CSS 調淡
