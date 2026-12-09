/* 衣橱模块：拍照上传、衣物管理（待穿/待洗）、筛选 */
const CATS = ['上装', '下装', '外套', '鞋', '配饰'];
const CAT2SLOT = { '上装': 'top', '下装': 'bottom', '外套': 'outer', '鞋': 'shoes', '配饰': 'acc' };

const Closet = {
  stateFilter: 'all',   // all | ready | wash
  catFilter: 'all',

  async all() { return await DB.getAll('clothes'); },

  async render() {
    const list = (await this.all()).sort((a, b) => b.createdAt - a.createdAt);
    let shown = list;
    if (this.stateFilter !== 'all') shown = shown.filter(x => x.state === this.stateFilter);
    if (this.catFilter !== 'all') shown = shown.filter(x => x.category === this.catFilter);

    $('#closetCount').textContent = `共 ${list.length} 件 · 待穿 ${list.filter(x => x.state === 'ready').length} / 待洗 ${list.filter(x => x.state === 'wash').length}`;

    $('#stateChips').innerHTML = [
      ['all', '全部'], ['ready', '待穿'], ['wash', '待洗']
    ].map(([v, t]) => `<button class="chip ${this.stateFilter === v ? 'on' : ''}" data-v="${v}">${t}</button>`).join('');
    $('#catChips').innerHTML = ['all', ...CATS].map(v =>
      `<button class="chip ${this.catFilter === v ? 'on' : ''}" data-v="${v}">${v === 'all' ? '全部分类' : v}</button>`).join('');
    $$('#stateChips .chip').forEach(b => b.onclick = () => { this.stateFilter = b.dataset.v; this.render(); });
    $$('#catChips .chip').forEach(b => b.onclick = () => { this.catFilter = b.dataset.v; this.render(); });

    $('#closetEmpty').hidden = shown.length > 0;
    $('#clothesGrid').innerHTML = shown.map(x => `
      <button class="c-card ${x.state === 'wash' ? 'wash' : ''}" data-id="${x.id}">
        <img class="c-img" src="${x.photo}" alt="">
        <span class="c-badge ${x.state === 'ready' ? 'ready' : ''}">${x.state === 'ready' ? '待穿' : '待洗'}</span>
        <div class="c-info">
          <div class="c-name">${escapeHtml(x.name)}</div>
          <div class="c-cat">${x.category}${x.color ? ' · ' + x.color : ''}</div>
        </div>
      </button>`).join('');
    $$('#clothesGrid .c-card').forEach(b => b.onclick = () => this.openDetail(b.dataset.id));
    App.refreshOverview();
  },

  /* ---- 添加 / 编辑 ---- */
  openForm(item) {
    const payload = item || {};
    const src = payload._src || (payload.id ? payload : null);  // 编辑时的原始完整记录
    const isEdit = !!(payload.id);
    const cat0 = payload.category || '上装';
    const draft = {
      photo: payload.photo || '',
      photoBack: payload.photoBack || '',
      sleeve: payload.sleeve || (cat0 === '外套' ? 'long' : 'short'),
      sleevePattern: payload.sleevePattern || false,
      sleevePhoto: payload.sleevePhoto || '',
      name: payload.name || '',
      category: cat0,
      color: payload.color || '#9aa0a6',
      note: payload.note || ''
    };
    const isTopLike = c => c === '上装' || c === '外套';
    const SLEEVE_TAGS = [['none', '无袖'], ['short', '短袖'], ['long', '长袖']];

    const photoCell = (key, tag, hint, allowRemove) => {
      const img = draft[key];
      return `
        <div class="photo-cell" data-key="${key}">
          ${img ? `<img src="${img}">` : `<div class="pc-empty">📷<span>${hint}</span></div>`}
          <span class="pc-tag">${tag}</span>
          <button class="pc-cam" data-shoot="${key}" aria-label="拍照">📷</button>
          ${allowRemove && img ? `<button class="pc-x" data-del="${key}">✕</button>` : ''}
        </div>`;
    };

    openSheet(`
      <div class="grab"></div>
      <h3>${isEdit ? '编辑衣物' : '添加衣物'}</h3>
      <div class="form-label" style="margin-top:0">衣物照片（正面必填）</div>
      <div class="photo-grid" id="pfPhotoGrid">
        ${photoCell('photo', '正面 · 必填', '点此选择照片', false)}
        ${['上装', '外套', '下装'].includes(draft.category) ? photoCell('photoBack', '背面 · 选填', '点此选择照片', true) : ''}
      </div>
      ${isTopLike(draft.category) ? `
        <div class="form-label">袖长</div>
        <div class="seg" id="pfSleeve">${SLEEVE_TAGS.map(([v, t]) =>
          `<button data-v="${v}" class="${draft.sleeve === v ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="form-label">衣袖侧面是否有花纹（袖侧图 = 袖子正面朝上拍平的照片）</div>
        <div class="seg" id="pfPattern">
          <button data-v="0" class="${!draft.sleevePattern ? 'on' : ''}">无花纹</button>
          <button data-v="1" class="${draft.sleevePattern ? 'on' : ''}">有花纹</button>
        </div>` : ''}
      ${isTopLike(draft.category) && draft.sleeve !== 'none' && draft.sleevePattern ? `
        <div class="photo-grid single">
          ${photoCell('sleevePhoto', '衣袖侧面 · 建议上传', '点此选择袖侧照片', true)}
        </div>` : ''}
      <div class="form-label">名称</div>
      <input class="field" id="pfName" maxlength="20" placeholder="如：白色短袖T恤" value="${escapeHtml(draft.name)}">
      <div class="form-label">分类</div>
      <div class="seg" id="pfCat">${CATS.map(c =>
        `<button data-c="${c}" class="${draft.category === c ? 'on' : ''}">${c}</button>`).join('')}</div>
      <div class="form-label">颜色（拍照后自动识别，可修改）</div>
      <div class="color-row">
        <span class="color-dot" id="pfDot" style="background:${draft.color}"></span>
        <input type="color" id="pfColor" value="${draft.color}">
        <span class="color-hex" id="pfHex">${draft.color}</span>
      </div>
      <div class="form-label">备注</div>
      <input class="field" id="pfNote" maxlength="30" placeholder="可选" value="${escapeHtml(draft.note)}">
      <button class="save-btn" id="pfSave">保存${isEdit ? '修改' : '衣物'}</button>
    `);

    const cellHTML = () => `
      ${photoCell('photo', '正面 · 必填', '点此选择照片', false)}
      ${['上装', '外套', '下装'].includes(draft.category) ? photoCell('photoBack', '背面 · 选填', '点此选择照片', true) : ''}
      ${isTopLike(draft.category) && draft.sleeve !== 'none' && draft.sleevePattern ? photoCell('sleevePhoto', '衣袖侧面 · 建议上传', '点此选择袖侧照片', true) : ''}`;

    const refreshGrid = () => { $('#pfPhotoGrid').innerHTML = cellHTML(); bindGrid(); };
    const bindGrid = () => {
      $$('#pfPhotoGrid .photo-cell').forEach(cell => {
        const key = cell.dataset.key;
        cell.onclick = e => {
          const shoot = e.target.dataset.shoot, del = e.target.dataset.del;
          if (shoot) return shootPhoto(async url => { setPic(shoot, url); });
          if (del) { draft[del] = ''; refreshGrid(); return; }
          pickPhoto(async url => { setPic(key, url); });
        };
      });
    };
    const setPic = async (key, dataUrl) => {
      draft[key] = dataUrl;
      refreshGrid();
      if (key === 'photo') {
        draft.color = await extractDominantColor(dataUrl);
        $('#pfDot').style.background = draft.color;
        $('#pfColor').value = draft.color;
        $('#pfHex').textContent = draft.color;
        if (!$('#pfName').value.trim()) $('#pfName').value = draft.category + ' ' + ((await this.all()).length + 1);
        toast('已识别主色：' + draft.color);
      } else toast('已添加照片');
    };
    bindGrid();

    /* 分类/袖长/花纹切换：重建表单以显隐区块（保留已填内容与原始记录） */
    const rebuild = () => {
      const carry = { ...draft, name: $('#pfName').value.trim(), note: $('#pfNote').value.trim() };
      if (isEdit) { carry.id = src.id; carry._src = src; }
      closeSheet();
      this.openForm(carry);
    };

    $$('#pfCat button').forEach(b => b.onclick = () => {
      if (b.dataset.c === draft.category) return;
      draft.category = b.dataset.c;
      if (!isTopLike(draft.category)) { draft.sleevePattern = false; draft.sleevePhoto = ''; }
      rebuild();
    });

    const bindSleeve = () => {
      $$('#pfSleeve button').forEach(b => b.onclick = () => {
        if (b.dataset.v === draft.sleeve) return;
        draft.sleeve = b.dataset.v;
        rebuild();
      });
      $$('#pfPattern button').forEach(b => b.onclick = () => {
        const v = b.dataset.v === '1';
        if (v === draft.sleevePattern) return;
        draft.sleevePattern = v;
        if (!v) draft.sleevePhoto = '';
        rebuild();
      });
    };
    bindSleeve();

    $('#pfColor').oninput = e => {
      draft.color = e.target.value;
      $('#pfDot').style.background = draft.color;
      $('#pfHex').textContent = draft.color;
    };
    $('#pfSave').onclick = async () => {
      if (!draft.photo) return toast('请先提供正面照片');
      const note = $('#pfNote').value.trim();
      const name = $('#pfName').value.trim() || draft.category;
      const rec = isEdit ? { ...src, name, category: draft.category, color: draft.color, note, updatedAt: Date.now() }
        : { id: uuid(), name, category: draft.category, color: draft.color, note, state: 'ready', createdAt: Date.now(), updatedAt: Date.now() };
      rec.photo = draft.photo;
      rec.photoBack = draft.photoBack || '';
      if (isTopLike(draft.category)) {
        rec.sleeve = draft.sleeve;
        rec.sleevePattern = !!draft.sleevePattern;
        rec.sleevePhoto = draft.sleevePattern ? (draft.sleevePhoto || '') : '';
      } else { delete rec.sleeve; delete rec.sleevePattern; delete rec.sleevePhoto; }
      if (!['上装', '外套', '下装'].includes(draft.category)) rec.photoBack = '';
      await DB.put('clothes', rec);
      closeSheet();
      toast(isEdit ? '已保存' : '已添加到衣橱');
      this.render();
      Match.refresh();
    };
  },

  /* ---- 详情 ---- */
  async openDetail(id) {
    const x = (await this.all()).find(v => v.id === id);
    if (!x) return;
    const isWash = x.state === 'wash';
    const usedIn = (await DB.getAll('outfits')).filter(o => Object.values(o.items || {}).includes(id)).length;
    openSheet(`
      <div class="grab"></div>
      <h3>${escapeHtml(x.name)}</h3>
      <div class="detail-imgs">
        <figure><img src="${x.photo}"><figcaption>正面</figcaption></figure>
        ${x.photoBack ? `<figure><img src="${x.photoBack}"><figcaption>背面</figcaption></figure>` : ''}
        ${x.sleevePattern && x.sleevePhoto ? `<figure><img src="${x.sleevePhoto}"><figcaption>衣袖侧面</figcaption></figure>` : ''}
      </div>
      <div class="detail-meta">
        <span class="meta-tag">${x.category}</span>
        <span class="meta-tag ${x.state}">${isWash ? '待洗（不可搭配）' : '待穿'}</span>
        ${(x.category === '上装' || x.category === '外套') && x.sleeve ? `<span class="meta-tag">${({none: '无袖', short: '短袖', long: '长袖'})[x.sleeve] || '短袖'}</span>` : ''}
        ${(x.category === '上装' || x.category === '外套') && x.sleevePattern ? `<span class="meta-tag">袖侧有花纹${x.sleevePhoto ? '（已传图）' : '（未传图）'}</span>` : ''}
        <span class="meta-tag" style="display:flex;align-items:center;gap:6px">
          <span style="width:12px;height:12px;border-radius:50%;background:${x.color};display:inline-block"></span>${x.color}</span>
        ${x.note ? `<span class="meta-tag">${escapeHtml(x.note)}</span>` : ''}
        ${usedIn ? `<span class="meta-tag">被 ${usedIn} 套套装引用</span>` : ''}
      </div>
      <button class="act-btn" id="dTog">${isWash ? '🫧 洗好了，标记为待穿' : '🧺 换下来了，标记为待洗'}</button>
      <button class="act-btn" id="dEdit">✏️ 编辑</button>
      <button class="act-btn danger-btn" id="dDel">🗑 删除</button>
    `);
    $('#dTog').onclick = async () => {
      x.state = isWash ? 'ready' : 'wash';
      x.updatedAt = Date.now();
      await DB.put('clothes', x);
      closeSheet();
      toast(isWash ? '已标记为待穿' : '已标记为待洗（无法参与搭配）');
      this.render(); Match.refresh();
    };
    $('#dEdit').onclick = () => { closeSheet(); this.openForm(x); };
    $('#dDel').onclick = async () => {
      closeSheet();
      if (!confirm(`确定删除「${x.name}」吗？`)) return;
      await DB.del('clothes', id);
      toast('已删除');
      this.render(); Match.refresh();
    };
  }
};
