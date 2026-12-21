'use strict';
/* 安全：萬一被嵌進別人的網頁（點擊劫持），跳出來；只對公開網址生效（本機 Hub 預覽會嵌進 iframe，不受影響） */
if (/\.github\.io$/.test(location.hostname) && window.top !== window.self) { try { window.top.location = window.location.href; } catch (e) { document.body.innerHTML = ''; } }

/* 我的地標：把 Google 地圖存過的地點放在手機上，到當地快速搜尋。資料只存在瀏覽器（localStorage），沒有後端。 */

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 空間滿了就略過 */ } }
};
/* 匯入的資料不可信：連結只允許 http(s)，避免 javascript: 之類的網址 */
const safeUrl = u => { if (!u) return ''; try { const x = new URL(String(u || ''), 'https://www.google.com/'); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; } };
const MAX_FILE = 50 * 1024 * 1024, MAX_PLACES = 20000, MAX_TEXT = 500;
const clip = s => String(s == null ? '' : s).slice(0, MAX_TEXT);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let PLACES = store.get('places:v1', []);
let UI = Object.assign({ mode: 'walk', tm: 10, tplus: false, q: '', cat: '全部', subs: [], scope: 'view', added: '', lists: [], countries: [], open: false }, store.get('ui:v2', {}));
if (!['view', 'all', 'time'].includes(UI.scope)) UI.scope = 'view';
if (!['walk', 'drive'].includes(UI.mode)) UI.mode = 'walk';
/* 評分：0＝不推薦（只用來降權，抽籤不會抽到）、1＝普通（也不抽）、2、3＝喜歡。沒有評分(null)的店仍然會被抽到。
   評分可以經由 GitHub 私人倉庫共用（見下方「共用評分」），以時間較新的為準 */
let RATE = (() => { const v2 = store.get('rate:v2', null); if (v2) return v2; const old = store.get('rate:v1', {}), o = {}; Object.keys(old).forEach(id => { o[id] = { n: old[id], t: Date.now() }; }); return o; })();
const rating = id => (RATE[id] && RATE[id].n != null) ? RATE[id].n : null;     // null＝還沒評分
const starStr = n => n === 0 ? '🚫' : '★'.repeat(n) + '☆'.repeat(3 - n);
let ME = null;                       // {lat,lng,acc}
let SELECTED = null;
let FUSE = null, AUTOCENTER = false;   // 剛拿到定位的幾秒內，版面還在變，所以會重新置中幾次；你一碰地圖就停止

/* ---------- 分類：大類（餐飲／景點／其他）→ 類型（餐廳、咖啡…）→ 一鍵篩選的小項（日式、拉麵、豆花…） ---------- */
const KINDS = ['餐廳', '咖啡', '酒吧', '甜點', '書店', '景點', '住宿', '購物', '其他'];
const CUISINES = ['日式', '義式', '中式', '台式', '韓式', '泰式', '越南', '東南亞', '印度', '法式', '西式', '美式', '墨西哥', '中東', '素食', '海鮮', '燒肉烤肉', '火鍋', '早午餐'];
const TOP_CATS = ['全部', '餐飲', '書店', '景點', '其他'];
const catOf = p => { const k = kindOf(p); return ['餐廳', '咖啡', '酒吧', '甜點'].includes(k) ? '餐飲' : k === '書店' ? '書店' : k === '景點' ? '景點' : '其他'; };
const BOOK_RX = /書店|書局|書房|書坊|書舖|書舍|書苑|書屋|書院|二手書|繪本館|誠品|金石堂|紀伊國屋|蔦屋|bookstore|bookshop|books?|books$/i;
const KW = [
  ['日式', /壽司|寿司|拉麵|拉面|ramen|sushi|居酒屋|izakaya|日式|丼|和食|天婦羅|udon|烏龍|japanese|串燒|日本料理|鰻|うなぎ|とんかつ|燒鳥|焼鳥|蕎麥|天ぷら|刺身|定食/i],
  ['義式', /義大利|義式|pasta|pizza|trattoria|ristorante|osteria|italian|披薩|意麵|燉飯|risotto|gelato/i],
  ['中式', /中式|粵|港式|川菜|江浙|點心|dim sum|chinese|麵館|餃|牛肉麵|滷肉|熱炒/i], ['台式', /小吃|台菜|臺菜|夜市|豆漿|便當|滷|蚵仔|雞排/i],
  ['韓式', /韓式|korean|韓國|烤肉|炸雞|bibimbap/i], ['泰式', /泰式|thai|泰國/i], ['越南', /越南|vietnam|pho|河粉/i], ['法式', /法式|french|bistro|brasserie/i],
  ['美式', /burger|漢堡|bbq|barbecue|steak|牛排|american|diner/i], ['火鍋', /火鍋|hot ?pot|涮|鍋物/i], ['燒肉烤肉', /燒肉|烧肉|烤肉|yakiniku|炭烤|燒烤/i], ['早午餐', /brunch|早午餐|breakfast|早餐/i],
  ['素食', /素食|vegan|vegetarian|蔬食/i], ['海鮮', /海鮮|seafood|生蠔|oyster/i]
];
const KIND_KW = [
  ['咖啡', /cafe|café|coffee|咖啡|珈琲|espresso|roaster|焙煎/i], ['酒吧', /\bbar\b|pub\b|酒吧|酒館|調酒|cocktail|brewery|啤酒|wine|葡萄酒/i],
  ['甜點', /dessert|甜點|蛋糕|bakery|烘焙|麵包|冰淇淋|patisserie|pastry|豆花|sweets|巧克力/i],
  ['景點', /museum|park\b|temple|博物館|美術館|公園|寺|廟|夜市|觀景|展覽|步道|海灘|beach|教堂|castle|古蹟|garden|tower|塔|景點|山/i],
  ['住宿', /hotel|hostel|民宿|旅館|飯店|resort|\binn\b|ryokan|旅店/i], ['購物', /mall|shop|store|商場|市集|百貨|outlet|market|超市|書店|bookstore|選物/i]
];
const STOP = ['餐廳', '餐厅', 'restaurant', '好吃', '美食', '推薦', '附近', '店'];
const COLOR = { 餐廳: '#B07A5C', 咖啡: '#8C7458', 酒吧: '#7E7499', 甜點: '#AD7F8E', 書店: '#4E7C8C', 景點: '#6C8F73', 住宿: '#6F85A3', 購物: '#7B8F8C', 其他: '#8A8F98' };
/* 線條圖示（單色、低彩度），取代彩色 emoji */
const ICON_PATH = {
  餐廳: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 3c-2 1.5-3 4-3 7 0 2 1 3 3 3v8"/>',
  咖啡: '<path d="M5 8h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8zM16 9h2a2.5 2.5 0 0 1 0 5h-2M8 3v2M12 3v2"/>',
  酒吧: '<path d="M4 4h16l-8 9-8-9zM12 13v7M8 20h8"/>',
  甜點: '<path d="M4 20h16M5 20v-6h14v6M5 14c2 0 2-2 3.5-2S11 14 12 14s1.5-2 3.5-2S17 14 19 14M12 12V8M12 5.5v.5"/>',
  書店: '<path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM5 17a3 3 0 0 1 3-3h10"/>',
  景點: '<path d="M3 19l6-10 4 6 2-3 6 7H3z"/>',
  住宿: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5h.01"/>',
  購物: '<path d="M5 8h14l-1 12H6L5 8zM9 8V6a3 3 0 0 1 6 0v2"/>',
  其他: '<path d="M12 21s6-5.5 6-11a6 6 0 0 0-12 0c0 5.5 6 11 6 11z"/><circle cx="12" cy="10" r="2"/>',
  walk: '<circle cx="13" cy="4.5" r="1.7"/><path d="M12 8l-3 3 1 4-2 6M12 8l3 3 2 1M11 15l3 2 1 4"/>',
  drive: '<path d="M4 15v-3l2-5h12l2 5v3M4 15h16M4 15v3h3v-3M20 15v3h-3v-3M7.5 12h.01M16.5 12h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01"/>',
  locate: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>'
};
const svg = (k, size = 18, color = 'currentColor') => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATH[k] || ICON_PATH.其他}</svg>`;
const EMO_CUISINE = { 日式: '🍣', 義式: '🍝', 中式: '🥟', 台式: '🍜', 韓式: '🥘', 泰式: '🌶️', 越南: '🍜', 東南亞: '🍛', 印度: '🍛', 法式: '🥐', 西式: '🍽️', 美式: '🍔', 墨西哥: '🌮', 中東: '🥙', 素食: '🥗', 海鮮: '🦐', 燒肉烤肉: '🥩', 火鍋: '🍲', 早午餐: '🍳' };
const EMO_KIND = { 餐廳: '🍽️', 咖啡: '☕', 酒吧: '🍸', 甜點: '🍰', 景點: '🏞️', 住宿: '🛏️', 購物: '🛍️', 其他: '📌' };
const GENERIC = new Set(['酸辣湯', '炸醬麵', '炸醬面', '牛肉', '水餃', '湯包', 'leaner', '餐廳', '美食', '料理', '餐飲', '景點', '旅遊', '觀光', '商店', '店家', '其他']);
function guessCats(p) {
  const t = [p.name, p.note, p.address, (p.tags || []).join(' ')].join(' ');
  const cuisine = KW.filter(([, rx]) => rx.test(t)).map(x => x[0]);
  let kind = (KIND_KW.find(([, rx]) => rx.test(t)) || [])[0];
  if (!kind) kind = cuisine.length ? '餐廳' : '其他';
  return [kind].concat(cuisine.slice(0, 2));
}
function deriveCats(p) {          // AI 判斷的優先，沒有才用關鍵字；書店另外獨立成一類
  if (BOOK_RX.test(p.name || '') && !/咖啡|cafe|café|餐|食|麵|飯/i.test(p.name || '')) return ['書店'];
  if (p.kind) { const c = [p.kind]; if (p.cuisine && p.cuisine !== '無') c.push(p.cuisine); return c; }
  return guessCats(p);
}
const kindOf = p => (p.cats || []).find(c => KINDS.includes(c)) || '其他';
const emojiOf = p => `<span class="ki">${svg(kindOf(p), 17, COLOR[kindOf(p)])}</span>`;     // 種類圖示（線條、低彩度）
/* 小項（一鍵篩選）：把同類合併，避免一長串。餐飲用固定的幾組；景點用最常見的關鍵字 */
const hasC = (p, ...cs) => cs.some(c => (p.cats || []).includes(c));
const isTofu = p => /豆花/.test(p.name) || (p.tags || []).some(t => /豆花/.test(t));
const FOOD_GROUPS = [
  ['日式', p => hasC(p, '日式')], ['台／中式', p => hasC(p, '台式', '中式')], ['豆花', isTofu],
  ['咖啡', p => kindOf(p) === '咖啡'], ['甜點', p => kindOf(p) === '甜點' && !isTofu(p)], ['義式', p => hasC(p, '義式')], ['西餐', p => hasC(p, '法式', '西式', '美式', '墨西哥', '中東')],
  ['亞洲', p => hasC(p, '韓式', '泰式', '越南', '東南亞', '印度')], ['火鍋燒肉', p => hasC(p, '火鍋', '燒肉烤肉')], ['酒吧', p => kindOf(p) === '酒吧'],
  ['早午餐', p => hasC(p, '早午餐')], ['素食', p => hasC(p, '素食')], ['海鮮', p => hasC(p, '海鮮')]
];
(() => { const order = ['日式', '台／中式', '義式', '西餐', '亞洲', '火鍋燒肉', '豆花', '咖啡', '甜點', '早午餐', '素食', '海鮮', '酒吧'], r = l => { const i = order.indexOf(l); return i < 0 ? 11.5 : i; }; FOOD_GROUPS.sort((a, b) => r(a[0]) - r(b[0])); })();      // 豆花、咖啡、甜點接在燒肉後面，酒吧放最後
const OTHER_GROUPS = [['住宿', p => kindOf(p) === '住宿'], ['購物', p => kindOf(p) === '購物']];
let GROUP_CACHE = {};
function groupsFor(cat) {          // 回傳 [[標籤, 判斷函式, 數量]…]，數量由多到少，每個至少 3 家，最多 9 個
  const key = cat + '|' + PLACES.length; if (GROUP_CACHE[key]) return GROUP_CACHE[key];
  const pool = PLACES.filter(p => cat === '全部' || catOf(p) === cat);
  let defs = cat === '餐飲' ? FOOD_GROUPS : cat === '其他' ? OTHER_GROUPS : cat === '全部' ? FOOD_GROUPS.concat(OTHER_GROUPS) : [];
  if (cat === '景點' || (cat === '其他' && true)) {
    const cnt = new Map();
    pool.forEach(p => (p.tags || []).forEach(t => { if (/[一-鿿]/.test(t) && t.length >= 2 && t.length <= 4 && !GENERIC.has(t)) cnt.set(t, (cnt.get(t) || 0) + 1); }));
    const extra = [...cnt].filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t]) => [t, p => (p.tags || []).includes(t)]);
    defs = defs.concat(extra);
  }
  let out = defs.map(([l, f]) => [l, f, pool.filter(f).length]).filter(g => g[2] >= 3);
  if (cat !== '餐飲' && cat !== '全部') out.sort((a, b) => b[2] - a[2]);        // 餐飲、全部：照上面固定的順序（最愛的在前）；景點、其他：多的在前
  out = out.slice(0, 12);
  GROUP_CACHE = { [key]: out }; return out;
}
const subMatch = p => { const gs = groupsFor(UI.cat); return UI.subs.some(l => { const g = gs.find(x => x[0] === l); return g && g[1](p); }); };

/* ---------- 距離／營業時間／加入時間 ---------- */
function dist(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = m => m == null ? '' : m < 950 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
/* hours 格式跟 Google Places 一樣：{periods:[{open:{day,hour,minute},close:{day,hour,minute}}]}，day 0＝週日。補上營業時間資料後這裡就會生效 */
function isOpenNow(p, now = new Date()) {
  const per = p.hours && p.hours.periods;
  if (!per || !per.length) return null;
  if (per.length === 1 && !per[0].close) return true;
  const t = now.getDay() * 1440 + now.getHours() * 60 + now.getMinutes();
  return per.some(x => {
    if (!x.open || !x.close) return false;
    const a = x.open.day * 1440 + x.open.hour * 60 + (x.open.minute || 0);
    let b = x.close.day * 1440 + x.close.hour * 60 + (x.close.minute || 0);
    if (b <= a) b += 7 * 1440;
    return (t >= a && t < b) || (t + 7 * 1440 >= a && t + 7 * 1440 < b);
  });
}
const ccName = c => { try { return new Intl.DisplayNames(['zh-TW'], { type: 'region' }).of(c) || c; } catch (e) { return c; } };
const hasHours = () => PLACES.some(p => p.hours && p.hours.periods);
const monthsAgo = d => { if (!d) return null; const [y, m] = d.split('-').map(Number), n = new Date(); return (n.getFullYear() - y) * 12 + (n.getMonth() + 1 - m) - (n.getDate() < (+d.slice(8, 10) || 1) && d.length > 7 ? 1 : 0); };
const agoLabel = d => { const m = monthsAgo(d); return m == null ? '' : m <= 0 ? '本月加入' : m < 12 ? `${m} 個月前加入` : `${Math.floor(m / 12)} 年前加入`; };
/* 依交通方式把「幾分鐘」換算成直線距離（大概就好）：步行約 70 m／分（含繞路）、開車市區約 450 m／分 */
const MODES = { walk: { icon: '', name: '步行', mpm: 70, times: [[5], [10], [15], [20], [20, 1]] }, drive: { icon: '', name: '開車', mpm: 450, times: [[10], [15], [20], [25], [30], [30, 1]] } };
const timeLimit = () => UI.tm * MODES[UI.mode].mpm;
const tLabel = (m, plus) => plus ? `${m}分以上` : `${m}分內`;
const scopeLabel = v => v === 'view' ? '此區域' : v === 'all' ? '全部' : `${MODES[UI.mode].name} ${UI.tplus ? UI.tm + ' 分鐘以上' : UI.tm + ' 分鐘內'}`;
function setMode(m) {                                  // 換交通方式：盡量保留「差不多的距離」→ 選最接近的時間
  const meters = timeLimit(); UI.mode = m;
  const ts = MODES[m].times.filter(t => !t[1]).map(t => t[0]);
  UI.tm = ts.reduce((a, b) => Math.abs(b * MODES[m].mpm - meters) < Math.abs(a * MODES[m].mpm - meters) ? b : a);
  if (UI.tplus) UI.tm = MODES[m].times[MODES[m].times.length - 1][0];
}
const ADDED = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 };

/* ---------- 搜尋與篩選 ---------- */
/* 搜尋用 Fuse.js（Apache-2.0）做模糊比對：名稱、AI 關鍵字（例：鰻魚飯→鰻魚、丼飯、日式）、備註、地址、清單。多個詞要全部符合 */
function buildIndex() {
  FUSE = new Fuse(PLACES.map(p => ({ id: p.id, name: p.name, tags: (p.tags || []).join(' '), dishes: (p.dishes || []).join(' '), cats: (p.cats || []).join(' '), note: p.note || '', address: p.address || '', lists: (p.lists || []).join(' '), cc: p.cc ? ccName(p.cc) : '' })),
    { keys: [{ name: 'name', weight: 3 }, { name: 'tags', weight: 2.5 }, { name: 'dishes', weight: 3 }, { name: 'cats', weight: 1.5 }, { name: 'note', weight: 1.5 }, { name: 'address', weight: 1 }, { name: 'lists', weight: .5 }, { name: 'cc', weight: .5 }],
      threshold: 0.3, ignoreLocation: true, minMatchCharLength: 1 });
}
let SEARCH_CACHE = { q: null, ids: null };
function searchIds(q) {
  if (SEARCH_CACHE.q === q + '|' + PLACES.length) return SEARCH_CACHE.ids;
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean).map(t => STOP.reduce((s, w) => s.length > w.length ? s.replace(w, '') : s, t)).filter(Boolean);
  let ids = null;
  if (tokens.length) {
    if (!FUSE) buildIndex();
    tokens.forEach(t => {
      const hit = new Set(FUSE.search(t, { limit: 3000 }).map(r => r.item.id));
      ids = ids ? new Set([...ids].filter(x => hit.has(x))) : hit;
    });
  }
  SEARCH_CACHE = { q: q + '|' + PLACES.length, ids };
  return ids;
}
const openAt = () => { const d = new Date(); if (UI.openAt != null) d.setHours(UI.openAt, 0, 0, 0); return d; };      // 營業中：現在，或今天的某個整點
const openLabel = () => UI.openAt != null ? `${String(UI.openAt).padStart(2, '0')}:00 營業中` : '營業中';
function visible(noView) {
  const ref = ME || (window.map ? map.getCenter() : null);
  let out = PLACES.map(p => Object.assign({}, p, { d: ref ? dist(ref, p) : null }));
  const ids = UI.q ? searchIds(UI.q) : null;
  if (ids) out = out.filter(p => ids.has(p.id));
  if (UI.cat !== '全部') out = out.filter(p => catOf(p) === UI.cat);
  if (UI.subs.length) out = out.filter(subMatch);
  if (!noView && UI.scope === 'view' && window.map) { const b = map.getBounds(); out = out.filter(p => b.contains([p.lat, p.lng])); }
  else if (UI.scope === 'time') { const lim = timeLimit(); out = out.filter(p => p.d != null && (UI.tplus ? p.d > lim : p.d <= lim)); }
  if (UI.added) out = out.filter(p => { const m = monthsAgo(p.saved); return m != null && m <= ADDED[UI.added]; });
  if (UI.countries && UI.countries.length) out = out.filter(p => UI.countries.includes(p.cc));
  if (UI.lists.length) out = out.filter(p => (p.lists || []).some(l => UI.lists.includes(l)));
  if (UI.open) { const at = openAt(); out = out.filter(p => isOpenNow(p, at) === true); }
  return out.sort((a, b) => (a.d == null) - (b.d == null) || a.d - b.d);
}

/* ---------- 下方面板：跟著手指滑、放開後吸附到「縮小／一半／全開」三個高度（像 Google 地圖） ---------- */
let sheetH = 300, sheetState = 'half';
const snaps = () => { const H = window.innerHeight, full = H - 70; return { peek: Math.min($('card').hidden ? 130 : Math.min($('grab').offsetHeight + $('card').scrollHeight + 12 + (window.innerHeight < 700 ? 0 : 0), Math.round(H * 0.62)), full), half: Math.round(H * 0.46), full }; };
function applySheet(h, animate) {
  const el = $('sheet'), full = window.innerHeight - 70;
  sheetH = h;
  el.classList.toggle('drag', !animate);
  el.style.transform = `translateY(${full - h}px)`;
  document.documentElement.style.setProperty('--vis', Math.max(h, 0) + 'px');
  if (animate) document.documentElement.style.setProperty('--cardmax', Math.max(h - 70, 120) + 'px');      // 拖動中不改（避免每一格都重排卡片）
  const isFull = h >= full - 2;
  el.classList.toggle('full', isFull);
  $('fab').classList.toggle('hide', isFull);
  if (typeof PICK !== 'undefined' && PICK) updatePickHint();
}
function setSheet(state) {
  sheetState = state; applySheet(snaps()[state], true);
  if (AUTOCENTER && ME) setTimeout(() => centerOn(ME.lat, ME.lng, map.getZoom(), false), 280);
}
(function () {
  let d = null;
  const isFull = () => sheetH >= window.innerHeight - 70 - 2;
  function down(e) {
    if (e.button > 0) return;
    if (e.currentTarget.id === 'list' && isFull()) return;                     // 全開時清單自己捲動
    if (e.target.closest('#card button, #card a')) return;
    if (e.target.closest('.pklist')) return;                                    // 停車場清單自己捲動
    d = { y0: e.clientY, h0: sheetH, t0: performance.now(), moved: false, captured: false, el: e.currentTarget, id: e.pointerId, last: e.clientY, lt: performance.now(), v: 0 };
    if (e.currentTarget.id !== 'list') { try { e.currentTarget.setPointerCapture(e.pointerId); d.captured = true; } catch (x) { } }   // 把手與卡片一按下就抓住手指（滑鼠也不會在移出範圍時斷掉）；清單要等真的拖動才抓，點選項目才不會被攔截
  }
  function move(e) {
    if (!d || e.pointerId !== d.id) return;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < 8) return;
    if (!d.moved) { d.moved = true; try { d.el.setPointerCapture(e.pointerId); d.captured = true; } catch (x) { } $('sheet').classList.add('drag'); }
    const now = performance.now(); d.v = (e.clientY - d.last) / Math.max(1, now - d.lt); d.last = e.clientY; d.lt = now;   // 手指速度（px/ms）
    const s = snaps(); applySheet(Math.max(s.peek - 40, Math.min(s.full, d.h0 - dy)), false);
  }
  function up(e) {
    if (!d || e.pointerId !== d.id) return;
    const cur = d; d = null;
    if (!cur.moved) {                                                           // 點一下：把手區在「一半」與「全開」之間切換
      if (cur.el.id === 'grab') setSheet(sheetState === 'full' ? 'half' : sheetState === 'half' ? 'full' : 'half');
      return;
    }
    const s = snaps(), target = sheetH - cur.v * 180;                           // 依速度往前推一段，甩一下就能跳到下一格
    const best = Object.entries({ peek: s.peek, half: s.half, full: s.full }).sort((a, b) => Math.abs(a[1] - target) - Math.abs(b[1] - target))[0][0];
    setSheet(best);
  }
  ['grab', 'card', 'list'].forEach(id => { const el = $(id); el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); });
  /* 全開時清單已捲到最上面，再往下拉就把面板收下去（像 Google 地圖），不用特地去抓上面的把手 */
  (function () {
    const list = $('list'); let t = null;
    list.addEventListener('touchstart', e => { t = e.touches.length === 1 ? { y0: e.touches[0].clientY, h0: sheetH, on: false, last: e.touches[0].clientY, lt: performance.now(), v: 0, top: list.scrollTop <= 0 } : null; }, { passive: true });
    list.addEventListener('touchmove', e => {
      if (!t) return; const y = e.touches[0].clientY, dy = y - t.y0;
      if (!t.on) { if (isFull() && t.top && list.scrollTop <= 0 && dy > 8) { t.on = true; t.y0 = y; t.h0 = sheetH; $('sheet').classList.add('drag'); } else return; }
      e.preventDefault();
      const now = performance.now(); t.v = (y - t.last) / Math.max(1, now - t.lt); t.last = y; t.lt = now;
      const s = snaps(); applySheet(Math.max(s.peek - 40, Math.min(s.full, t.h0 - (y - t.y0))), false);
    }, { passive: false });
    const end = () => { if (!t || !t.on) { t = null; return; } const s = snaps(), target = sheetH - t.v * 180; t = null;
      setSheet(Object.entries({ peek: s.peek, half: s.half, full: s.full }).sort((a, b) => Math.abs(a[1] - target) - Math.abs(b[1] - target))[0][0]); };
    list.addEventListener('touchend', end); list.addEventListener('touchcancel', end);
  })();
  window.addEventListener('resize', () => setSheet(sheetState));
})();

/* ---------- 地圖：OpenStreetMap 底圖（調淡）、Leaflet.markercluster（MIT）把密集的點聚合成數字 ---------- */
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([25.04, 121.55], 13);
window.map = map;
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 44, disableClusteringAtZoom: 17, spiderfyOnMaxZoom: true, chunkedLoading: true }).addTo(map);
let meMarker = null, meCircle = null, markers = new Map();
const syncZoomClass = () => $('map').classList.toggle('z16', map.getZoom() >= 16);
map.on('zoomend', syncZoomClass); syncZoomClass();

/* 讓「目標點」落在地圖「看得到的區域」正中間（上面有搜尋列、下面有面板，不是整個畫面的正中間） */
const visCenter = () => { const c = map.getCenter(), z = map.getZoom(), pt = map.project(c, z).subtract([0, visibleCenterOffset()]), u = map.unproject(pt, z); return { lat: u.lat, lng: u.lng }; };      // 看得到的地圖區域的正中間（不是整個螢幕的中間）
function visibleCenterOffset() {
  const top = $('top').offsetHeight, bottom = sheetH, H = window.innerHeight;
  return H / 2 - (top + (H - top - bottom) / 2);
}
function centerOn(lat, lng, zoom, animate) {
  const z = zoom || map.getZoom(), pt = map.project([lat, lng], z).add([0, visibleCenterOffset()]), c = map.unproject(pt, z);
  if (animate) map.flyTo(c, z, { duration: .6 }); else map.setView(c, z, { animate: false });
}
function fitAll(list) {
  if (!list.length) return;
  map.fitBounds(list.map(p => [p.lat, p.lng]), { paddingTopLeft: [30, $('top').offsetHeight + 10], paddingBottomRight: [30, sheetH + 10], maxZoom: 15 });
}

function markerIcon(p) {
  return L.divIcon({ className: 'mk' + (p.id === SELECTED ? ' sel' : ''), html: `<span style="border-color:${COLOR[kindOf(p)]}">${svg(kindOf(p), 18, COLOR[kindOf(p)])}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] });
}
const shortName = n => String(n).replace(/[（(].*$/, '').trim().slice(0, 9);
let MARK_SIG = '';
function drawMarkers(list) {
  const sig = list.length + ':' + list.map(p => p.id).join(',');
  if (sig === MARK_SIG) return;            // 只是平移地圖時標記沒變，不要整批重畫（這是滑動順暢的關鍵）
  MARK_SIG = sig;
  cluster.clearLayers(); markers = new Map();
  const arr = list.map(p => {
    const m = L.marker([p.lat, p.lng], { icon: markerIcon(p), keyboard: false });
    m.bindTooltip(esc(shortName(p.name)), { permanent: true, direction: 'bottom', offset: [0, 14], className: 'lbl' });
    m.on('click', () => select(p, false)); markers.set(p.id, m); return m;
  });
  cluster.addLayers(arr);
}
function setRate(id, n) {
  const cur = rating(id);
  RATE[id] = { n: cur === n ? null : n, t: Date.now() };             // 再點一次同樣的＝取消評分
  store.set('rate:v2', RATE); ratesDirty();
  const p = PLACES.find(x => x.id === id); if (p && !$('card').hidden) showCard(Object.assign({}, p, { d: ME ? dist(ME, p) : null }));
  render();
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200); }
/* 在目前的篩選結果裡隨機挑一間：沒評分的也會抽（權重 1）、2 星（權重 2）、3 星（權重 3）；評 0 星（不推薦）或 1 星的不抽 */
let LAST_PICK = null;
function randomPick() {
  const pool = visible().filter(p => { const r = rating(p.id); return !p.closed && (r == null || r >= 2); });
  if (!pool.length) { toast('目前篩選條件下沒有可以抽的地點（0、1 星的不抽）。'); return; }
  const cand = pool.length > 1 ? pool.filter(p => p.id !== LAST_PICK) : pool;
  const w = p => { const r = rating(p.id); return r == null ? 1 : r; };
  let x = Math.random() * cand.reduce((a, p) => a + w(p), 0), p = cand[cand.length - 1];
  for (const c of cand) { x -= w(c); if (x <= 0) { p = c; break; } }
  LAST_PICK = p.id; showPick(p, pool.length);
}
/* 抽到的店：用小卡片顯示，地圖不動（跳過去會把目前的搜尋範圍弄亂）；要看再按「在地圖看」 */
let PICK = null, pickMk = null;
function areaOf(p) {         // 「信義區莊敬路」：從地址抓出區＋路（大概就好）；國外或抓不到就用地址前段
  const a = String(p.address || ''); if (!a) return '';
  const dm = a.match(/([^\s市縣區鄉鎮,，\d]{1,3}[區鄉鎮])/);
  if (dm) { const rest = a.slice(a.indexOf(dm[1]) + dm[1].length).replace(/^[^\d\s,，]{1,4}[里村]/, ''), rm = rest.match(/^([^\d\s,，]{1,10}?(?:路|街|大道))/); return dm[1] + (rm ? rm[1] : ''); }
  return (p.cc ? ccName(p.cc) + ' ' : '') + a.split(/[,，]/).slice(0, 2).join(' ').slice(0, 24);
}
const compass = (dx, dy) => ['北', '東北', '東', '東南', '南', '西南', '西', '西北'][Math.round(Math.atan2(dx, -dy) / (Math.PI / 4) + 8) % 8];
function updatePickHint() {        // 地圖上亮一個閃爍的燈；如果它在目前畫面外，就在畫面邊緣放一個指向它的箭頭（地圖不用動）
  const el = $('pickdir');
  if (!PICK || $('pick').hidden) { el.hidden = true; if (pickMk) { map.removeLayer(pickMk); pickMk = null; } return; }
  if (!pickMk) pickMk = L.marker([PICK.lat, PICK.lng], { icon: L.divIcon({ className: 'pickbeacon', html: '<i></i><i></i><b></b>', iconSize: [0, 0] }), interactive: false, zIndexOffset: 2000 }).addTo(map);
  else pickMk.setLatLng([PICK.lat, PICK.lng]);
  const W = window.innerWidth, top = $('pick').getBoundingClientRect().bottom + 10, bot = window.innerHeight - sheetH - 14, pt = map.latLngToContainerPoint([PICK.lat, PICK.lng]);
  if (pt.x > 20 && pt.x < W - 20 && pt.y > top && pt.y < bot) { el.hidden = true; return; }
  const cx = W / 2, cy = (top + bot) / 2, dx = pt.x - cx, dy = pt.y - cy, hw = W / 2 - 34, hh = Math.max((bot - top) / 2 - 20, 10), t = Math.min(hw / Math.max(Math.abs(dx), 1e-6), hh / Math.max(Math.abs(dy), 1e-6));
  el.style.left = (cx + dx * t) + 'px'; el.style.top = (cy + dy * t) + 'px'; el.hidden = false;
  el.innerHTML = `<svg viewBox="0 0 24 24" width="30" height="30" style="transform:rotate(${Math.atan2(dy, dx) * 180 / Math.PI}deg)"><path d="M3 12h14M12 5l7 7-7 7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${compass(dx, dy)} ${fmtDist(dist(map.getCenter(), PICK))}</span>`;
}
map.on('move', updatePickHint);
const pickStars = id => `<button data-ps="0" class="no${rating(id) === 0 ? ' on' : ''}" aria-label="不推薦">🚫</button>${[1, 2, 3].map(k => `<button data-ps="${k}" class="${(rating(id) || 0) >= k ? 'on' : ''}" aria-label="${k} 星">★</button>`).join('')}`;
function showPick(p, n) {
  PICK = p; closeSearch(); $('opts').hidden = true;
  const o = todayHours(p), r = rating(p.id), tags = [...new Set(p.cats || [])].slice(0, 3);
  $('pick').innerHTML = `<div class="pk-h"><span class="pk-n">從 ${n} 間裡抽到</span><button data-pa="x" aria-label="關閉">✕</button></div>` +
    `<div class="pk-t">${emojiOf(p)} ${esc(p.name)}</div>` + (areaOf(p) ? `<div class="pk-a">📍 ${esc(areaOf(p))}</div>` : '') +
    `<div class="pk-m">${tags.map(c => `<span class="tag">${esc(c)}</span>`).join('')}${p.grating ? `<span class="gr">⭐ ${p.grating}<small>(${p.gn || ''})</small></span>` : ''}${p.price ? `<span class="pr">${esc(p.price)}</span>` : ''}${esc(fmtDist(p.d))}</div>` +
    (o ? `<div class="pk-m">${o}</div>` : '') + (p.dishes && p.dishes.length ? `<div class="pk-m dishes">${esc(p.dishes.slice(0, 3).join('、'))}</div>` : '') +
    `<div class="stars pk-s">${pickStars(p.id)}</div>` +
    `<div class="pk-b"><button data-pa="again">🎲 再抽</button><button data-pa="see">在地圖看</button><a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank" rel="noopener">導航</a></div>`;
  $('pick').hidden = false; updatePickHint();
}
$('pick').addEventListener('click', e => {
  const st = e.target.closest('[data-ps]'); if (st && PICK) { setRate(PICK.id, +st.dataset.ps); $('pick').querySelector('.pk-s').innerHTML = pickStars(PICK.id); return; }
  const b = e.target.closest('[data-pa]'); if (!b) return;
  if (b.dataset.pa === 'x') { $('pick').hidden = true; PICK = null; updatePickHint(); } else if (b.dataset.pa === 'again') randomPick();
  else if (b.dataset.pa === 'see' && PICK) { const p = PICK; $('pick').hidden = true; select(p); }
});

/* ---------- 共用評分：存在你自己的 GitHub「私人」倉庫的 ratings.json，你和太太的手機都讀寫同一份 ---------- */
const GH = { repo: () => store.get('rate:repo', 'nick08101112-collab/my-place-ratings'), token: () => store.get('rate:token', '') };
let RATE_SHA = null, RATE_DIRTY = false, ratePushT = null, ratePushing = false;
const b64 = t => btoa(unescape(encodeURIComponent(t)));
const unb64 = t => decodeURIComponent(escape(atob(String(t).replace(/\s/g, ''))));
const rateInfo = t => { const el = $('rateInfo'); if (el) el.textContent = t; };
function mergeRatings(remote) {            // 每個地點取時間較新的那筆
  let changed = false;
  Object.entries(remote || {}).forEach(([id, r]) => { const l = RATE[id]; if (r && typeof r.t === 'number' && (!l || r.t > l.t)) { RATE[id] = { n: r.n == null ? null : Math.max(0, Math.min(3, +r.n)), t: r.t }; changed = true; } });
  if (changed) store.set('rate:v2', RATE);
  return changed;
}
const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${GH.repo()}/contents/${path}`, Object.assign({ cache: 'no-store' }, opt, { headers: Object.assign({ Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GH.token(), 'X-GitHub-Api-Version': '2022-11-28' }, opt.headers || {}) }));
async function pullRatings() {
  const r = await gh('ratings.json');
  if (r.status === 404) { RATE_SHA = null; return true; }
  if (r.status === 401 || r.status === 403) throw new Error('金鑰不對或沒有權限（請確認倉庫與權限：Contents 讀寫）');
  if (!r.ok) throw new Error('GitHub 回應 ' + r.status);
  const j = await r.json(); RATE_SHA = j.sha;
  if (mergeRatings(JSON.parse(unb64(j.content)).r)) { render(); if (!$('card').hidden && SELECTED) { const p = PLACES.find(x => x.id === SELECTED); if (p) showCard(Object.assign({}, p, { d: ME ? dist(ME, p) : null })); } }
  return true;
}
async function pushRatings(retry = 0) {
  const body = { message: 'ratings', content: b64(JSON.stringify({ v: 1, r: RATE })) }; if (RATE_SHA) body.sha = RATE_SHA;
  const r = await gh('ratings.json', { method: 'PUT', body: JSON.stringify(body) });
  if ((r.status === 409 || r.status === 422) && retry < 3) { await pullRatings(); return pushRatings(retry + 1); }     // 對方剛好也改了 → 先合併再送
  if (!r.ok) throw new Error('上傳失敗 ' + r.status);
  RATE_SHA = (await r.json()).content.sha; RATE_DIRTY = false;
}
async function syncRatings(manual) {
  if (!GH.token()) { if (manual) rateInfo('請先輸入金鑰。'); return; }
  if (ratePushing) return; ratePushing = true;
  try {
    rateInfo('同步中…'); await pullRatings();
    if (RATE_DIRTY || manual) { await pushRatings(); }
    rateInfo(`已同步 ${new Date().toLocaleTimeString()}（${Object.values(RATE).filter(x => x.n != null).length} 筆評分）`);
  } catch (e) { rateInfo('評分同步失敗（可能沒有網路，已存在手機，之後會自動再試）：' + e.message); }
  finally { ratePushing = false; }
}
function ratesDirty() { RATE_DIRTY = true; clearTimeout(ratePushT); if (GH.token()) ratePushT = setTimeout(() => syncRatings(false), 1500); }
window.addEventListener('online', () => { if (RATE_DIRTY) syncRatings(false); });

function todayHours(p, now = new Date()) {
  const per = p.hours && p.hours.periods; if (!per || !per.length) return '';
  const o = isOpenNow(p, now), tag = o === true ? '<b style="color:#16A34A">營業中</b>' : o === false ? '<b style="color:#B91C1C">休息中</b>' : '';
  if (per.length === 1 && !per[0].close) return tag + '・24 小時營業';
  const f = x => String(x.hour).padStart(2, '0') + ':' + String(x.minute || 0).padStart(2, '0');
  const today = per.filter(x => x.open && x.open.day === now.getDay() && x.close).sort((a, b) => a.open.hour - b.open.hour).map(x => f(x.open) + '–' + f(x.close));
  return tag + '・' + (today.length ? '今天 ' + today.join('、') : '今天沒有營業');
}
function showCard(p) {
  const g = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
  const meta = [fmtDist(p.d), p.cc ? ccName(p.cc) : '', (p.lists || []).join('、'), agoLabel(p.saved)].filter(Boolean).join(' · ');
  $('card').innerHTML = `<button class="x" id="cardX" aria-label="關閉">✕</button><div class="t">${emojiOf(p)} ${esc(p.name)}</div>` +
    `<div class="m">${(p.cats || []).map(c => `<span class="tag">${esc(c)}</span>`).join('')}${p.grating ? `<span class="gr">⭐ ${p.grating}<small>(${p.gn || ''})</small></span>` : ''}${p.closed ? '<span class="tag" style="background:#FEE2E2;color:#B91C1C">已歇業</span>' : ''}${p.price ? `<span class="pr">${esc(p.price)}</span>` : ''}${esc(meta)}</div>` +
    (p.dishes && p.dishes.length ? `<div class="dishes">熱門：${esc(p.dishes.join('、'))}</div>` : '') +
    (todayHours(p) ? `<div class="m">${todayHours(p)}</div>` : '') +
    (p.address ? `<div class="m">${esc(p.address)}</div>` : '') + (p.note ? `<div class="m">備註：${esc(p.note)}</div>` : '') +
    `<div class="stars"><button data-star="0" class="no${rating(p.id) === 0 ? ' on' : ''}" aria-label="不推薦" title="不推薦（抽籤不會抽到）">🚫</button>${[1, 2, 3].map(k => `<button data-star="${k}" class="${(rating(p.id) || 0) >= k ? 'on' : ''}" aria-label="${k} 星">★</button>`).join('')}</div>` +
    `<div class="card-actions"><a class="go" href="${g}" target="_blank" rel="noopener">導航</a><button data-act="pk">🅿️ 停車場</button>${safeUrl(p.url) ? `<a href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener">Google 地圖頁</a>` : ''}${p.gid ? '<button class="rm" data-act="rm">移除</button>' : ''}</div>` + pkHtml(p.id);
  $('card').hidden = false;
}
function select(p, fly = true) {
  if (!$('pick').hidden) { $('pick').hidden = true; PICK = null; updatePickHint(); }
  if (PK && PK.pid !== p.id) clearPk(); GS_SEL = null;
  const prev = SELECTED; SELECTED = p.id;
  [prev, p.id].forEach(id => { const m = markers.get(id), pp = PLACES.find(x => x.id === id); if (m && pp) { m.setIcon(markerIcon(pp)); m.setZIndexOffset(id === p.id ? 1000 : 0); } });
  showCard(Object.assign({}, p, { d: p.d != null ? p.d : (ME ? dist(ME, p) : null) }));
  setSheet('peek');
  const m = markers.get(p.id);
  const go = () => centerOn(p.lat, p.lng, Math.max(map.getZoom(), 16), true);
  try { if (m) cluster.zoomToShowLayer(m, () => { m.setIcon(markerIcon(p)); }); } catch (e) { /* 標記還在分批載入時略過 */ }
  setTimeout(go, 60);
  const L_ = $('list');
  L_.querySelectorAll('.pl').forEach(el => el.classList.toggle('sel', el.dataset.id === p.id));
  let row = [...L_.querySelectorAll('.pl')].find(el => el.dataset.id === p.id);
  if (!row) {   // 不在目前列出的名單裡（例如超過 200 筆）→ 插到最上面
    L_.insertAdjacentHTML('afterbegin', listRow(Object.assign({}, p, { d: p.d != null ? p.d : (ME ? dist(ME, p) : null) })));
    row = L_.firstElementChild;
  }
  L_.scrollTop = Math.max(0, row.offsetTop - 4);   // 清單捲到被選的那一列
}
function closeCard() {
  clearPk(); GS_SEL = null;
  const prev = SELECTED; SELECTED = null; $('card').hidden = true;
  const m = markers.get(prev), pp = PLACES.find(x => x.id === prev); if (m && pp) m.setIcon(markerIcon(pp));
  setSheet('half');
}

/* ---------- 畫面 ---------- */
function renderSeg() {
  const n = c => c === '全部' ? PLACES.length : PLACES.filter(p => catOf(p) === c).length;
  $('seg').innerHTML = TOP_CATS.filter(c => c === '全部' || c === UI.cat || n(c) > 0).map(c => `<button data-cat="${c}" class="${UI.cat === c ? 'on' : ''}">${c} <small>${n(c)}</small></button>`).join('');
}
function renderDist() {
  const m = MODES[UI.mode], on = (sc, t, pl) => UI.scope === sc && (sc !== 'time' || (UI.tm === t && !!UI.tplus === !!pl));
  $('dchips').innerHTML = `<button class="chip mode" data-d="mode">${svg(UI.mode, 17)} ${m.name} ⇄</button>` +
    `<button class="chip${on('view') ? ' on' : ''}" data-d="view">此區域</button>` +
    m.times.map(([t, pl]) => `<button class="chip${on('time', t, pl) ? ' on' : ''}" data-d="t${t}${pl ? '+' : ''}">${tLabel(t, pl)}</button>`).join('') +
    `<button class="chip${on('all') ? ' on' : ''}" data-d="all">全部</button>`;
}
let rangeCircle = null;
function renderRange() {
  if (rangeCircle) { map.removeLayer(rangeCircle); rangeCircle = null; }
  if (UI.scope === 'time' && !UI.tplus && ME) rangeCircle = L.circle([ME.lat, ME.lng], { radius: timeLimit(), weight: 1.5, color: '#0F7B6C', dashArray: '6 6', fillOpacity: .04, interactive: false }).addTo(map);
}
function setDist(v) {
  if (v === 'mode') { setMode(UI.mode === 'walk' ? 'drive' : 'walk'); if (UI.scope !== 'time') UI.scope = 'time'; toast(`${MODES[UI.mode].name}：${UI.tplus ? UI.tm + ' 分鐘以上' : UI.tm + ' 分鐘內'}（約 ${fmtDist(timeLimit())}）`); }
  else if (v === 'view' || v === 'all') UI.scope = v;
  else { UI.scope = 'time'; UI.tplus = v.endsWith('+'); UI.tm = parseInt(v.slice(1), 10); if (!ME) toast('還沒有你的位置，會以地圖中心計算距離'); }
}
function renderChips() {
  renderDist(); renderRange();
  const gs = groupsFor(UI.cat);
  $('chips').innerHTML =
    (activeFilters() ? `<button class="chip clr" data-k="clear">✕ 清除</button>` : '') +
    gs.map(([t, , n]) => `<button class="chip${UI.subs.includes(t) ? ' on' : ''}" data-sub="${esc(t)}">${esc(t)}<small>${n}</small></button>`).join('');
  const n = UI.lists.length + (UI.countries || []).length + (UI.open ? 1 : 0) + (UI.added ? 1 : 0) + UI.subs.length + (UI.cat !== '全部' ? 1 : 0);
  $('fcount').textContent = n || '';
}
function renderPanel() {
  const seg = (id, opts, cur, multi) => { $(id).innerHTML = opts.map(([v, label, dis]) => `<button data-v="${esc(v)}" class="${(multi ? cur.includes(v) : cur === v) ? 'on' : ''}"${dis ? ' disabled' : ''}>${esc(label)}</button>`).join(''); };
  const cnt = f => PLACES.filter(f).length;
  const mm = MODES[UI.mode];
  seg('fDist', [['view', '此區域']].concat(mm.times.map(([t, pl]) => [`t${t}${pl ? '+' : ''}`, tLabel(t, pl)])).concat([['all', '全部']]), UI.scope === 'time' ? `t${UI.tm}${UI.tplus ? '+' : ''}` : UI.scope, false);
  seg('fMode', [['walk', '🚶 步行'], ['drive', '🚗 開車']], UI.mode, false);
  seg('fAdded', [['', '不限'], ['1m', '最近 1 個月'], ['3m', '3 個月'], ['6m', '半年'], ['1y', '1 年']], UI.added, false);
  const lists = [...new Set(PLACES.flatMap(p => p.lists || []))];
  $('rowList').style.display = lists.length > 1 ? '' : 'none';
  seg('fList', lists.map(l => [l, `${l} ${cnt(p => (p.lists || []).includes(l))}`]), UI.lists, true);
  const ccs = [...new Set(PLACES.map(p => p.cc).filter(Boolean))].sort((a, b) => cnt(p => p.cc === b) - cnt(p => p.cc === a));
  $('rowCountry').style.display = ccs.length > 1 ? '' : 'none';
  seg('fCountry', ccs.map(c => [c, `${ccName(c)} ${cnt(p => p.cc === c)}`]), UI.countries || [], true);
  seg('fOpen', [['0', '不限'], ['1', hasHours() ? '營業中' : '營業中（需要營業時間資料）', !hasHours()]], UI.open ? '1' : '0', false);
}
function listRow(p) {
  const tags = [...new Set((p.tags || []).filter(t => /[一-鿿]/.test(t) && !GENERIC.has(t) && !(p.cats || []).includes(t)))].slice(0, 2);
  const o = isOpenNow(p);
  return `<div class="pl${p.id === SELECTED ? ' sel' : ''}" data-id="${esc(p.id)}"><span class="nm">${emojiOf(p)} ${esc(p.name)}</span><span class="ds">${fmtDist(p.d)}</span>` +
    `<span class="mt">${rating(p.id) != null ? `<span class="rt">${starStr(rating(p.id))}</span>` : ''}${p.grating ? `<span class="gr">⭐${p.grating}</span>` : ''}${p.closed ? '<span class="tag" style="background:#FEE2E2;color:#B91C1C">已歇業</span>' : ''}${p.price ? `<span class="pr">${esc(p.price)}</span>` : ''}${[...new Set(p.cats || [])].map(c => `<span class="tag">${esc(c)}</span>`).join('')}${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}` +
    `${o === true ? '<b style="color:#16A34A">營業中 </b>' : o === false ? '休息中 ' : ''}${agoLabel(p.saved) ? esc(agoLabel(p.saved)) : ''}</span>` +
    (p.dishes && p.dishes.length ? `<span class="nt dishes">${esc(p.dishes.slice(0, 3).join('、'))}</span>` : '') +
    (p.note ? `<span class="nt">備註：${esc(p.note)}</span>` : '') + '</div>';
}
function render() {
  const base = visible(true);                                    // 符合所有條件的地點（不看地圖範圍）→ 地圖上的標記
  const list = UI.scope === 'view' ? (b => base.filter(p => b.contains([p.lat, p.lng])))(map.getBounds()) : base;   // 清單只列「目前地圖範圍內」
  LAST_LIST = new Map(list.map(p => [p.id, p]));
  drawMarkers(base);
  renderSeg(); renderChips(); renderOpenBtn(base); renderTopBtns();
  $('q').placeholder = UI.scope === 'view' ? '在目前地圖範圍內搜尋…' : '搜尋我存的地點：鰻魚飯、義大利餐廳、咖啡…';
  const shown = list.slice(0, 200);
  if (SELECTED && !shown.some(x => x.id === SELECTED)) { const sp = PLACES.find(x => x.id === SELECTED); if (sp) shown.unshift(Object.assign({}, sp, { d: ME ? dist(ME, sp) : null })); }
  $('summary').innerHTML = `<span>${list.length} / ${PLACES.length} 個地點・${scopeLabel(UI.scope)}${ME ? '・依離你的距離' : '・依離地圖中心的距離'}</span><span>${list.length > 200 ? '只列出最近 200 筆' : ''}</span>`;
  $('list').innerHTML = (shown.length ? shown.map(listRow).join('') : emptyHtml(base.length)) + gsFoot();
  renderQHint(base);
  $('menuInfo').textContent = `目前有 ${PLACES.length} 個地點${PLACES.length ? '、' + new Set(PLACES.flatMap(p => p.lists || [])).size + ' 個清單' : ''}。`;
  store.set('ui:v2', UI);
  if (AUTOCENTER && ME) centerOn(ME.lat, ME.lng, map.getZoom(), false);
}
let LAST_LIST = new Map();
let RELAX = [];
function applyRelax(i) { const r = RELAX[i]; if (!r) return; Object.assign(UI, r.ov); if (r.ov.cat) $('chips').scrollLeft = 0; render(); const l = visible(true); if (l.length) fitAll(l.slice(0, 25)); }
function blockers() {       // 沒有結果時：逐一「拿掉某個條件」試試看，列出拿掉後會有幾間（例如搜牛肉麵但分類停在書店）
  const cand = [];
  if (UI.cat !== '全部') cand.push([`分類「${UI.cat}」`, { cat: '全部', subs: [] }]); else if (UI.subs.length) cand.push([`細項「${UI.subs.join('、')}」`, { subs: [] }]);
  if (UI.open) cand.push([UI.openAt != null ? `只看 ${openLabel()}` : '只看營業中', { open: false, openAt: null }]);
  if (UI.lists.length) cand.push(['清單篩選', { lists: [] }]);
  if ((UI.countries || []).length) cand.push(['國家／地區', { countries: [] }]);
  if (UI.added) cand.push(['加入時間', { added: '' }]);
  if (UI.scope === 'time') cand.push(['距離限制', { scope: 'all' }]);
  const saved = UI; RELAX = [];
  cand.forEach(([label, ov]) => { UI = Object.assign({}, saved, ov); let n = 0; try { n = visible(true).length; } finally { UI = saved; } if (n) RELAX.push({ label, ov, n }); });
  return RELAX;
}
function emptyHtml(elsewhere) {
  if (!PLACES.length) return '<div class="empty">還沒有資料。按右上角「⋯」輸入同步密碼、匯入 Google Takeout 檔案，或載入示範資料。</div>';
  const btn = (act, t) => `<button class="emp-btn" data-act="${act}">${t}</button>`;
  const filtered = activeFilters() > 0;
  if (UI.scope === 'view' && elsewhere) return `<div class="empty">這個地圖範圍裡沒有符合的地點，<br>但其他地方有 ${elsewhere} 個。<div class="emp-row">${btn('all', '看全部地區（' + elsewhere + '）')}${filtered ? btn('clear', '清除篩選') : ''}</div></div>`;
  const bl = blockers();
  return `<div class="empty">${UI.q ? `找不到「${esc(UI.q)}」` : '沒有符合的地點'}${bl.length ? '，是被這些條件擋住的：' : '。'}${bl.length ? `<div class="emp-row">${bl.map((b, i) => btn('relax' + i, `拿掉${esc(b.label)}（${b.n} 間）`)).join('')}</div>` : ''}<div class="emp-row">${filtered ? btn('clear', '清除搜尋與篩選') : ''}${UI.scope !== 'all' ? btn('all', '看全部地區') : ''}</div></div>`;
}
const activeFilters = () => (UI.q ? 1 : 0) + (UI.open ? 1 : 0) + UI.subs.length + (UI.added ? 1 : 0) + UI.lists.length + (UI.countries || []).length;
function clearFilters() { UI = Object.assign(UI, { q: '', subs: [], added: '', lists: [], countries: [], open: false, openAt: null }); $('q').value = ''; }
function renderOpenBtn(base) {
  const b = $('btnOpen'); if (!b) return;
  b.hidden = !hasHours(); b.classList.toggle('on', !!UI.open);
}
function renderTopBtns() {
  const tm = UI.scope === 'view' ? '此區域' : UI.scope === 'all' ? '全部' : UI.tm + '分' + (UI.tplus ? '+' : ''), nf = UI.subs.length;      // 交通方式只用圖示、文字改成時間；選了細項（日式、豆花…）在右上角顯示個數
  $('btnOpts').innerHTML = `${svg(UI.mode, 17)} ${tm}・${UI.cat}${nf ? `<span class="pbadge">${nf}</span>` : ''}`;
  $('btnSearch').classList.toggle('act', !$('searchbar').hidden || activeFilters() > 0);
}
function renderQHint(base) {
  const h = $('qhint'), bl = !base.length && activeFilters() > 0 ? blockers() : [];
  h.hidden = !bl.length;
  if (bl.length) h.innerHTML = `${UI.q ? `「${esc(UI.q)}」` : '目前'}在這些條件下找不到：${bl.map((b, i) => `<button data-relax="${i}">拿掉${esc(b.label)}（${b.n} 間）</button>`).join('')}`;
}
$('qhint').addEventListener('click', e => { const b = e.target.closest('[data-relax]'); if (b) applyRelax(+b.dataset.relax); });
let rT = null;
const renderSoon = () => { clearTimeout(rT); rT = setTimeout(render, 120); };

/* ---------- 定位 ---------- */
function onPos(pos) {
  const first = !ME;
  ME = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
  if (!meMarker) {
    meMarker = L.marker([ME.lat, ME.lng], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18] }), zIndexOffset: 1000, interactive: false }).addTo(map);
    meCircle = L.circle([ME.lat, ME.lng], { radius: ME.acc, weight: 1, color: '#2563EB', fillOpacity: .08, interactive: false }).addTo(map);
  } else { meMarker.setLatLng([ME.lat, ME.lng]); meCircle.setLatLng([ME.lat, ME.lng]).setRadius(ME.acc); }
  if (first) { AUTOCENTER = true; centerOn(ME.lat, ME.lng, 15, false); setTimeout(() => { AUTOCENTER = false; }, 4000); }
  renderSoon();
}
function startGeo() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(onPos, () => { }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
}
$('btnOpen').innerHTML = svg('clock', 24); $('btnRand').innerHTML = svg('dice', 24); $('btnLocate').innerHTML = svg('locate', 24);
$('btnRand').onclick = () => randomPick();
/* 營業中：第一次按＝現在營業中；之後跳出選項（午餐 12:00／晚餐 17:00／自選整點／關閉） */
$('opSel').innerHTML = '<option value="">自選整點…</option>' + [...Array(24).keys()].map(h => `<option value="${h}">${String(h).padStart(2, '0')}:00</option>`).join('');
function openPop(show) {
  const pop = $('openpop'); pop.hidden = !show; if (!show) return;
  const r = $('btnOpen').getBoundingClientRect(); pop.style.right = (window.innerWidth - r.left + 8) + 'px'; pop.style.top = Math.max(r.top - 4, 70) + 'px';
  pop.querySelectorAll('[data-oa]').forEach(b => b.classList.toggle('on', UI.open && (b.dataset.oa === 'now' ? UI.openAt == null : +b.dataset.oa === UI.openAt)));
  $('opSel').value = UI.open && UI.openAt != null && ![12, 17].includes(UI.openAt) ? String(UI.openAt) : '';
}
function setOpen(v) {         // v：'now'、整點數字、或 'off'
  if (v === 'off') { UI.open = false; UI.openAt = null; } else { UI.open = true; UI.openAt = v === 'now' ? null : +v; }
  render(); openPop(false);
  toast(UI.open ? `只顯示${UI.openAt != null ? '今天 ' + openLabel().replace(' 營業中', '') + ' ' : ''}營業中的地點（共 ${visible(true).length} 間）` : '顯示全部（含休息中）');
}
$('btnOpen').onclick = () => { if (!UI.open) { setOpen('now'); openPop(true); } else openPop($('openpop').hidden); };
$('openpop').addEventListener('click', e => { const b = e.target.closest('[data-oa]'); if (b) setOpen(b.dataset.oa); });
$('opSel').onchange = e => { if (e.target.value !== '') setOpen(e.target.value); };
document.addEventListener('pointerdown', e => { if (!$('openpop').hidden && !e.target.closest('#openpop, #btnOpen')) openPop(false); }, true);
$('btnLocate').onclick = () => { if (ME) centerOn(ME.lat, ME.lng, 16, true); else startGeo(); };

/* ---------- 事件 ---------- */
$('q').value = UI.q; delete UI.minStar;
/* 搜尋建議：熱門餐點（從 Google 評論分析）、AI 關鍵字、料理類型；點一下就搜，按 Enter 會把地圖移到結果 */
let TERMS = null;
function buildTerms() {
  const m = new Map(), add = (t, w) => { t = String(t).trim(); if (t.length >= 2 && t.length <= 8 && /[一-鿿]/.test(t) && !GENERIC.has(t.toLowerCase()) && !STOP.includes(t)) m.set(t, (m.get(t) || 0) + w); };
  PLACES.forEach(p => { (p.dishes || []).forEach(t => add(t, 1)); (p.tags || []).forEach(t => add(t, 1)); (p.cats || []).forEach(c => { if (!KINDS.includes(c)) add(c, 1); }); });
  TERMS = [...m].map(([t, n]) => ({ t, n, dish: PLACES.some(p => (p.dishes || []).includes(t)) })).sort((a, b) => b.n - a.n);
}
function hideSugg() { $('sugg').hidden = true; }
function showSugg() {
  if (!PLACES.length) return hideSugg();
  if (!TERMS) buildTerms();
  const q = $('q').value.trim().toLowerCase(), box = $('sugg');
  let rows;
  if (!q) rows = TERMS.filter(x => x.dish && x.n >= 2).slice(0, 30);
  else rows = TERMS.filter(x => x.t.toLowerCase().includes(q) && x.t.toLowerCase() !== q).sort((a, b) => (b.t.toLowerCase().startsWith(q) - a.t.toLowerCase().startsWith(q)) || b.n - a.n).slice(0, 8);
  if (!rows.length) return hideSugg();
  box.innerHTML = (q ? '' : '<div class="sg-h">熱門餐點（點一下就搜）</div>') +
    (q ? rows.map(x => `<button class="sg-r" data-t="${esc(x.t)}"><span>${esc(x.t)}</span><small>${x.n} 間</small></button>`).join('')
       : `<div class="sg-c">${rows.map(x => `<button class="sg-chip" data-t="${esc(x.t)}">${esc(x.t)}<small>${x.n}</small></button>`).join('')}</div>`);
  box.hidden = false;
}
function doSearch() {
  $('q').blur(); hideSugg();
  UI.q = $('q').value.trim();
  if (!UI.q) { render(); return; }
  let l = visible(true);
  if (!l.length) { toast(`找不到「${UI.q}」`); render(); return; }
  if (UI.scope === 'view') {                         // 目前地圖範圍外的結果也要看得到 → 不夠就移動地圖
    const b = map.getBounds();
    if (!l.some(p => b.contains([p.lat, p.lng]))) toast(`附近沒有，已移到最近的「${UI.q}」（共 ${l.length} 間）`);
  }
  render(); setSheet('half');
  const ref = ME || map.getCenter(); l.sort((a, b) => dist(ref, a) - dist(ref, b));
  fitAll(l.slice(0, 20));
}
$('q').addEventListener('input', e => { UI.q = e.target.value.trim(); showSugg(); renderSoon(); });
$('q').addEventListener('focus', showSugg);
$('q').addEventListener('click', showSugg);
document.addEventListener('pointerdown', e => { if (!e.target.closest('#sugg, #q')) hideSugg(); }, true);   // 點別的地方就收起來
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } else if (e.key === 'Escape') { $('q').blur(); hideSugg(); } });
$('sugg').addEventListener('pointerdown', e => e.preventDefault());       // 點建議時輸入框不要失去焦點（避免鍵盤收起來造成版面跳動）
$('sugg').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; $('q').value = b.dataset.t; doSearch(); });
$('q').addEventListener('search', () => { if (!$('q').value) { UI.q = ''; render(); showSugg(); } });   // 按輸入框的 ✕ 清除
$('btnFilter').onclick = () => { renderPanel(); const f = $('filterPanel'); f.hidden = !f.hidden; f.style.top = ($('top').getBoundingClientRect().bottom + 6) + 'px'; };
$('btnDone').onclick = () => { $('filterPanel').hidden = true; };
$('btnClear').onclick = () => { UI.cat = '全部'; UI.scope = 'view'; clearFilters(); renderPanel(); render(); };
const caretEnd = el => { const n = el.value.length; try { el.setSelectionRange(n, n); } catch (e) { /* type=search 在少數瀏覽器不支援 */ } };
[$('q'), $('gsQ')].forEach(el => { el.addEventListener('focus', () => { setTimeout(() => caretEnd(el), 0); setTimeout(() => caretEnd(el), 60); }); });      // 點進輸入框，游標先放在最後面，不用再拉到最後才能刪字
function openSearch() { $('searchbar').hidden = false; $('opts').hidden = true; renderTopBtns(); $('q').focus(); }
function closeSearch() { $('searchbar').hidden = true; $('filterPanel').hidden = true; $('q').blur(); hideSugg(); renderTopBtns(); }
$('btnSearch').onclick = () => { if ($('searchbar').hidden) openSearch(); else closeSearch(); };
$('btnGsTop').onclick = () => { const q = $('searchbar').hidden ? '' : $('q').value.trim(); closeSearch(); gsOpen(q); };
$('btnQClear').onclick = () => { UI.cat = '全部'; UI.scope = 'view'; UI.openAt = null; clearFilters(); renderPanel(); render(); toast('已清除搜尋與篩選'); };
$('btnMore').onclick = () => { $('menu').hidden = false; };
$('btnOpts').onclick = () => { $('opts').hidden = !$('opts').hidden; if (!$('opts').hidden) closeSearch(); };
document.addEventListener('pointerdown', e => { if (!$('opts').hidden && !e.target.closest('#opts, #btnOpts')) $('opts').hidden = true; }, true);
$('btnCloseMenu').onclick = () => { $('menu').hidden = true; };
$('seg').addEventListener('click', e => {      // 點大類（不管是不是同一個）：只重設下面這個大類的小項；距離、營業中、★ 2 星以上、此區域保留
  const b = e.target.closest('button'); if (!b) return;
  UI.cat = b.dataset.cat; UI.subs = [];
  render(); $('chips').scrollLeft = 0;
});
$('dchips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; setDist(b.dataset.d); render(); const l = UI.scope === 'time' ? visible(true) : []; if (l.length && ME && !UI.tplus) { const z = timeLimit(); map.fitBounds(L.latLng(ME.lat, ME.lng).toBounds(z * 2), { paddingTopLeft: [10, $('top').offsetHeight + 10], paddingBottomRight: [10, sheetH + 10], animate: true }); } });
$('chips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const tog = (arr, v) => arr.includes(v) ? arr.filter(c => c !== v) : arr.concat(v);
  if (b.dataset.k === 'clear') clearFilters();
  else if (b.dataset.sub) UI.subs = tog(UI.subs, b.dataset.sub);
  render();
});
$('filterPanel').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  const id = b.parentElement.id, v = b.dataset.v, tog = (arr) => arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v);
  if (id === 'fMode') { setMode(v); if (UI.scope === 'time') { /* 保持時間篩選 */ } } else if (id === 'fDist') setDist(v); else if (id === 'fAdded') UI.added = v; else if (id === 'fList') UI.lists = tog(UI.lists);
  else if (id === 'fCountry') UI.countries = tog(UI.countries || []); else if (id === 'fOpen') { UI.open = v === '1'; UI.openAt = null; }
  renderPanel(); render();
});
$('list').addEventListener('click', e => {
  const eb = e.target.closest('.emp-btn');
  if (eb) { if (/^relax\d+$/.test(eb.dataset.act)) return applyRelax(+eb.dataset.act.slice(5)); if (eb.dataset.act === 'gs') return gsOpen(UI.q); if (eb.dataset.act === 'clear') clearFilters(); else UI.scope = 'all'; render(); const l = visible(true); if (l.length) fitAll(l.slice(0, 25)); return; }
  const el = e.target.closest('.pl'); if (!el) return;
  const p = LAST_LIST.get(el.dataset.id) || PLACES.find(x => x.id === el.dataset.id); if (p) select(p);
});
$('card').addEventListener('click', e => {
  if (e.target.closest('#cardX')) return closeCard();
  const st = e.target.closest('[data-star]'); if (st && SELECTED) return setRate(SELECTED, +st.dataset.star);
  const ga = e.target.closest('[data-gsadd]'); if (ga) return gsAdd(+ga.dataset.gsadd, ga);
  if (e.target.closest('[data-act="pk"]')) { const t = SELECTED ? PLACES.find(x => x.id === SELECTED) : GS_SEL != null ? gsPt(GS_SEL) : null; if (t) findParking(t); return; }
  if (e.target.closest('[data-act="pkx"]')) { clearPk(); return refreshCard(); }
  if (e.target.closest('[data-act="pkmore"]')) { PK.more = true; drawPk(); return refreshCard(); }
  const pr = e.target.closest('[data-pk]'); if (pr) { const m = PK && PK.items[+pr.dataset.pk]; if (m) centerOn(m.lat, m.lng, 17, true); return; }
  if (e.target.closest('[data-act="rand"]')) randomPick();
  if (e.target.closest('[data-act="rm"]')) { const p = PLACES.find(x => x.id === SELECTED); if (p && p.gid) gsRemove(p); }
});
$('map').addEventListener('pointerdown', () => { AUTOCENTER = false; });
map.on('click', () => { if (!$('searchbar').hidden && !UI.q) closeSearch(); if (!$('card').hidden) closeCard(); if (document.activeElement === $('q')) $('q').blur(); hideSugg(); });   // 你一碰地圖就不再自動置中
let mvT = null;
map.on('moveend', () => { if (UI.scope === 'view' || (UI.scope === 'time' && !ME)) { clearTimeout(mvT); mvT = setTimeout(render, 250); } });

/* ---------- 匯入 Google Takeout ---------- */
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some(x => x !== '')) rows.push(row); }
  return rows;
}
/* Google 地點連結 !1s0xAAAA:0xBBBB 的 AAAA 是 S2 Cell ID（第 30 層），可以解出座標（誤差通常幾公尺） */
const S2_IJ = [[0, 1, 3, 2], [0, 2, 3, 1], [3, 2, 0, 1], [3, 1, 0, 2]], S2_ORI = [1, 0, 0, 3];
function s2ToLatLng(hex) {
  const cid = BigInt('0x' + hex), face = Number(cid >> 61n);
  if (face > 5 || cid === 0n) return null;
  let tz = 0; while (((cid >> BigInt(tz)) & 1n) === 0n && tz < 64) tz++;
  const level = 30 - Math.floor(tz / 2); let ori = face & 1, i = 0, j = 0;
  for (let lv = 1; lv <= level; lv++) {
    const q = Number((cid >> BigInt(61 - 2 * lv)) & 3n), ij = S2_IJ[ori][q];
    i = i * 2 + (ij >> 1); j = j * 2 + (ij & 1); ori ^= S2_ORI[q];
  }
  const sh = 30 - level; i = i * 2 ** sh + 2 ** sh / 2; j = j * 2 ** sh + 2 ** sh / 2;
  const uv = x => { const s = x / 2 ** 30; return s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) ** 2) / 3; };
  const u = uv(i), v = uv(j), xyz = [[1, u, v], [-u, 1, v], [-u, -v, 1], [-1, -v, -u], [v, -1, -u], [v, u, -1]][face];
  const lat = Math.atan2(xyz[2], Math.hypot(xyz[0], xyz[1])) * 180 / Math.PI, lng = Math.atan2(xyz[1], xyz[0]) * 180 / Math.PI;
  return isFinite(lat) && Math.abs(lat) <= 90 ? { lat, lng } : null;
}
function coordsFromUrl(u) {
  u = decodeURIComponent(String(u || ''));
  const f = u.match(/!1s0x([0-9a-f]+):0x[0-9a-f]+/i);
  if (f && !/!3d-?\d/.test(u)) { const c = s2ToLatLng(f[1]); if (c) return c; }
  let m = u.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&](?:q|ll|query|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  return m ? { lat: +m[1], lng: +m[2] } : null;
}
function fromGeoJSON(text, list) {
  const j = JSON.parse(text), out = [], miss = [];
  (j.features || []).forEach(f => {
    const pr = f.properties || {}, loc = pr.Location || pr.location || {}, g = (f.geometry && f.geometry.coordinates) || [];
    let lat = +g[1], lng = +g[0];
    const gc = loc['Geo Coordinates'] || loc.geoCoordinates;
    if ((!lat && !lng) && gc) { lat = +gc.Latitude || +gc.latitude; lng = +gc.Longitude || +gc.longitude; }
    const url = safeUrl(pr['Google Maps URL'] || pr.google_maps_url || '');
    if (!lat && !lng) { const c = coordsFromUrl(url); if (c) { lat = c.lat; lng = c.lng; } }
    let name = pr.Title || pr.title || pr.name || loc['Business Name'] || loc.name || loc.Name || '';
    const unnamed = !name;
    if (unnamed) return;                     // 沒有名稱的（Google 也找不到是什麼）直接略過
    const rec = { name: clip(name), address: clip(loc.Address || loc.address || ''), note: unnamed ? '' : clip(pr.Comment || pr.Note || pr.note || ''), url,
      lists: [clip(list)], cc: String(loc.country_code || loc['Country Code'] || '').slice(0, 2).toUpperCase(), saved: String(pr.date || '').slice(0, 10), unnamed };
    if (lat || lng) out.push(Object.assign(rec, { lat, lng })); else miss.push(rec);
  });
  return { out, miss };
}
function fromCSV(text, list) {
  const rows = parseCSV(text); if (rows.length < 2) return { out: [], miss: [] };
  const h = rows[0].map(x => x.trim().toLowerCase()), ix = k => h.findIndex(x => k.includes(x));
  const iT = ix(['title', '標題', '名稱', 'name']), iN = ix(['note', '備註', '附註', 'comment', '註解']), iU = ix(['url', '網址']), iG = ix(['tags', '標籤']);
  const out = [], miss = [];
  rows.slice(1).forEach(r => {
    const name = (r[iT] || '').trim(); if (!name) return;
    const rec = { name: clip(name), address: '', note: clip([r[iN]].filter(Boolean).join(' ')), url: safeUrl(r[iU]), tags: (r[iG] || '').split(/[;,]/).map(s => clip(s.trim())).filter(Boolean).slice(0, 10), lists: [clip(list)] };
    const c = coordsFromUrl(rec.url);
    if (c) out.push(Object.assign(rec, c)); else miss.push(rec);
  });
  return { out, miss };
}
function fromKML(text, list) {
  const d = new DOMParser().parseFromString(text, 'text/xml'), out = [];
  d.querySelectorAll('Placemark').forEach(pm => {
    const c = (pm.querySelector('Point coordinates') || {}).textContent; if (!c) return;
    const [lng, lat] = c.trim().split(',').map(Number);
    const name = (pm.querySelector('name') || {}).textContent || ''; if (!name) return;
    const desc = ((pm.querySelector('description') || {}).textContent || '').replace(/<[^>]+>/g, ' ').trim();
    if (!isFinite(lat) || !isFinite(lng)) return;
    out.push({ name: clip(name), lat, lng, address: '', note: desc.slice(0, 200), url: '', lists: [clip(list)] });
  });
  return { out, miss: [] };
}
const baseName = n => n.split('/').pop().replace(/\.[^.]+$/, '');
async function readFile(file, acc) {
  const n = file.name.toLowerCase();
  if (file.size > MAX_FILE) { acc.files.push(`${file.name}：檔案太大（超過 50 MB），略過`); return; }
  if (n.endsWith('.zip')) {
    const z = await JSZip.loadAsync(file);
    for (const name of Object.keys(z.files)) {
      const f = z.files[name]; if (f.dir || !/\.(json|geojson|csv|kml|kmz)$/i.test(name)) continue;
      if ((f._data && f._data.uncompressedSize || 0) > MAX_FILE) { acc.files.push(`${baseName(name)}：解壓後太大，略過`); continue; }
      if (/labeled|標籤地點|標籤的地點|commute|timeline|時間軸|reviews|評論|通勤/i.test(name) && !/saved|已儲存/i.test(name)) continue;
      if (/\.kmz$/i.test(name)) await addKmz(acc, name, await f.async('arraybuffer')); else add(acc, name, await f.async('string'));
    }
  } else if (n.endsWith('.kmz')) await addKmz(acc, file.name, await file.arrayBuffer());
  else add(acc, file.name, await file.text());
}
async function addKmz(acc, name, buf) {
  try {
    const k = await JSZip.loadAsync(buf), list = baseName(name).replace(/^Copy of\s+/, '');
    for (const n of Object.keys(k.files)) if (/\.kml$/i.test(n)) add(acc, list + '.kml', await k.files[n].async('string'));
  } catch (e) { acc.files.push(`${baseName(name)}：KMZ 讀取失敗（${e.message}）`); }
}
function add(acc, name, text) {
  const list = baseName(name).replace(/^Saved Places$/i, '已儲存的地點');
  try {
    const r = /\.(json|geojson)$/i.test(name) ? fromGeoJSON(text, list) : /\.csv$/i.test(name) ? fromCSV(text, list) : fromKML(text, list);
    acc.out.push(...r.out); acc.miss.push(...r.miss); acc.files.push(`${baseName(name)}：${r.out.length} 筆${r.miss.length ? '（另有 ' + r.miss.length + ' 筆沒有座標）' : ''}`);
  } catch (e) { acc.files.push(`${baseName(name)}：讀取失敗（${e.message}）`); }
}
function merge(incoming, local) {
  const key = p => p.kid || p.name.trim().toLowerCase() + '|' + p.lat.toFixed(4) + '|' + p.lng.toFixed(4);      // kid：電腦校正座標前的舊識別字串，讓地點 id（評分）不變
  const by = new Map(PLACES.map(p => [key(p), p]));
  let added = 0;
  incoming.forEach(p => {
    if (!isFinite(p.lat) || !isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return;
    if (by.size >= MAX_PLACES) return;
    const k = key(p), ex = by.get(k);
    if (ex) { ex.lists = [...new Set([...(ex.lists || []), ...(p.lists || [])])]; ex.note = ex.note || p.note; ex.url = ex.url || p.url; if (ex.local && !local) { Object.assign(ex, p, { local: false }); ex.cats = deriveCats(ex); } return; }       // 電腦同步後，手機上自己加的／匯入的那筆換成電腦整理好的版本（含分類、營業時間）
    p.id = 'p' + (Math.abs([...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))).toString(36);
    p.cats = deriveCats(p); p.local = !!local; by.set(k, p); added++;
  });
  PLACES = [...by.values()]; FUSE = null; TERMS = null; MARK_SIG = ''; SEARCH_CACHE = { q: null, ids: null }; store.set('places:v1', PLACES);
  return added;
}
$('fileIn').addEventListener('change', async e => {
  const acc = { out: [], miss: [], files: [] };
  $('importMsg').textContent = '讀取中…';
  for (const f of e.target.files) await readFile(f, acc);
  const added = merge(acc.out, true);
  $('importMsg').textContent = `新增 ${added} 個地點（重複的已合併）。\n` + acc.files.join('\n') +
    (acc.miss.length ? `\n\n有 ${acc.miss.length} 筆沒有座標（例如「Saved」CSV 只有名稱與連結），目前先不顯示；第二階段會用 Google Places 補座標。` : '');
  e.target.value = ''; render();
  if (PLACES.length && !ME) fitAll(PLACES);
});
$('btnWipe').onclick = () => { if (confirm('清除手機上的所有地點資料？（Google 地圖裡的不受影響；同步的資料下次開啟會再下載）')) { PLACES = []; store.set('places:v1', []); store.set('sync:hash', ''); SELECTED = null; render(); $('importMsg').textContent = ''; } };
/* ---------- 自動同步：電腦把 Takeout 加密後放在網站的 data/places.bin；這裡下載、用密碼在手機上解密 ---------- */
const enc = new TextEncoder();
async function decryptPlaces(buf, pass) {
  const b = new Uint8Array(buf);
  if (b.length < 40 || String.fromCharCode(b[0], b[1], b[2]) !== 'MP1') throw new Error('資料格式不對');
  const salt = b.slice(3, 19), iv = b.slice(19, 31), ct = b.slice(31);
  const km = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(pt));
}
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
async function trySync(manual) {
  const info = $('syncInfo');
  try {
    const r = await fetch('data/places.bin', { cache: 'no-store' });
    if (!r.ok) { info.textContent = '電腦端還沒有上傳同步資料。'; return; }
    const buf = await r.arrayBuffer(), h = hex(await crypto.subtle.digest('SHA-256', buf));
    if (!manual && h === store.get('sync:hash', '') && PLACES.some(p => !p.local)) { info.textContent = `已是最新（${PLACES.filter(p => !p.local).length} 個同步地點）。`; return; }
    const raw = $('syncPass').value || store.get('sync:pass', '');
    // 貼上時常夾帶看不見的字元（零寬空白、方向符號）或把「-」變成「–」「—」，只留英數字與減號
    const pass = raw.normalize('NFKC').toLowerCase().replace(/[‐-―−﹣－]/g, '-').replace(/[^a-z0-9-]/g, '');
    if (!pass) { info.textContent = '請輸入同步密碼（第一次需要，之後這支手機會記住）。'; passRow(true); $('menu').hidden = false; return; }
    info.textContent = '解密中…';
    let data;
    try { data = await decryptPlaces(buf, pass); }
    catch (e) { store.set('sync:pass', ''); passRow(true); info.textContent = `密碼不對（你輸入了 ${pass.length} 個字元；正確的是 19 個，含 3 個減號）。請再輸入一次，或按下面的眼睛看清楚。`; $('menu').hidden = false; return; }
    PLACES = PLACES.filter(p => p.local); merge((data.places || []).filter(p => !p.gid || !REMOVED.includes(p.gid)), false);
    store.set('sync:hash', h); store.set('sync:pass', pass); $('syncPass').value = ''; passRow(false);
    info.textContent = `已同步 ${data.places.length} 個地點。`;
    render(); if (!ME && PLACES.length) fitAll(PLACES);
  } catch (e) { info.textContent = '同步失敗（可能沒有網路）：' + e.message; }
}
$('btnSync').onclick = () => trySync(true);
$('rateRepo').value = GH.repo(); $('rateToken').value = GH.token();
$('btnRate').onclick = () => { store.set('rate:repo', $('rateRepo').value.trim() || GH.repo()); store.set('rate:token', $('rateToken').value.trim()); RATE_DIRTY = true; syncRatings(true); };
$('showTok').onchange = e => { $('rateToken').type = e.target.checked ? 'text' : 'password'; };
const passRow = on => { $('passRow').hidden = !on; };
passRow(!store.get('sync:pass', ''));
$('btnChangePass').onclick = () => { passRow(true); $('syncPass').focus(); };
$('showPass').onchange = e => { $('syncPass').type = e.target.checked ? 'text' : 'password'; };

/* ---------- 用 Google 地圖搜尋，沒有的地點直接加進我的地標（手機上操作） ----------
   搜尋：手機直接呼叫 Google Places（金鑰存在這支手機，請設成只限 Places API＋這個網站）。
   加入：存在手機，同時用同步密碼加密後送到 GitHub 的 data/custom.bin；電腦下次同步時併入 custom_places.json。 */
const GS = { key: () => store.get('gs:key', ''), tok: () => store.get('gs:token', ''), repo: 'nick08101112-collab/my-place', path: 'data/custom.bin' };
const GS_FIELDS = ['places.id', 'places.displayName', 'places.location', 'places.formattedAddress', 'places.addressComponents', 'places.regularOpeningHours', 'places.priceLevel',
  'places.rating', 'places.userRatingCount', 'places.primaryTypeDisplayName', 'places.primaryType', 'places.googleMapsUri', 'places.businessStatus'].join(',');
let CUSTOM = store.get('custom:v1', []), REMOVED = store.get('custom:removed', []), GS_RES = [], CUSTOM_PUSHING = false;     // REMOVED：手機上移除過的 gid，要通知電腦也刪掉
const gsMsg = (t, err) => { $('gsMsg').textContent = t; $('gsMsg').style.color = err ? '#B91C1C' : ''; };
const gsKind = t => /咖啡|cafe/i.test(t) ? '咖啡' : /酒吧|酒館|bar$/i.test(t) ? '酒吧' : /書店/.test(t) ? '書店' : /甜點|麵包|烘焙|冰|飲料|茶/.test(t) ? '甜點' : /旅館|飯店|民宿|住宿/.test(t) ? '住宿'
  : /公園|博物館|景點|寺|廟|夜市|步道|展覽|觀景|美術館|動物園/.test(t) ? '景點' : /餐廳|麵|飯|小吃|料理|食|火鍋|燒肉|壽司|早午餐/.test(t) ? '餐廳' : '';
function gsOpen(q) { $('gsQ').value = q || ''; $('gs').hidden = false; $('menu').hidden = true; GS_RES = []; gsLayer.clearLayers(); $('gsbar').hidden = true; $('gsRes').innerHTML = ''; gsMsg(GS.key() ? '' : '還沒設定 Google 金鑰：到「設定」→「Google 搜尋與加入：金鑰設定」貼上。', !GS.key()); if (q && GS.key()) gsSearch(); else $('gsQ').focus(); }
const gsSame = (g, p) => { const la = g.location.latitude, ln = g.location.longitude; if (dist({ lat: la, lng: ln }, p) > 200) return false;
  const a = ((g.displayName || {}).text || '').replace(/[\s\-－—·・,，（）()]/g, '').toLowerCase(), b = String(p.name || '').replace(/[\s\-－—·・,，（）()]/g, '').toLowerCase();
  return !!a && !!b && (a.includes(b) || b.includes(a) || [...new Set(a)].filter(ch => b.includes(ch)).length >= 0.8 * new Set(a).size); };
async function gsHttpError(res) {
  let why = ''; try { const j = await res.json(); why = ((j.error || {}).details || []).map(d => d.reason).filter(Boolean)[0] || (j.error || {}).status || ''; } catch (e) { /* 沒有內容 */ }
  const hint = { API_KEY_HTTP_REFERRER_BLOCKED: '金鑰的「網站限制」不符：要填 https://nick08101112-collab.github.io/*', API_KEY_INVALID: '金鑰不對（少貼或多貼了字）', SERVICE_DISABLED: '這個專案沒有啟用 Places API (New)', API_KEY_SERVICE_BLOCKED: '金鑰的「API 限制」沒有勾 Places API (New)', RESOURCE_EXHAUSTED: '額度用完了' }[why];
  return new Error(`Google 回應 ${res.status}${why ? '（' + why + '）' : ''}${hint ? '：' + hint : ''}`);
}
/* Google 搜尋結果、停車場：各自一層標記（不進聚合） */
const gsLayer = L.layerGroup().addTo(map), pkLayer = L.layerGroup().addTo(map);
let GS_SEL = null, PK = null;
const GS_TYPE_KIND = [[/cafe|coffee/, '咖啡'], [/^(bar|pub|night_club|wine_bar|cocktail_bar|brewery)/, '酒吧'], [/bakery|dessert|ice_cream|candy|confectionery|tea_house|juice|donut|chocolate|cake/, '甜點'], [/book_store|library/, '書店'],
  [/tourist_attraction|park|museum|art_gallery|temple|church|place_of_worship|zoo|aquarium|amusement|hiking|garden|historical|monument|observation|landmark|night_market|cultural/, '景點'], [/lodging|hotel|hostel|resort|guest_house|bed_and_breakfast/, '住宿'],
  [/store|shopping_mall|market|supermarket|department_store|florist|clothing/, '購物'], [/restaurant|food|meal_|diner|ramen|sushi|steak|pizza|hamburger|noodle|barbecue|brunch|buffet/, '餐廳']];
const gsKindOf = g => { const t = g.primaryType || ''; const hit = GS_TYPE_KIND.find(([re]) => re.test(t)); return (hit && hit[1]) || gsKind(((g.primaryTypeDisplayName || {}).text || '') + ' ' + ((g.displayName || {}).text || '')) || '其他'; };
const gsPt = i => { const g = GS_RES[i]; return g ? { id: 'gs:' + g.id, lat: g.location.latitude, lng: g.location.longitude } : null; };
const pkIcon = (cls, t) => L.divIcon({ className: 'mk ' + cls, html: `<span>${t}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] });
function drawGs() {
  gsLayer.clearLayers();
  GS_RES.forEach((g, i) => {
    const mine = PLACES.find(p => gsSame(g, p)), nm = (g.displayName || {}).text || '';
    const k = gsKindOf(g), col = COLOR[k];      // 同樣的低彩度類別圖示；新地點＝虛線圈＋右上小「＋」，已在我的地標＝實線圈＋小「✓」
    const m = L.marker([g.location.latitude, g.location.longitude], { icon: L.divIcon({ className: 'mk gsm' + (mine ? ' mine' : ''), html: mine ? `<span style="border-color:${col}">${svg(k, 18, col)}</span><i style="background:${col}">✓</i>` : `<span style="background:${col};box-shadow:0 0 0 3px #fff,0 0 0 5px ${col}">${svg(k, 18, '#fff')}</span>`, iconSize: [40, 40], iconAnchor: [20, 20] }), keyboard: false, zIndexOffset: 500 });
    m.bindTooltip(esc(shortName(nm)), { permanent: true, direction: 'bottom', offset: [0, 16], className: mine ? 'lbl' : 'lbl gslbl' });
    m.on('click', () => mine ? select(mine, false) : showGsCard(i)); m.addTo(gsLayer);
  });
}
function gsShowBar() { $('map').classList.add('gson'); $('gsbarT').textContent = `Google 搜尋：${GS_RES.length} 間`; $('gsbar').hidden = !GS_RES.length; }
function fitGs() {
  setSheet('peek');
  map.fitBounds(GS_RES.map(g => [g.location.latitude, g.location.longitude]), { paddingTopLeft: [30, $('top').offsetHeight + 20], paddingBottomRight: [30, sheetH + 20], maxZoom: 17 });
}
function gsClear() { $('map').classList.remove('gson'); GS_RES = []; gsLayer.clearLayers(); $('gsbar').hidden = true; $('gsRes').innerHTML = ''; if (GS_SEL != null) closeCard(); }
function showGsCard(i) {
  const g = GS_RES[i]; if (!g) return;
  const pt = gsPt(i), nm = (g.displayName || {}).text || '', typ = (g.primaryTypeDisplayName || {}).text || '', u = safeUrl(g.googleMapsUri), d = ME ? dist(ME, pt) : null;
  if (PK && PK.pid !== pt.id) clearPk();
  if (SELECTED) { const prev = SELECTED; SELECTED = null; const m = markers.get(prev), pp = PLACES.find(x => x.id === prev); if (m && pp) m.setIcon(markerIcon(pp)); }
  GS_SEL = i;
  $('card').innerHTML = `<button class="x" id="cardX" aria-label="關閉">✕</button><div class="t"><span class="ki">${svg(gsKindOf(g), 17, COLOR[gsKindOf(g)])}</span> ${esc(nm)}</div>` +
    `<div class="m">${typ ? `<span class="tag">${esc(typ)}</span>` : ''}${g.rating ? `<span class="gr">⭐ ${g.rating}<small>(${g.userRatingCount || ''})</small></span>` : ''}${esc(fmtDist(d))}${g.businessStatus && g.businessStatus !== 'OPERATIONAL' ? '・已歇業／暫停' : ''}</div>` +
    (todayHours(gsToPlace(g)) ? `<div class="m">${todayHours(gsToPlace(g))}</div>` : '') + (g.formattedAddress ? `<div class="m">${esc(g.formattedAddress)}</div>` : '') +
    `<div class="card-actions"><button class="go" data-gsadd="${i}">＋ 加入</button><a href="https://www.google.com/maps/dir/?api=1&destination=${pt.lat},${pt.lng}" target="_blank" rel="noopener">導航</a><button data-act="pk">🅿️ 停車場</button>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Google 地圖頁</a>` : ''}</div>` + pkHtml(pt.id);
  $('card').hidden = false; setSheet('peek'); setTimeout(() => centerOn(pt.lat, pt.lng, Math.max(map.getZoom(), 16), true), 60);
}
function refreshCard() {
  if (SELECTED) { const p = PLACES.find(x => x.id === SELECTED); if (p) showCard(Object.assign({}, p, { d: ME ? dist(ME, p) : null })); } else if (GS_SEL != null) showGsCard(GS_SEL);
}
/* 停車場：用 Google 附近搜尋（includedTypes parking，依距離排序），標在地圖上並列出距離 */
function clearPk() { PK = null; pkLayer.clearLayers(); }
const PK_BRAND = /嘟嘟房|台灣聯通|聯通|UTrust|Tutu/i;
const pkStar = x => x.rating ? `⭐ ${x.rating}<small>(${x.n || 0})</small>` : '無評分';
function pkGroups() {
  const brand = PK.items.filter(x => PK_BRAND.test(x.name)), good = PK.items.filter(x => !PK_BRAND.test(x.name) && x.rating >= 4 && (x.n || 0) >= 10);
  return { brand, good, rest: PK.items.filter(x => !brand.includes(x) && !good.includes(x)) };
}
function drawPk() {         // 地圖上不顯示文字；嘟嘟房／聯通與高評分預設就標出來，其他的按「顯示其他」才標
  pkLayer.clearLayers(); if (!PK) return;
  const g = pkGroups(), show = g.brand.concat(g.good, PK.more ? g.rest : []);
  show.forEach(x => { const cls = PK_BRAND.test(x.name) ? 'pkm brand' : x.rating >= 4 && (x.n || 0) >= 10 ? 'pkm' : 'pkm dim'; const m = L.marker([x.lat, x.lng], { icon: pkIcon(cls, 'P'), keyboard: false, zIndexOffset: 800 }); m.on('click', () => toast(`${x.name}・${x.rating ? '⭐ ' + x.rating : '無評分'}・${fmtDist(x.d)}`)); m.addTo(pkLayer); });
}
function pkHtml(pid) {
  if (!PK || PK.pid !== pid) return '';
  const g = pkGroups(), row = x => `<div class="pkr" data-pk="${PK.items.indexOf(x)}"><div><div class="nm">${esc(x.name)}</div><div class="ds">${pkStar(x)}</div></div><b>${fmtDist(x.d)}</b><a href="https://www.google.com/maps/dir/?api=1&destination=${x.lat},${x.lng}" target="_blank" rel="noopener">導航</a></div>`;
  const sec = (t, l) => l.length ? `<div class="pkh2">${t}</div>${l.map(row).join('')}` : '';
  return `<div class="pklist"><div class="pkh"><span>附近停車場（共 ${PK.items.length} 間）</span><button data-act="pkx">收起</button></div>` +
    sec('嘟嘟房／台灣聯通', g.brand) + sec('評分 4.0 以上', g.good) + (!g.brand.length && !g.good.length ? '<div class="ds" style="padding:8px 0">沒有嘟嘟房、聯通或高評分的停車場。</div>' : '') +
    (g.rest.length ? (PK.more ? sec('其他', g.rest) : `<button class="pkmore" data-act="pkmore">顯示其他 ${g.rest.length} 間</button>`) : '') + '</div>';
}
async function findParking(t) {
  const key = GS.key(); if (!key) return toast('還沒設定 Google 金鑰：到「設定」→「Google 搜尋與加入：金鑰設定」貼上');
  toast('搜尋附近停車場…');
  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchNearby', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.rating,places.userRatingCount' },
      body: JSON.stringify({ includedTypes: ['parking'], maxResultCount: 20, rankPreference: 'DISTANCE', languageCode: 'zh-TW', locationRestriction: { circle: { center: { latitude: t.lat, longitude: t.lng }, radius: 800 } } }) });
    if (!res.ok) throw await gsHttpError(res);
    const items = ((await res.json()).places || []).map(g => { const q = { lat: g.location.latitude, lng: g.location.longitude }; return { name: (g.displayName || {}).text || '停車場', rating: g.rating || 0, n: g.userRatingCount || 0, lat: q.lat, lng: q.lng, d: dist(t, q) }; }).sort((a, b) => a.d - b.d);
    clearPk(); PK = { pid: t.id, items, more: false }; drawPk();
    refreshCard(); setSheet('half');
    const g = pkGroups(), pts = g.brand.concat(g.good);
    map.fitBounds([[t.lat, t.lng]].concat((pts.length ? pts : items.slice(0, 5)).map(x => [x.lat, x.lng])), { paddingTopLeft: [30, $('top').offsetHeight + 20], paddingBottomRight: [30, sheetH + 20], maxZoom: 17 });
    if (!items.length) toast('800 公尺內沒有找到停車場');
  } catch (e) { toast(e.name === 'TypeError' ? '連不上 Google：' + e.message : e.message); }
}
async function gsSearch() {
  const q = $('gsQ').value.trim(), key = GS.key();
  if (!key) return gsMsg('還沒設定 Google 金鑰：到「設定」→「Google 搜尋與加入：金鑰設定」貼上。', 1);
  if (!q) return gsMsg('請輸入店名或關鍵字');
  const c = visCenter(), r = +$('gsR').value, body = { textQuery: q, languageCode: 'zh-TW', pageSize: 20 };
  if (r > 0) { const dl = r / 111320, dn = r / (111320 * Math.cos(c.lat * Math.PI / 180)); body.locationRestriction = { rectangle: { low: { latitude: c.lat - dl, longitude: c.lng - dn }, high: { latitude: c.lat + dl, longitude: c.lng + dn } } }; }      // 真的只找這個範圍（bias 只是「優先」，會跑到很遠）
  const T = $('gsT').value, S = +$('gsS').value, P = $('gsP').value;      // 篩選交給 Google 在伺服器端做：同樣 1 次請求，回來的 20 筆都符合條件
  if (T) { body.includedType = T; body.strictTypeFiltering = true; }
  if (S) body.minRating = S;
  if (P) body.priceLevels = P.split(',');
  if ($('gsO').checked) body.openNow = true;
  ['gsT', 'gsS', 'gsP', 'gsR'].forEach(id => store.set('gs:' + id, $(id).value)); store.set('gs:gsO', $('gsO').checked);
  $('gsGo').disabled = true; gsMsg('搜尋中…'); $('gsRes').innerHTML = '';
  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': GS_FIELDS }, body: JSON.stringify(body) });
    if (!res.ok) throw await gsHttpError(res);
    GS_RES = (await res.json()).places || [];
    gsMsg(GS_RES.length ? `找到 ${GS_RES.length} 間（${r ? '地圖中心 ' + r / 1000 + ' 公里內' : '不限範圍'}）` : '沒有找到，換個關鍵字或放寬範圍試試。');
    $('gsRes').innerHTML = GS_RES.map((g, i) => {
      const nm = (g.displayName || {}).text || '', d = dist(c, { lat: g.location.latitude, lng: g.location.longitude }), mine = PLACES.some(p => gsSame(g, p));
      return `<div class="gsr" data-gsi="${i}"><div><div class="nm"><span class="ki">${svg(gsKindOf(g), 17, COLOR[gsKindOf(g)])}</span> ${esc(nm)}</div><div class="ds">${esc((g.primaryTypeDisplayName || {}).text || '')}${g.rating ? '・⭐ ' + g.rating : ''}・${fmtDist(d)}${g.businessStatus && g.businessStatus !== 'OPERATIONAL' ? '・已歇業／暫停' : ''}</div><div class="ds">${esc(g.formattedAddress || '')}</div></div>${mine ? '<span class="ok">已在我的地標</span>' : `<button data-gsadd="${i}">＋加入</button>`}</div>`;
    }).join('');
    if (GS_RES.length) { $('gs').hidden = true; drawGs(); gsShowBar(); fitGs(); }      // 結果直接標在地圖上；清單用上方的「清單」鈕再打開
  } catch (e) { gsMsg(e.name === 'TypeError' ? '連不上 Google（沒有網路，或金鑰設定有問題）：' + e.message : e.message, 1); }
  $('gsGo').disabled = false;
}
function gsToPlace(g) {
  const nm = (g.displayName || {}).text || '', typ = (g.primaryTypeDisplayName || {}).text || '', cc = ((g.addressComponents || []).find(c => (c.types || []).includes('country')) || {}).shortText || '';
  const per = (g.regularOpeningHours || {}).periods, P = x => ({ day: x.day, hour: x.hour, minute: x.minute || 0 });
  const p = { name: clip(nm), lat: g.location.latitude, lng: g.location.longitude, address: clip(g.formattedAddress), note: '', url: safeUrl(g.googleMapsUri), lists: ['Google 搜尋加入'], cc: String(cc).slice(0, 2).toUpperCase(),
    saved: new Date().toISOString().slice(0, 10), gid: g.id, tags: typ ? [clip(typ, 40)] : [] };
  const kind = gsKindOf(g); if (kind && kind !== '其他') p.kind = kind;
  if (per && per.length) p.hours = { periods: per.filter(x => x.open).map(x => Object.assign({ open: P(x.open) }, x.close ? { close: P(x.close) } : {})) };
  if (g.rating != null) { p.grating = g.rating; p.gn = g.userRatingCount; }
  const pr = { PRICE_LEVEL_INEXPENSIVE: '$', PRICE_LEVEL_MODERATE: '$$', PRICE_LEVEL_EXPENSIVE: '$$$', PRICE_LEVEL_VERY_EXPENSIVE: '$$$$' }[g.priceLevel]; if (pr) p.price = pr;
  if (g.businessStatus === 'CLOSED_PERMANENTLY') p.closed = true;
  return p;
}
function gsAdd(i, btn) {
  const g = GS_RES[i]; if (!g) return;
  const p = gsToPlace(g);
  merge([Object.assign({}, p)], true);
  CUSTOM = CUSTOM.filter(c => c.gid !== p.gid).concat([p]); REMOVED = REMOVED.filter(x => x !== p.gid); store.set('custom:v1', CUSTOM); store.set('custom:removed', REMOVED); store.set('custom:dirty', true);
  btn.outerHTML = '<span class="ok">已加入 ✓</span>';
  render(); drawGs(); toast(`已加入「${p.name}」`); pushCustom();
}
function gsRemove(p) {
  if (!confirm(`把「${p.name}」從我的地標移除？`)) return;
  PLACES = PLACES.filter(x => x.id !== p.id); CUSTOM = CUSTOM.filter(c => c.gid !== p.gid); REMOVED = [...new Set([...REMOVED, p.gid])];
  store.set('places:v1', PLACES); store.set('custom:v1', CUSTOM); store.set('custom:removed', REMOVED); store.set('custom:dirty', true);
  closeCard(); render(); toast(`已移除「${p.name}」`); pushCustom();
}
async function encryptJSON(obj, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const km = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)))), out = new Uint8Array(31 + ct.length);
  out.set([77, 80, 49]); out.set(salt, 3); out.set(iv, 19); out.set(ct, 31); return out;      // 'MP1'＋salt＋iv＋密文，格式和 places.bin 一樣
}
const bytesB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
async function pushCustom(retry = 0) {
  const tok = GS.tok(), pass = store.get('sync:pass', '');
  if (!tok || !pass) { if (!retry) toast('已加入這支手機；沒設定 GitHub 金鑰，所以電腦不會收到'); return; }
  if (CUSTOM_PUSHING && !retry) return; CUSTOM_PUSHING = true;
  try {
    const url = `https://api.github.com/repos/${GS.repo}/contents/${GS.path}`, H = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tok, 'X-GitHub-Api-Version': '2022-11-28' };
    const g = await fetch(url, { headers: H, cache: 'no-store' });
    if (g.status === 401 || g.status === 403) throw new Error('GitHub 金鑰不對或沒有權限');
    let sha = null, remote = [], rrem = [];
    if (g.ok) { const j = await g.json(); sha = j.sha; try { const d = await decryptPlaces(Uint8Array.from(atob(String(j.content).replace(/\s/g, '')), c => c.charCodeAt(0)), pass); remote = d.places || []; rrem = d.removed || []; } catch (e) { remote = []; } }
    const mine = new Set(CUSTOM.map(c => c.gid)), gone = [...new Set([...REMOVED, ...rrem])].filter(x => !mine.has(x));     // 手機上又加回來的不算移除
    const m = new Map(); remote.concat(CUSTOM).forEach(c => { if (!gone.includes(c.gid)) m.set(c.gid || c.name + c.lat, c); });
    const body = { message: 'custom places', content: bytesB64(await encryptJSON({ v: 1, places: [...m.values()], removed: gone }, pass)) }; if (sha) body.sha = sha;
    const r = await fetch(url, { method: 'PUT', headers: H, body: JSON.stringify(body) });
    if ((r.status === 409 || r.status === 422) && retry < 3) { CUSTOM_PUSHING = false; return pushCustom(retry + 1); }
    if (!r.ok) throw new Error('上傳失敗 ' + r.status);
    store.set('custom:dirty', false); toast('已送到電腦，下次同步會併入');
  } catch (e) { toast('送到電腦失敗，之後會自動再試：' + e.message); }
  finally { CUSTOM_PUSHING = false; }
}
window.addEventListener('online', () => { if (store.get('custom:dirty', false)) pushCustom(); });
$('btnGsClose').onclick = () => { $('gs').hidden = true; };
$('gs').addEventListener('pointerdown', e => { if (e.target === $('gs')) $('gs').hidden = true; });
$('gsbarList').onclick = () => { $('gs').hidden = false; };
$('gsbarClr').onclick = gsClear;
$('gsGo').onclick = gsSearch;
$('gsQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); gsSearch(); } });
$('gsRes').addEventListener('click', e => {
  const b = e.target.closest('[data-gsadd]'); if (b) return gsAdd(+b.dataset.gsadd, b);
  const r = e.target.closest('[data-gsi]'); if (!r) return; const g = GS_RES[+r.dataset.gsi], mine = g && PLACES.find(p => gsSame(g, p));
  $('gs').hidden = true; if (mine) select(mine); else showGsCard(+r.dataset.gsi);
});
['gsT', 'gsS', 'gsP', 'gsR'].forEach(id => { const v = store.get('gs:' + id, null); if (v != null) $(id).value = v; }); $('gsO').checked = store.get('gs:gsO', false);
$('gsKey').value = GS.key(); $('gsTok').value = GS.tok();
$('btnGsSave').onclick = () => { store.set('gs:key', $('gsKey').value.trim()); store.set('gs:token', $('gsTok').value.trim()); toast('已儲存'); if (store.get('custom:dirty', false)) pushCustom(); };
$('showGs').onchange = e => { $('gsKey').type = $('gsTok').type = e.target.checked ? 'text' : 'password'; };
function gsFoot() { return UI.q ? `<div class="gs-foot"><button class="emp-btn" data-act="gs">🔍 在 Google 地圖搜尋「${esc(UI.q)}」</button></div>` : ''; }

/* ---------- 啟動 ---------- */
PLACES = PLACES.filter(p => !p.unnamed);
PLACES.forEach(p => { p.cats = deriveCats(p); });
setSheet('half');
render();
syncRatings(false);
startGeo();
trySync(false);
if (store.get('custom:dirty', false)) pushCustom();
setTimeout(() => { if (!ME && PLACES.length) fitAll(PLACES); }, 3500);   // 沒有定位（或被拒絕）才縮放到全部地點
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => { });
