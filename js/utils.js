/* 工具函数 */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/* Toast */
let _toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(_toastT);
  _toastT = setTimeout(() => t.classList.remove('show'), 2200);
}

/* 底部弹层 */
function openSheet(html) { $('#sheetBody').innerHTML = html; document.body.classList.add('sheet-open'); }
function closeSheet() { document.body.classList.remove('sheet-open'); }

/* 颜色工具 */
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
function hsl2hex(h, s, l) {
  const f = n => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

/* 拍照/相册图片压缩为 dataURL */
function compressImage(file, maxSide = 760, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = e => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

/* 从照片中提取主色（过滤灰白背景） */
function extractDominantColor(dataUrl) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const s = 64, c = document.createElement('canvas');
        c.width = s; c.height = s;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0, s, s);
        const d = x.getImageData(0, 0, s, s).data;
        const bins = Array.from({ length: 12 }, () => ({ n: 0, h: 0, s: 0, l: 0 }));
        for (let i = 0; i < d.length; i += 4) {
          const [h, sa, l] = rgb2hsl(d[i], d[i + 1], d[i + 2]);
          if (sa < 0.14 || l < 0.12 || l > 0.94) continue;
          const b = Math.floor(h / 30) % 12;
          bins[b].n++; bins[b].h += h; bins[b].s += sa; bins[b].l += l;
        }
        let best = null;
        for (const b of bins) if (b.n > 0 && (!best || b.n > best.n)) best = b;
        if (!best || best.n < 6) return resolve('#9aa0a6');
        resolve(hsl2hex(
          best.h / best.n,
          Math.min(0.85, Math.max(0.35, best.s / best.n)),
          Math.min(0.72, Math.max(0.45, best.l / best.n))
        ));
      } catch (e) { resolve('#9aa0a6'); }
    };
    img.onerror = () => resolve('#9aa0a6');
    img.src = dataUrl;
  });
}

/* 照片选择（复用隐藏 input；cb(dataUrl)） */
function pickPhoto(cb) {
  window._photoCb = cb;
  $('#fileGallery').value = '';
  $('#fileGallery').click();
}
function shootPhoto(cb) {
  window._photoCb = cb;
  $('#fileCamera').value = '';
  $('#fileCamera').click();
}

/* 繁体→简体：覆盖常见地名用字，修正定位/搜索返回的繁体区县名（如 雙流區→双流区） */
const _T2S = (() => {
  const p =
    '雙双區区縣县鎮镇鄉乡灣湾嶺岭島岛灘滩溝沟壩坝橋桥峽峡嶼屿窪洼嶽岳嶗崂崍崃甌瓯崗岗' +
    '東东亞亚內内門门關关陽阳陰阴廣广華华長长烏乌馬马龍龙鳳凤鳴鸣雞鸡鶴鹤鴨鸭鹽盐銀银鐵铁銅铜電电臺台壩坝' +
    '濟济爾尔慶庆齊齐魯鲁貴贵雲云寧宁蘭兰瀋沈陝陕開开鄭郑萊莱蕪芜廈厦漢汉隨随荊荆黃黄樂乐潯浔欒栾婁娄懷怀紹绍興兴義义麗丽溫温蘆芦萬万澤泽' +
    '滄沧棗枣莊庄濰潍煙烟許许頂顶駐驻岡冈壺壶權权絳绛聞闻運运呂吕遼辽營营錦锦撫抚順顺燈灯調调蓋盖樺桦琿珲圖图們们訥讷蘿萝賢贤誼谊遜逊孫孙彥彦蔭荫湯汤帶带巒峦倫伦貝贝額额滿满豐丰頭头薩萨則则環环靜静衛卫隴陇澗涧涇泾瑪玛納纳輪轮車车葉叶麥麦庫库園园鑼锣觀观離离盤盘蘇苏揚扬澠渑驛驿渦涡滎荥潁颍' +
    '貢贡涼凉為为稜棱夾夹爐炉覺觉達达會会騰腾沖冲祿禄勸劝尋寻粵粤贛赣閩闽瓊琼肅肃連连憑凭橫横靈灵賀贺欽钦來来賓宾個个舊旧韓韩鄲郸寶宝藍蓝樓楼閣阁縉缙灤滦遷迁監监應应蘄蕲墊垫綿绵閬阆經经彌弥邊边綠绿硯砚疇畴劍剑瀾澜凱凯勻匀獨独習习務务織织餘余鷹鹰饒饶壽寿' +
    '臨临濱滨瀏浏瀘泸潛潜';
  const m = new Map();
  for (let i = 0; i < p.length; i += 2) m.set(p[i], p[i + 1]);
  return m;
})();
function t2s(s) {
  s = String(s ?? '');
  let out = '';
  for (const ch of s) out += _T2S.get(ch) || ch;
  return out;
}
