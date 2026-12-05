/* 天气模块：Open-Meteo 免费 API（无需密钥），支持定位反查区域 + 中文城市搜索 */
const WMO = {
  0:['晴','☀️'],1:['晴间多云','🌤️'],2:['多云','⛅'],3:['阴','☁️'],
  45:['雾','🌫️'],48:['雾凇','🌫️'],
  51:['小毛毛雨','🌦️'],53:['毛毛雨','🌦️'],55:['大毛毛雨','🌦️'],
  56:['冻毛毛雨','🌧️'],57:['冻毛毛雨','🌧️'],
  61:['小雨','🌧️'],63:['中雨','🌧️'],65:['大雨','🌧️'],
  66:['冻雨','🌧️'],67:['冻雨','🌧️'],
  71:['小雪','🌨️'],73:['中雪','🌨️'],75:['大雪','❄️'],77:['雪粒','🌨️'],
  80:['小阵雨','🌦️'],81:['阵雨','🌧️'],82:['强阵雨','🌧️'],
  85:['小阵雪','🌨️'],86:['阵雪','🌨️'],
  95:['雷阵雨','⛈️'],96:['雷雨伴冰雹','⛈️'],99:['雷雨伴冰雹','⛈️']
};
const WEEK = ['周日','周一','周二','周三','周四','周五','周六'];

const Weather = {
  city: null,

  init() {
    try { this.city = JSON.parse(localStorage.getItem('city') || 'null'); } catch (e) { this.city = null; }
    if (this.city && this.city.lat != null) {
      this.renderCityName();
      this.fetchWeather();
    } else {
      this.locate(true);
    }
  },

  renderCityName() {
    $('#locName').textContent = '📍 ' + (this.city ? t2s(this.city.name) : '未设置城市');
  },

  /* 定位：浏览器定位 → 反查区域名（具体到区/县级） */
  locate(silent) {
    if (!navigator.geolocation) {
      if (!silent) toast('此环境不支持定位，请手动选择城市');
      if (silent) this.showHint('未设置城市：点击右上角「🔍 城市」手动选择，或授权定位自动获取');
      return;
    }
    if (!silent) toast('正在定位…');
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const { latitude: lat, longitude: lon } = pos.coords;
        try {
          const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=zh`);
          const d = await r.json();
          const area = d.locality || d.city || d.principalSubdivision || '';
          const city = d.city && d.city !== d.locality ? `${d.city}·${area}` : (area || d.principalSubdivision || '当前位置');
          this.setCity({ name: t2s(city), lat, lon });
        } catch (e) {
          this.setCity({ name: '当前位置', lat, lon });
        }
      },
      err => {
        if (silent) this.showHint('未设置城市：点击右上角「🔍 城市」手动选择，或点「定位」授权后自动获取');
        else toast('定位失败：' + (err.message || '请检查权限'), 3000);
      },
      { timeout: 10000, maximumAge: 600000 }
    );
  },

  setCity(c) {
    this.city = c;
    localStorage.setItem('city', JSON.stringify(c));
    this.renderCityName();
    this.fetchWeather();
  },

  async fetchWeather() {
    if (!this.city) return;
    const { lat, lon } = this.city;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto`;
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      this.render(d);
    } catch (e) {
      const el = $('#wError');
      el.hidden = false;
      el.textContent = '⚠️ 天气获取失败（' + e.message + '），请检查网络后下拉重试或点「定位」';
    }
  },

  render(d) {
    $('#wError').hidden = true;
    const c = d.current, day = d.daily;
    const [txt, ico] = WMO[c.weather_code] || ['未知', '🌡️'];
    $('#wTemp').textContent = Math.round(c.temperature_2m);
    $('#wIcon').textContent = ico;
    $('#wText').textContent = txt;
    $('#wEmoji').textContent = ico;
    $('#wExtra').textContent =
      `体感 ${Math.round(c.apparent_temperature)}° · 湿度 ${c.relative_humidity_2m}% · 风 ${Math.round(c.wind_speed_10m)} km/h`;

    $('#wDays').innerHTML = day.time.map((t, i) => {
      const [tx, ic] = WMO[day.weather_code[i]] || ['', '🌡️'];
      const dt = new Date(t + 'T00:00:00');
      const label = i === 0 ? '今天' : WEEK[dt.getDay()];
      return `<div class="w-day"><div>${label}</div><div class="d-ico">${ic}</div>` +
        `<div class="d-mm">${Math.round(day.temperature_2m_max[i])}° / ${Math.round(day.temperature_2m_min[i])}°</div>` +
        `<div style="opacity:.85;font-size:10.5px">${tx}</div></div>`;
    }).join('');
  },

  showHint(msg) {
    $('#wError').hidden = false;
    $('#wError').textContent = '💡 ' + msg;
  },

  /* 城市搜索弹层 */
  openCitySearch() {
    openSheet(`
      <div class="grab"></div>
      <h3>选择城市</h3>
      <div style="display:flex;gap:10px">
        <input class="field" id="cityInput" placeholder="输入城市名，如：北京 / 上海 / 杭州" style="flex:1">
        <button class="primary-btn" id="cityGo" style="flex:0 0 72px;padding:12px 0">搜索</button>
      </div>
      <div id="cityList" style="margin-top:8px"></div>
      <button class="act-btn" id="cityGps">📡 使用当前定位（自动识别区域）</button>
    `);
    const doSearch = async () => {
      const q = $('#cityInput').value.trim();
      if (!q) return;
      $('#cityList').innerHTML = '<div style="color:#999;font-size:13px;padding:10px">搜索中…</div>';
      try {
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=zh&format=json`);
        const d = await r.json();
        if (!d.results || !d.results.length) {
          $('#cityList').innerHTML = '<div style="color:#999;font-size:13px;padding:10px">未找到该城市</div>';
          return;
        }
        $('#cityList').innerHTML = d.results.map((x, i) =>
          `<button class="city-item" data-i="${i}">${escapeHtml(t2s(x.name))}` +
          `<small>${escapeHtml(t2s([x.admin1, x.country].filter(Boolean).join(' · ')))}</small></button>`
        ).join('');
        $$('#cityList .city-item').forEach(btn => btn.addEventListener('click', () => {
          const x = d.results[btn.dataset.i];
          this.setCity({ name: t2s(x.name), lat: x.latitude, lon: x.longitude });
          closeSheet();
          toast('已切换到 ' + x.name);
        }));
      } catch (e) {
        $('#cityList').innerHTML = '<div style="color:#999;font-size:13px;padding:10px">搜索失败，请检查网络</div>';
      }
    };
    $('#cityGo').addEventListener('click', doSearch);
    $('#cityInput').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
    $('#cityGps').addEventListener('click', () => { closeSheet(); this.locate(false); });
  }
};
