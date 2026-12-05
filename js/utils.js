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
