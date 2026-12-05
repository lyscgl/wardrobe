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
    const isEdit = !!item;
    const draft = {
      photo: item ? item.photo : '',
      name: item ? item.name : '',
      category: item ? item.category : '上装',
      color: item ? item.color : '#9aa0a6',
      note: item ? (item.note || '') : ''
    };
    openSheet(`
      <div class="grab"></div>
      <h3>${isEdit ? '编辑衣物' : '添加衣物'}</h3>
      <div class="photo-pick" id="pfPhoto">${draft.photo ? `<img src="${draft.photo}">` : '📷<span>点此拍照或从相册选择</span>'}</div>
      <div class="photo-btns">
        <button id="pfShoot">📷 拍照</button>
        <button id="pfPick">🖼 相册</button>
      </div>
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

    const setPhoto = async (dataUrl) => {
      draft.photo = dataUrl;
      $('#pfPhoto').innerHTML = `<img src="${dataUrl}">`;
      draft.color = await extractDominantColor(dataUrl);
      $('#pfDot').style.background = draft.color;
      $('#pfColor').value = draft.color;
      $('#pfHex').textContent = draft.color;
      if (!$('#pfName').value.trim()) $('#pfName').value = draft.category + ' ' + ((await this.all()).length + 1);
      toast('已识别主色：' + draft.color);
    };
    $('#pfShoot').onclick = () => shootPhoto(setPhoto);
    $('#pfPhoto').onclick = () => pickPhoto(setPhoto);
    $('#pfPick').onclick = () => pickPhoto(setPhoto);

    $$('#pfCat button').forEach(b => b.onclick = () => {
      draft.category = b.dataset.c;
      $$('#pfCat button').forEach(x => x.classList.toggle('on', x === b));
    });
    $('#pfColor').oninput = e => {
      draft.color = e.target.value;
      $('#pfDot').style.background = draft.color;
      $('#pfHex').textContent = draft.color;
    };
    $('#pfSave').onclick = async () => {
      if (!draft.photo) return toast('请先拍照或选择照片');
      const name = $('#pfName').value.trim() || draft.category;
      const rec = isEdit ? { ...item, name, category: draft.category, color: draft.color, note: $('#pfNote').value.trim(), updatedAt: Date.now() }
        : { id: uuid(), name, category: draft.category, color: draft.color, note: $('#pfNote').value.trim(), state: 'ready', photo: draft.photo, createdAt: Date.now(), updatedAt: Date.now() };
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
      <img class="detail-img" src="${x.photo}">
      <div class="detail-meta">
        <span class="meta-tag">${x.category}</span>
        <span class="meta-tag ${x.state}">${isWash ? '待洗（不可搭配）' : '待穿'}</span>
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
