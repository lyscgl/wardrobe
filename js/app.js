/* 入口：Tab 路由、概览统计、全局事件、PWA 注册 */
const App = {
  init() {
    /* Tab 切换 */
    $$('#tabbar button').forEach(b => b.onclick = () => this.goto(b.dataset.tab));
    $$('[data-goto]').forEach(b => b.onclick = () => this.goto(b.dataset.goto));

    /* 弹层遮罩关闭 */
    $('#sheetMask').onclick = closeSheet;

    /* 首页按钮 */
    $('#btnSearchCity').onclick = () => Weather.openCitySearch();
    $('#btnGps').onclick = () => Weather.locate(false);

    /* 衣橱 */
    $('#btnAdd').onclick = () => Closet.openForm();

    /* 拍照/相册 input 全局回调 */
    const onPhoto = async e => {
      const f = e.target.files && e.target.files[0];
      if (!f || !window._photoCb) return;
      try {
        const dataUrl = await compressImage(f);
        window._photoCb(dataUrl);
      } catch (err) { toast('图片读取失败'); }
      e.target.value = '';
      window._photoCb = null;
    };
    $('#fileCamera').addEventListener('change', onPhoto);
    $('#fileGallery').addEventListener('change', onPhoto);

    /* 初始化各模块 */
    Weather.init();
    Closet.render();
    Match.init();
    this.refreshOverview();

    /* PWA */
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('#installTip').hidden = standalone;
  },

  goto(tab) {
    $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + tab));
    window.scrollTo(0, 0);
    if (tab === 'closet') Closet.render();
    if (tab === 'match') Match.refresh();
    if (tab === 'home') this.refreshOverview();
  },

  async refreshOverview() {
    try {
      const clothes = await DB.getAll('clothes');
      const outfits = await DB.getAll('outfits');
      $('#ovReady').textContent = clothes.filter(x => x.state === 'ready').length;
      $('#ovWash').textContent = clothes.filter(x => x.state === 'wash').length;
      $('#ovOutfit').textContent = outfits.length;
      $('#ovLook').textContent = Object.values(Match.look).filter(Boolean).length;
    } catch (e) { /* DB 未就绪时忽略 */ }
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
