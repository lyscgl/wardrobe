/* 搭配模块：人物模型试衣间（男/女）、部位穿戴、套装管理
   规则：待洗衣物不参与搭配；含待洗衣物的套装无法穿上 */
const Match = {
  SLOTS: [['outer', '外套'], ['top', '上装'], ['bottom', '下装'], ['shoes', '鞋'], ['acc', '配饰']],
  gender: localStorage.getItem('wardrobe-gender') || 'female',
  look: (() => { try { return JSON.parse(localStorage.getItem('look') || '{}'); } catch (e) { return {}; } })(),

  init() {
    this.renderGender();
    this.renderSlots();
    this.renderModel();
    this.renderOutfits();
    $$('#genderSw button').forEach(b => b.onclick = () => {
      this.gender = b.dataset.g;
      localStorage.setItem('wardrobe-gender', this.gender);
      this.renderGender();
      this.renderModel();
    });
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

  renderGender() {
    $$('#genderSw button').forEach(b => b.classList.toggle('on', b.dataset.g === this.gender));
    $('#hair-f').style.display = this.gender === 'female' ? '' : 'none';
    $('#hair-m').style.display = this.gender === 'male' ? '' : 'none';
    $('#torso-f').style.display = this.gender === 'female' ? '' : 'none';
    $('#torso-m').style.display = this.gender === 'male' ? '' : 'none';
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

  /* 人物模型着装 */
  async renderModel() {
    const clothes = await this.allClothes();
    for (const [slot] of this.SLOTS) {
      const g = $('#c-' + slot);
      const it = clothes.find(x => x.id === this.look[slot]);
      if (!it) { g.style.display = 'none'; continue; }
      g.style.display = '';
      g.querySelectorAll('.fillc').forEach(p => p.setAttribute('fill', it.color || '#9aa0a6'));
    }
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
