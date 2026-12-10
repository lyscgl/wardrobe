/* 搭配模块：试衣间（WebGL 3D 人偶优先，SVG 四平面兜底）、发型切换、照片贴图、套装管理
   规则：待洗衣物不参与搭配；含待洗衣物的套装无法穿上
   SVG 兜底原理：4 个平面分别显示 正面/左侧面/背面/右侧面，
   平面角 f=0 l=90 b=180 r=-90，容器 rotateY(r) 时平面可见当 cos(r+平面角)>0，
   配合 opacity 交叉淡化 + backface-visibility 实现任意角度自然过渡 */
const Match = {
  SLOTS: [['outer', '外套'], ['top', '上装'], ['bottom', '下装'], ['shoes', '鞋'], ['acc', '配饰']],
  gender: localStorage.getItem('wardrobe-gender') || 'female',
  hair: localStorage.getItem('wardrobe-hair') || 'straight',
  rot: 0,
  mode3d: false,
  look: (() => { try { return JSON.parse(localStorage.getItem('look') || '{}'); } catch (e) { return {}; } })(),
  _worn: {},

  async init() {
    this.renderGender();
    this.renderSlots();
    this.renderOutfits();
    await this.initModel();
    this.renderModel();
    $$('#genderSw button').forEach(b => b.onclick = () => {
      if (b.dataset.g === this.gender) return;
      this.gender = b.dataset.g;
      localStorage.setItem('wardrobe-gender', this.gender);
      this.renderGender();
      if (this.mode3d) this.switchAvatar(); else this.renderModel();
    });
    /* 视角快捷按钮 */
    $$('#viewBtns button').forEach(b => b.onclick = () => this.viewTo(+b.dataset.r));
    /* 发型切换（3D 人偶为固定发型，仅 SVG 兜底模式可用） */
    $$('#hairChips button').forEach(b => b.classList.toggle('on', b.dataset.h === this.hair));
    $$('#hairChips button').forEach(b => b.onclick = () => {
      this.hair = b.dataset.h;
      localStorage.setItem('wardrobe-hair', this.hair);
      $$('#hairChips button').forEach(x => x.classList.toggle('on', x === b));
      if (!this.mode3d) this.renderPlanes();
    });
    if (!this.mode3d) this.bindDrag();
    $('#btnClearLook').onclick = () => {
      this.look = {};
      localStorage.setItem('look', JSON.stringify(this.look));
      this.renderSlots(); this.renderModel(); this.renderOutfits();
      App.refreshOverview();
      toast('已清空穿搭');
    };
    $('#btnSaveOutfit').onclick = () => this.saveOutfit();
  },

  refresh() { this.renderSlots(); this.renderModel(); this.renderOutfits(); },

  /* ---- 3D 模型接入：WebGL 人偶优先，失败回退 SVG 四平面 ---- */
  async initModel() {
    const box = $('#modelBox');
    let lastErr = '';
    try {
      let ready = self.__m3dReady;
      if (ready === undefined) {
        ready = await new Promise(res => {
          const t0 = Date.now();
          const check = () => {
            if (self.__m3dReady !== undefined) res(self.__m3dReady);
            else if (Date.now() - t0 > 5000) res(null);
            else setTimeout(check, 60);
          };
          check();
        });
      }
      /* __m3dReady 是 Promise<Model3D|null>，必须先解开再调用 */
      const M = ready && typeof ready.then === 'function' ? await ready : ready;
      if (!M) throw new Error(self.__m3dErr || '模型模块未就绪');
      if (!(await M.init(box))) throw new Error('init 失败');
      box.classList.add('d3', 'loading');
      try {
        await M.setGender(this.gender);
        this.mode3d = true;
        box.classList.remove('loading');
      } catch (e) {
        const st = e && e.stack ? String(e.stack) : '';
        const fr = st.match(/at\s+(?:async\s+)?(\S+?)\s*\([^()\n]*?:(\d+):\d+\)/) || st.match(/at\s+[^\s()]*?:(\d+):\d+/);
        lastErr = '切换性别: ' + (e && e.message || e) + (fr ? ` [${fr[2] ? fr[1] + ':' + fr[2] : '行' + fr[1]}]` : '');
        console.error('[m3d] setGender 异常:', e);
        this.teardown3d();
      }
    } catch (e) {
      lastErr = (e && (e.message || String(e))) || '未知错误';
      this.teardown3d();
    }
    if (this.mode3d) {
      const rotEl = $('#modelRot');
      if (rotEl) rotEl.style.display = 'none';
      const hair = $('#hairChips');
      if (hair) hair.style.display = 'none';
      const hint = $('.drag-hint');
      if (hint) hint.textContent = '3D 模型 · 拖动 360° 旋转 · 滚轮/双指缩放';
    } else {
      if (lastErr) console.error('[m3d] 回退SVG:', lastErr);
      const hint = $('.drag-hint');
      if (hint) hint.textContent = lastErr ? ('3D加载失败: ' + lastErr) : '左右拖动模型可旋转';
      this.renderPlanes();
    }
  },

  async switchAvatar() {
    const box = $('#modelBox');
    box.classList.add('loading');
    try {
      await self.Model3D.setGender(this.gender);
      this.rot = 0;
      this.syncViewBtns();
      this.renderModel();
    } catch (e) {
      /* 切换人偶失败（如网络中断）：回退 SVG 模式 */
      this.mode3d = false;
      this.teardown3d();
      const rotEl = $('#modelRot'); if (rotEl) rotEl.style.display = '';
      const hair = $('#hairChips'); if (hair) hair.style.display = '';
      const hint = $('.drag-hint'); if (hint) hint.textContent = '左右拖动模型可旋转';
      this.renderModel();
    }
    box.classList.remove('loading');
  },

  /* 撤除 3D：移除 canvas、角标与 d3 样式，恢复 SVG 展示 */
  teardown3d() {
    const box = $('#modelBox');
    box.classList.remove('d3', 'loading');
    const c = box.querySelector('.model-canvas');
    if (c) c.remove();
    const ov = $('#wearOverlay');
    if (ov) ov.remove();
  },

  viewTo(r) {
    this.rot = r;
    if (this.mode3d) {
      self.Model3D.setView(r);
      this.syncViewBtns();
    } else {
      this.applyRot();
    }
  },

  syncViewBtns() {
    $$('#viewBtns button').forEach(b => b.classList.toggle('on', +b.dataset.r === this.rot));
  },

  /* 外套/配饰：3D 人偶暂不建模，以角标形式贴在模型区右上角 */
  renderWearOverlay() {
    const box = $('#modelBox');
    let ov = $('#wearOverlay');
    if (!ov) { ov = document.createElement('div'); ov.id = 'wearOverlay'; box.appendChild(ov); }
    const items = this.SLOTS
      .filter(([slot]) => slot === 'outer' || slot === 'acc')
      .map(([slot, label]) => ({ slot, label, it: this._worn[slot] }))
      .filter(x => x.it);
    ov.hidden = !items.length;
    ov.innerHTML = items.map(x => `
      <button class="wear-chip" data-x="${x.slot}">
        <img src="${x.it.photo}" alt=""><span>${escapeHtml(x.label)}</span><i>✕</i>
      </button>`).join('');
    $$('#wearOverlay .wear-chip').forEach(b => b.onclick = () => this.takeOff(b.dataset.x));
  },

  renderGender() {
    $$('#genderSw button').forEach(b => b.classList.toggle('on', b.dataset.g === this.gender));
  },

  async getItem(id) {
    if (!id) return null;
    return (await this.allClothes()).find(x => x.id === id) || null;
  },
  async allClothes() { return await DB.getAll('clothes'); },

  /* 部位槽 */
  async renderSlots() {
    const clothes = await this.allClothes();
    $('#slots').innerHTML = this.SLOTS.map(([slot, label]) => {
      const it = clothes.find(x => x.id === this.look[slot]);
      return `
        <button class="slot-row" data-slot="${slot}">
          ${it ? `<img class="slot-thumb" src="${it.photo}">` : `<span class="slot-thumb empty">＋</span>`}
          <div class="slot-txt">
            <div class="slot-label">${label}</div>
            <div class="slot-val ${it ? '' : 'none'}">${it ? escapeHtml(it.name) + (it.state === 'wash' ? '（已待洗）' : '') : '点击选择'}</div>
          </div>
          ${it ? `<span class="slot-x" data-x="${slot}">✕</span>` : ''}
        </button>`;
    }).join('');
    $$('#slots .slot-row').forEach(b => b.onclick = e => {
      if (e.target.dataset.x) { this.takeOff(e.target.dataset.x); return; }
      this.pickSlot(b.dataset.slot);
    });
  },

  /* ---- 模型渲染：3D 或 SVG 兜底 ---- */
  async renderModel() {
    const clothes = await this.allClothes();
    this._worn = {};
    for (const [slot] of this.SLOTS) this._worn[slot] = clothes.find(x => x.id === this.look[slot]) || null;
    if (this.mode3d) {
      self.Model3D.setWorn({ top: this._worn.top, bottom: this._worn.bottom, shoes: this._worn.shoes });
      this.renderWearOverlay();
    } else {
      this.renderPlanes();
    }
  },

  renderPlanes() {
    const rot = $('#modelRot');
    if (!rot) return;
    const planes = [['f', 0], ['l', 90], ['b', 180], ['r', -90]];
    rot.innerHTML = planes.map(([k, a]) =>
      `<div class="model-plane" data-p="${k}" style="transform:rotateY(${a}deg)">${this.figSVG(k)}</div>`).join('');
    this.applyRot();
  },

  applyRot() {
    const rotEl = $('#modelRot');
    if (!rotEl) return;
    rotEl.style.transform = `rotateY(${this.rot}deg)`;
    const r = this.rot;
    $$('#modelRot .model-plane').forEach(pl => {
      const p = { f: 0, l: 90, b: 180, r: -90 }[pl.dataset.p];
      const d = ((r + p) % 360 + 540) % 360 - 180;
      const c = Math.cos(d * Math.PI / 180);
      pl.style.opacity = c > 0 ? Math.min(1, Math.pow(c, 0.72)).toFixed(3) : 0;
    });
    const nearest = ((Math.round(r / 90) * 90) % 360 + 360) % 360;
    $$('#viewBtns button').forEach(b => b.classList.toggle('on', +b.dataset.r === nearest));
  },

  bindDrag() {
    const box = $('#modelBox'), rotEl = $('#modelRot');
    if (!box || !rotEl) return;
    let sx = 0, sr = 0, on = false;
    box.addEventListener('pointerdown', e => {
      on = true; sx = e.clientX; sr = this.rot;
      rotEl.classList.add('dragging');
      try { box.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    });
    box.addEventListener('pointermove', e => {
      if (!on) return;
      this.rot = sr + (e.clientX - sx) * 0.55;
      this.applyRot();
    });
    const end = () => {
      if (!on) return;
      on = false;
      rotEl.classList.remove('dragging');
      this.rot = ((Math.round(this.rot / 90) * 90) % 360 + 360) % 360;
      this.applyRot();
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
  },

  /* 贴图：有照片用 clipPath+image，否则纯色 */
  shape(pid, d, item, photoKey) {
    if (!item) return '';
    const photo = (photoKey && item[photoKey]) ? item[photoKey] : item.photo;
    if (photo) {
      return `<clipPath id="${pid}"><path d="${d}"/></clipPath>` +
        `<image href="${photo}" clip-path="url(#${pid})" x="0" y="0" width="220" height="460" preserveAspectRatio="xMidYMid slice"/>` +
        `<path d="${d}" fill="none" stroke="rgba(40,30,20,.18)" stroke-width="1.2"/>`;
    }
    return `<path d="${d}" fill="${item.color || '#9aa0a6'}" stroke="rgba(40,30,20,.18)" stroke-width="1.2"/>`;
  },
  rectShape(pid, x, y, w, h, rx, item, photoKey) {
    if (!item) return '';
    const photo = (photoKey && item[photoKey]) ? item[photoKey] : item.photo;
    const r = `x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"`;
    if (photo) {
      return `<clipPath id="${pid}"><rect ${r}/></clipPath>` +
        `<image href="${photo}" clip-path="url(#${pid})" x="0" y="0" width="220" height="460" preserveAspectRatio="xMidYMid slice"/>` +
        `<rect ${r} fill="none" stroke="rgba(40,30,20,.18)" stroke-width="1.2"/>`;
    }
    return `<rect ${r} fill="${item.color || '#9aa0a6'}" stroke="rgba(40,30,20,.18)" stroke-width="1.2"/>`;
  },

  figSVG(pk) {
    const g = this.gender, w = this._worn || {};
    const inner = pk === 'b' ? this.viewBack(w, g, pk)
      : pk === 'f' ? this.viewFront(w, g, pk)
        : this.viewSide(w, g, pk);
    if (pk === 'l') {
      return `<svg viewBox="0 0 220 460" xmlns="http://www.w3.org/2000/svg"><g transform="translate(220,0) scale(-1,1)">${inner}</g></svg>`;
    }
    return `<svg viewBox="0 0 220 460" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
  },

  /* 正面视角 */
  viewFront(w, g, pk) {
    const SKIN = '#f7cfae';
    const m = g === 'male';
    const top = w.top, bot = w.bottom, out = w.outer, sh = w.shoes, acc = w.acc;
    const sleeve = top ? (top.sleeve || 'short') : 'short';
    let s = `<ellipse cx="110" cy="444" rx="56" ry="8" fill="#00000014"/>`;

    /* 后层头发（脑后长发） */
    s += this.hairLayer('f', 'back', g, pk);

    /* 身体 */
    s += `<rect x="90" y="195" width="16" height="245" rx="9" fill="${SKIN}"/>` +
      `<rect x="114" y="195" width="16" height="245" rx="9" fill="${SKIN}"/>` +
      `<g transform="rotate(9 70 120)"><rect x="62" y="112" width="16" height="112" rx="8" fill="${SKIN}"/></g>` +
      `<g transform="rotate(-9 150 120)"><rect x="142" y="112" width="16" height="112" rx="8" fill="${SKIN}"/></g>` +
      `<path d="${m
        ? 'M84,96 C83,126 87,154 92,174 C95,192 102,208 110,208 C118,208 125,192 128,174 C133,154 137,126 136,96 Z'
        : 'M88,96 C87,124 89,148 93,166 C96,186 102,206 110,206 C118,206 124,186 127,166 C131,148 133,124 132,96 Z'}" fill="${SKIN}"/>` +
      `<rect x="101" y="74" width="18" height="24" rx="7" fill="${SKIN}"/>` +
      `<circle cx="110" cy="52" r="30" fill="${SKIN}"/>`;

    /* 下装 */
    if (bot) s += this.shape(pk + '-bt', 'M88,188 L132,188 L131,344 L113,344 L112,254 L108,254 L107,344 L89,344 Z', bot);

    /* 上装躯干（贴图） */
    if (top) {
      if (sleeve === 'none') {
        s += this.shape(pk + '-tp', 'M96,95 L93,200 L127,200 L124,95 Q110,106 96,95 Z', top);
      } else if (sleeve === 'long') {
        s += this.shape(pk + '-tp', 'M88,94 L89,200 L131,200 L132,94 Q110,106 88,94 Z', top);
      } else {
        s += this.shape(pk + '-tp', 'M88,94 L64,124 L76,150 L90,132 L89,200 L131,200 L130,132 L144,150 L156,124 L132,94 Q110,106 88,94 Z', top);
      }
      s += `<path d="M97,95 Q110,107 123,95" stroke="#00000025" stroke-width="1.5" fill="none"/>`;
    }
    /* 长袖（纯色袖筒盖住手臂） */
    if (top && sleeve === 'long') {
      const c = top.color || '#9aa0a6';
      s += `<g transform="rotate(9 70 120)"><rect x="59" y="110" width="22" height="105" rx="10" fill="${c}" stroke="rgba(40,30,20,.15)" stroke-width="1"/></g>` +
        `<g transform="rotate(-9 150 120)"><rect x="139" y="110" width="22" height="105" rx="10" fill="${c}" stroke="rgba(40,30,20,.15)" stroke-width="1"/></g>`;
    }

    /* 外套 */
    if (out) {
      s += this.shape(pk + '-o1', 'M86,92 L58,124 L70,156 L86,134 L84,262 L106,258 L108,106 Z', out);
      s += this.shape(pk + '-o2', 'M134,92 L162,124 L150,156 L134,134 L136,262 L114,258 L112,106 Z', out);
      s += `<path d="M86,92 L108,106 M134,92 L112,106" stroke="#00000030" stroke-width="1.5" fill="none"/>`;
    }

    /* 鞋 */
    if (sh) {
      s += this.shape(pk + '-s1', 'M86,420 Q86,440 102,440 L110,440 L110,420 Z', sh);
      s += this.shape(pk + '-s2', 'M110,420 L110,440 L118,440 Q134,440 134,420 Z', sh);
    }

    /* 配饰仅正面渲染 */
    if (acc) {
      s += this.shape(pk + '-a1', 'M92,78 Q110,92 128,78 L131,92 Q110,106 89,92 Z', acc);
      s += this.shape(pk + '-a2', 'M116,98 L124,134 L110,136 L107,100 Z', acc);
    }

    /* 前层头发（刘海/胸前发辫）+ 表情 */
    s += this.hairLayer('f', 'front', g, pk);
    s += `<circle cx="100" cy="50" r="2.6" fill="#5b4a3f"/><circle cx="120" cy="50" r="2.6" fill="#5b4a3f"/>` +
      `<ellipse cx="91" cy="60" rx="4.5" ry="3.4" fill="#ffb3ba" opacity="0.55"/><ellipse cx="129" cy="60" rx="4.5" ry="3.4" fill="#ffb3ba" opacity="0.55"/>` +
      `<path d="M104,62 Q110,68 116,62" stroke="#d97b6c" stroke-width="2" fill="none" stroke-linecap="round"/>`;
    return s;
  },

  /* 背面视角（无表情；长发盖住后背） */
  viewBack(w, g, pk) {
    const SKIN = '#f7cfae';
    const m = g === 'male';
    const top = w.top, bot = w.bottom, out = w.outer, sh = w.shoes;
    const sleeve = top ? (top.sleeve || 'short') : 'short';
    let s = `<ellipse cx="110" cy="444" rx="56" ry="8" fill="#00000014"/>`;

    /* 身体 */
    s += `<rect x="90" y="195" width="16" height="245" rx="9" fill="${SKIN}"/>` +
      `<rect x="114" y="195" width="16" height="245" rx="9" fill="${SKIN}"/>` +
      `<g transform="rotate(-9 70 120)"><rect x="62" y="112" width="16" height="112" rx="8" fill="${SKIN}"/></g>` +
      `<g transform="rotate(9 150 120)"><rect x="142" y="112" width="16" height="112" rx="8" fill="${SKIN}"/></g>` +
      `<path d="${m
        ? 'M84,96 C83,126 87,154 92,174 C95,192 102,208 110,208 C118,208 125,192 128,174 C133,154 137,126 136,96 Z'
        : 'M88,96 C87,124 89,148 93,166 C96,186 102,206 110,206 C118,206 124,186 127,166 C131,148 133,124 132,96 Z'}" fill="${SKIN}"/>` +
      `<rect x="101" y="74" width="18" height="24" rx="7" fill="${SKIN}"/>` +
      `<circle cx="110" cy="52" r="30" fill="${SKIN}"/>`;

    if (bot) s += this.shape(pk + '-bt', 'M88,188 L132,188 L131,344 L113,344 L112,254 L108,254 L107,344 L89,344 Z', bot);

    if (top) {
      if (sleeve === 'none') {
        s += this.shape(pk + '-tp', 'M96,95 L94,200 L126,200 L124,95 Q110,102 96,95 Z', top);
      } else if (sleeve === 'long') {
        s += this.shape(pk + '-tp', 'M89,94 L89,200 L131,200 L131,94 Q110,101 89,94 Z', top);
      } else {
        s += this.shape(pk + '-tp', 'M89,94 L64,124 L76,150 L90,132 L89,200 L131,200 L130,132 L144,150 L156,124 L131,94 Q110,101 89,94 Z', top);
      }
    }
    if (top && sleeve === 'long') {
      const c = top.color || '#9aa0a6';
      s += `<g transform="rotate(-9 70 120)"><rect x="59" y="110" width="22" height="105" rx="10" fill="${c}" stroke="rgba(40,30,20,.15)" stroke-width="1"/></g>` +
        `<g transform="rotate(9 150 120)"><rect x="139" y="110" width="22" height="105" rx="10" fill="${c}" stroke="rgba(40,30,20,.15)" stroke-width="1"/></g>`;
    }
    if (out) {
      s += this.shape(pk + '-o1', 'M88,92 L60,124 L72,156 L88,134 L86,262 L134,262 L132,134 L148,156 L160,124 L132,92 Q110,100 88,92 Z', out);
    }
    if (sh) {
      s += this.shape(pk + '-s1', 'M86,420 Q86,440 102,440 L110,440 L110,420 Z', sh);
      s += this.shape(pk + '-s2', 'M110,420 L110,440 L118,440 Q134,440 134,420 Z', sh);
    }

    /* 长发/发辫盖在衣服后背之上 */
    s += this.hairLayer('b', 'back', g, pk);
    return s;
  },

  /* 侧面视角（右侧面：面朝屏幕右侧；左侧面平面由外层镜像） */
  viewSide(w, g, pk) {
    const SKIN = '#f7cfae', SKIN2 = '#eec39d';
    const m = g === 'male';
    const top = w.top, bot = w.bottom, out = w.outer, sh = w.shoes;
    const sleeve = top ? (top.sleeve || 'short') : 'short';
    /* 袖子贴图：有袖侧花纹图优先，其次正面照，无照片回退纯色 */
    const sleevePhotoKey = (top && top.sleevePattern && top.sleevePhoto) ? 'sleevePhoto' : undefined;

    let s = `<ellipse cx="110" cy="444" rx="52" ry="8" fill="#00000014"/>`;

    /* 脑后头发（贴头后侧） */
    s += this.hairLayer('s', 'back', g, pk);

    /* 腿（前后两条） */
    s += `<rect x="98" y="198" width="17" height="242" rx="9" fill="${SKIN2}"/>` +
      `<rect x="107" y="200" width="17" height="240" rx="9" fill="${SKIN}"/>`;

    /* 躯干（侧面轮廓，女性含胸线） */
    s += `<path d="${m
      ? 'M101,96 C98,114 99,140 102,160 C104,180 106,200 110,208 L118,208 C122,196 124,176 124,156 C127,136 128,116 126,98 Q114,92 101,96 Z'
      : 'M101,96 C98,115 98,135 102,152 C104,170 105,190 108,206 L118,206 C121,192 122,176 122,160 C129,146 130,120 127,102 Q115,93 101,96 Z'}" fill="${SKIN}"/>` +
      `<rect x="100" y="74" width="17" height="24" rx="7" fill="${SKIN}"/>` +
      `<circle cx="109" cy="52" r="30" fill="${SKIN}"/>` +
      `<path d="M136,44 C143,48 143,56 135,58 Z" fill="${SKIN}"/>` +
      `<ellipse cx="104" cy="55" rx="5" ry="7.5" fill="${SKIN}" stroke="rgba(0,0,0,.08)"/>`;

    /* 下装（侧面单筒） */
    if (bot) s += this.shape(pk + '-bt', 'M96,188 L124,188 L126,344 L104,344 Z', bot);

    /* 手臂（垂在体侧，竖直以便袖子贴图） */
    s += `<rect x="115" y="112" width="15" height="112" rx="7" fill="${SKIN}"/>`;

    /* 上装（侧面） */
    if (top) {
      if (sleeve === 'none') {
        s += this.shape(pk + '-tp', 'M101,95 L99,200 L121,200 L123,95 Q112,103 101,95 Z', top);
      } else {
        s += this.shape(pk + '-tp', 'M97,94 L97,200 L123,200 L126,94 Q112,102 97,94 Z', top);
      }
      if (sleeve === 'short') {
        s += this.rectShape(pk + '-sl', 111, 106, 22, 44, 10, top, sleevePhotoKey);
      } else if (sleeve === 'long') {
        s += this.rectShape(pk + '-sl', 111, 106, 22, 102, 10, top, sleevePhotoKey);
      }
    }

    /* 外套（侧面单片） */
    if (out) {
      s += this.shape(pk + '-o1', 'M95,92 L68,124 L80,156 L95,134 L93,262 L119,258 L121,106 Z', out);
    }

    /* 鞋（侧面，鞋尖朝右） */
    if (sh) {
      s += this.shape(pk + '-s1', 'M99,420 L99,432 Q99,440 110,440 L127,440 Q130,432 124,420 Z', sh);
    }

    /* 前额刘海 + 侧脸表情 */
    s += this.hairLayer('s', 'front', g, pk);
    s += `<circle cx="119" cy="48" r="2.4" fill="#5b4a3f"/>` +
      `<path d="M114,41 Q120,39 124,42" stroke="#5b4a3f" stroke-width="1.4" fill="none" stroke-linecap="round"/>` +
      `<ellipse cx="118" cy="58" rx="4" ry="3" fill="#ffb3ba" opacity="0.45"/>` +
      `<path d="M128,64 Q131,66 128,69" stroke="#d97b6c" stroke-width="1.8" fill="none" stroke-linecap="round"/>`;
    return s;
  },

  /* 头发图层：view(f/b/s) × pos(back/front)，含三款发型 × 男女 */
  hairLayer(view, pos, g, pk) {
    const male = g === 'male';
    const H = male ? '#3d3229' : '#5b4a3f';
    const H2 = male ? '#262019' : '#43372f';
    const st = this.hair;
    /* 男版长发整体压短（沿发顶 y=8 纵向缩放） */
    const sy = male ? 0.62 : 1;
    const M = male ? ` transform="translate(0 ${(8 * (1 - sy)).toFixed(1)}) scale(1 ${sy})"` : '';
    const braidSegs = (cx0, list) => `<g>${list.map(([y, rx, ry], i) =>
      `<ellipse cx="${cx0 + (i % 2 ? -3.5 : 0)}" cy="${y}" rx="${rx}" ry="${ry}" fill="${H}" stroke="${H2}" stroke-width="1"/>`).join('')}` +
      `<circle cx="${cx0}" cy="${list[0][0] - 13}" r="4.5" fill="${H2}"/></g>`;
    const BRAID_L = [[94, 8.5, 12], [115, 8.5, 12], [136, 8.5, 12], [157, 8.5, 12], [173, 7, 10]];
    const BRAID_S = [[90, 7.5, 10], [108, 7.5, 10], [124, 6.5, 9]];

    if (view === 'f') {
      if (pos === 'back') {
        if (st === 'straight') {
          return `<g${M}><path d="M78,50 Q76,10 110,8 Q144,10 142,50 L146,130 Q147,160 138,176 L82,176 Q73,160 74,130 Z" fill="${H}"/></g>`;
        }
        return `<g${M}><path d="M78,52 Q76,12 110,10 Q144,12 142,52 Q142,68 134,76 L86,76 Q78,68 78,52 Z" fill="${H}"/></g>`;
      }
      if (st === 'ponytail') {
        return `<path d="M80,50 Q80,14 110,12 Q140,14 140,50 Q139,58 136,62 L121,62 Q130,44 125,33 Q117,26 110,26 Q102,26 94,33 Q89,44 98,62 L84,62 Q80,58 80,50 Z" fill="${H}"/>` +
          `<path d="M140,36 Q149,42 146,55 Q143,46 137,44 Z" fill="${H}"/>`;
      }
      const bang = male
        ? `<path d="M80,52 Q78,14 110,12 Q142,14 140,52 Q140,36 128,30 Q118,25 110,25 Q96,25 88,31 Q80,37 80,52 Z" fill="${H}"/>`
        : `<path d="M78,54 Q76,12 110,10 Q144,12 142,54 Q144,80 133,98 L122,98 Q132,64 126,38 Q119,28 110,28 Q101,28 94,38 Q88,64 98,98 L87,98 Q76,80 78,54 Z" fill="${H}"/>`;
      if (st === 'braid') return bang + braidSegs(80, male ? BRAID_S : BRAID_L);
      return bang;
    }

    if (view === 'b') {
      if (st === 'straight') {
        return `<g${M}><path d="M76,50 Q72,8 110,6 Q148,8 144,50 L147,140 Q148,185 136,210 L84,210 Q72,185 73,140 Z" fill="${H}"/></g>`;
      }
      if (st === 'ponytail') {
        return `<path d="M80,52 Q78,14 110,12 Q142,14 140,52 Q140,66 133,72 L87,72 Q80,66 80,52 Z" fill="${H}"/>` +
          `<g${M}><path d="M103,24 Q95,70 102,120 Q106,148 115,158 Q121,140 114,95 Q112,55 113,28 Q108,22 103,24 Z" fill="${H}"/>` +
          `<ellipse cx="108" cy="27" rx="8" ry="4" fill="${H2}"/></g>`;
      }
      return `<path d="M80,52 Q78,14 110,12 Q142,14 140,52 Q140,66 133,72 L87,72 Q80,66 80,52 Z" fill="${H}"/>` +
        braidSegs(78, male ? BRAID_S : BRAID_L);
    }

    /* 侧面 */
    if (pos === 'back') {
      if (st === 'straight') {
        return `<g${M}><path d="M86,52 Q80,10 112,8 Q144,12 140,50 L146,120 Q150,170 138,200 L88,200 Q80,160 82,120 Z" fill="${H}"/></g>`;
      }
      if (st === 'ponytail') {
        return `<path d="M84,52 Q80,14 110,12 Q140,14 138,52 Q138,64 132,70 L88,70 Q84,64 84,52 Z" fill="${H}"/>` +
          `<g${M}><path d="M90,26 Q76,60 82,110 Q86,142 95,152 Q101,136 95,95 Q92,55 95,30 Z" fill="${H}"/>` +
          `<ellipse cx="93" cy="28" rx="7" ry="4" fill="${H2}"/></g>`;
      }
      return `<path d="M84,52 Q80,14 110,12 Q140,14 138,52 Q138,64 132,70 L88,70 Q84,64 84,52 Z" fill="${H}"/>` +
        braidSegs(86, male ? BRAID_S : BRAID_L);
    }
    return `<path d="M84,40 Q84,16 110,14 Q136,16 136,42 Q136,50 132,54 Q128,38 112,34 Q96,32 88,50 Q84,48 84,40 Z" fill="${H}"/>`;
  },

  /* 选择某部位的衣物：仅列「待穿」，待洗排除 */
  async pickSlot(slot) {
    const [, label] = this.SLOTS.find(([s]) => s === slot);
    const cat = Object.entries(CAT2SLOT).find(([, s]) => s === slot)[0];
    const list = (await this.allClothes())
      .filter(x => x.category === cat && x.state === 'ready')
      .sort((a, b) => b.createdAt - a.createdAt);
    const washCount = (await this.allClothes()).filter(x => x.category === cat && x.state === 'wash').length;
    openSheet(`
      <div class="grab"></div>
      <h3>选择${label}</h3>
      ${washCount ? `<p style="font-size:12.5px;color:#9aa0ab;margin:-6px 0 10px">${washCount} 件该分类衣物正在待洗，暂不可搭配</p>` : ''}
      ${list.length ? `<div class="pick-grid">${list.map(x =>
        `<button class="pick-item" data-id="${x.id}"><img src="${x.photo}"><p>${escapeHtml(x.name)}</p></button>`).join('')}</div>`
        : `<div class="empty" style="padding:26px">该分类暂无「待穿」衣物</div>`}
      ${this.look[slot] ? `<button class="act-btn" id="takeOffBtn">脱下当前${label}</button>` : ''}
    `);
    $$('#sheetBody .pick-item').forEach(b => b.onclick = async () => {
      this.look[slot] = b.dataset.id;
      localStorage.setItem('look', JSON.stringify(this.look));
      closeSheet();
      this.refresh(); App.refreshOverview();
    });
    const off = $('#takeOffBtn');
    if (off) off.onclick = () => { closeSheet(); this.takeOff(slot); };
  },

  async takeOff(slot) {
    delete this.look[slot];
    localStorage.setItem('look', JSON.stringify(this.look));
    this.refresh(); App.refreshOverview();
  },

  /* 当前穿着保存为套装 */
  async saveOutfit() {
    const ids = Object.values(this.look).filter(Boolean);
    if (!ids.length) return toast('先在模型上穿好衣服哦');
    openSheet(`
      <div class="grab"></div>
      <h3>保存为套装</h3>
      <input class="field" id="ofName" maxlength="16" placeholder="套装名称，如：夏日清爽">
      <button class="save-btn" id="ofSave">保存套装</button>
    `);
    $('#ofSave').onclick = async () => {
      const name = $('#ofName').value.trim() || '套装 ' + ((await DB.getAll('outfits')).length + 1);
      await DB.put('outfits', { id: uuid(), name, items: { ...this.look }, createdAt: Date.now() });
      closeSheet();
      toast('套装「' + name + '」已保存');
      this.renderOutfits(); App.refreshOverview();
    };
  },

  /* 套装列表：含待洗衣物的套装置灰禁穿 */
  async renderOutfits() {
    const outfits = (await DB.getAll('outfits')).sort((a, b) => b.createdAt - a.createdAt);
    const clothes = await this.allClothes();
    $('#outfitEmpty').hidden = outfits.length > 0;
    $('#outfitList').innerHTML = outfits.map(o => {
      const parts = this.SLOTS.map(([slot, label]) => {
        const it = clothes.find(x => x.id === (o.items || {})[slot]);
        return { slot, label, it };
      });
      const blocked = parts.some(p => p.it && p.it.state === 'wash');
      return `
        <div class="o-card ${blocked ? 'blocked' : ''}">
          <div class="o-head">
            <span class="o-name">${escapeHtml(o.name)}</span>
            ${blocked ? '<span class="o-flag">含待洗衣物，无法搭配</span>' : ''}
          </div>
          <div class="o-thumbs">
            ${parts.map(p => p.it
              ? `<img src="${p.it.photo}" title="${escapeHtml(p.label)}">`
              : `<span class="ph">－</span>`).join('')}
          </div>
          <div class="o-actions">
            <button class="o-wear" data-id="${o.id}" ${blocked ? 'disabled style="opacity:.5"' : ''}>🧍 穿到模型上</button>
            <button class="o-del" data-id="${o.id}">删除</button>
          </div>
        </div>`;
    }).join('');
    $$('#outfitList .o-wear').forEach(b => b.onclick = () => this.applyOutfit(b.dataset.id));
    $$('#outfitList .o-del').forEach(b => b.onclick = async () => {
      if (!confirm('删除该套装？')) return;
      await DB.del('outfits', b.dataset.id);
      toast('已删除套装');
      this.renderOutfits(); App.refreshOverview();
    });
  },

  /* 穿上套装（二次校验：含待洗则拒绝） */
  async applyOutfit(id) {
    const o = (await DB.getAll('outfits')).find(x => x.id === id);
    if (!o) return;
    const clothes = await this.allClothes();
    const items = o.items || {};
    for (const [slot] of this.SLOTS) {
      const it = clothes.find(x => x.id === items[slot]);
      if (it && it.state === 'wash') {
        return toast('「' + o.name + '」中有待洗衣物，无法搭配');
      }
    }
    this.look = {};
    for (const [slot] of this.SLOTS) {
      const it = clothes.find(x => x.id === items[slot]);
      if (it && it.state === 'ready') this.look[slot] = it.id;  // 已删除的部位自动跳过
    }
    localStorage.setItem('look', JSON.stringify(this.look));
    this.refresh(); App.refreshOverview();
    toast('已穿上「' + o.name + '」');
  }
};
