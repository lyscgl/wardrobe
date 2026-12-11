/* 3D 换装人偶模块（GLB 写实人偶优先 + 程序化人偶兜底 + 骨骼蒙皮 + WebGL 自由旋转/缩放）
 *
 * 优先加载 assets/models 下的 CC0 GLB 模型（GLTFLoader 懒加载，来自 three r160），
 * 任何失败（文件缺失/网络中断/解析错误）自动回退到内置程序化人偶，功能不中断：
 * - 两个独立人偶：亚洲女性（约1.62m）/ 亚洲男性（约1.75m），黄皮肤、纯黑头发
 * - 默认着装：纯白短袖上衣 + 纯黑短裤，无任何配饰；女=单马尾，男=寸头
 * - 骨骼蒙皮：脊椎/胸/颈/头 + 肩肘髋膝骨架，四肢 SkinnedMesh 双骨骼权重混合，
 *   躯干/头/衣物挂接骨骼并带轻微呼吸待机动画（不影响拖拽旋转）
 * - 脸部细节：眼白+虹膜+瞳孔+高光、鼻梁+鼻头+鼻翼、上下唇、下颌收型
 * - 布料褶皱：程序化织物 normalMap + 下摆/裤口/袖口正弦波浪褶
 * - 交互：左右拖拽 360° 旋转、上下拖拽俯仰环视、滚轮/双指捏合缩放、视角按钮平滑转场
 * - 换装：outfit_top / outfit_bottom / outfit_shoes 命名网格按衣物主色染色，
 *   未穿着时恢复默认白/黑；鞋子默认隐藏（赤足）
 * - 任何失败都以 false/null 收场，由调用方回退到 SVG 方案
 */
(() => {
  const M3D_VER = 26;
  const THREE_VERSION = '0.160.0';
  const THREE_CDNS = [
    `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.min.js`,
    `https://unpkg.com/three@${THREE_VERSION}/build/three.module.min.js`,
    `https://cdnjs.cloudflare.com/ajax/libs/three.js/${THREE_VERSION}/three.module.min.js`
  ];

  let T = null;          // three 模块命名空间

  let renderer = null, scene = null, camera = null, root = null;
  let container = null, ro = null;
  let avatarRefs = {};   // { top:[mesh], bottom:[], shoes:[], body:[], hair:[] }
  let avatarCache = {};  // kind -> THREE.Group
  let currentKind = null;
  let worn = { top: null, bottom: null, shoes: null };
  let fitCam = null;     // { cy, y0, d0 } 基准取景
  let zoom = 1;          // 缩放系数
  let bones = null;      // 当前人偶骨架关键骨 { spine, chest, headB }

  let yaw = 0, pitch = 0, targetYaw = null, dragging = false, dirty = true;

  const HEIGHT = { female: 1.62, male: 1.75 };
  const OUTFIT_DEFAULT = { top: '#ffffff', bottom: '#0b0b0b' };

  function hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch (e) { return false; }
  }

  /* 优先加载项目内嵌的 three.js（离线可用），CDN 仅作兜底 */
  const THREE_LOCAL = new URL('./vendor/three.module.min.js', import.meta.url).href;

  async function loadLib() {
    if (T) return;
    let lastErr = null;
    try { T = await import(THREE_LOCAL); return; }
    catch (e) { lastErr = e; console.warn('[m3d] local three fail', e && e.message); }
    for (const url of THREE_CDNS) {
      try { T = await import(url); break; } catch (e) { lastErr = e; console.warn('[m3d] three cdn fail', url, e && e.message); }
    }
    if (!T) throw lastErr || new Error('three load failed');
  }

  /* ---- GLTF 写实人偶（Sketchfab CC BY 4.0：女 Alina Ip by jungle_jim / 男 Talking man by joan.jn）
     懒加载 GLTFLoader + specGloss 材质运行时转换 + 失败回退程序化建模 ---- */
  const GLB_SOURCES = {
    female: new URL('../assets/models/woman-light/scene.gltf', import.meta.url).href,
    male: new URL('../assets/models/man-light/scene.gltf', import.meta.url).href
  };

  let GLTFLoaderCtor = null;
  async function loadGLTFLoader() {
    if (GLTFLoaderCtor) return GLTFLoaderCtor;
    // 内部 import 'three' 由页面 importmap 解析到本地 vendor 副本（离线可用）
    const mod = await import('./vendor/gltf/GLTFLoader.js');
    GLTFLoaderCtor = mod.GLTFLoader || mod.default;
    if (!GLTFLoaderCtor) throw new Error('GLTFLoader export missing');
    return GLTFLoaderCtor;
  }

  /* Sketchfab glTF 声明了已弃用的 KHR_materials_pbrSpecularGlossiness（three r151+ 移除支持），
     加载前在 JSON 层转标准 metallicRoughness：diffuse→baseColor、roughness≈1-glossiness、金属度 0 */
  function patchSpecGloss(json) {
    const req = (json.extensionsRequired || []).filter(e => e !== 'KHR_materials_pbrSpecularGlossiness');
    if (req.length) json.extensionsRequired = req; else delete json.extensionsRequired;
    const used = (json.extensionsUsed || []).filter(e => e !== 'KHR_materials_pbrSpecularGlossiness');
    if (used.length) json.extensionsUsed = used; else delete json.extensionsUsed;
    for (const m of json.materials || []) {
      const sg = m.extensions && m.extensions.KHR_materials_pbrSpecularGlossiness;
      if (!sg) continue;
      const pbr = Object.assign({}, m.pbrMetallicRoughness, { metallicFactor: 0 });
      if (sg.diffuseTexture) pbr.baseColorTexture = sg.diffuseTexture;
      if (sg.diffuseFactor) pbr.baseColorFactor = sg.diffuseFactor;
      const g = typeof sg.glossinessFactor === 'number' ? sg.glossinessFactor : 1;
      pbr.roughnessFactor = Math.min(1, Math.max(0.08, 1 - g));
      delete m.extensions.KHR_materials_pbrSpecularGlossiness;
      if (m.extensions && !Object.keys(m.extensions).length) delete m.extensions;
      m.pbrMetallicRoughness = pbr;
    }
    return json;
  }

  /* 换装槽位重命名：Sketchfab 转换后节点名全是 Object_N，改按材质名关键词归类，
     对接 collectRefs 的 outfit_top / outfit_bottom / outfit_shoes / hair_ / skin_ 前缀约定 */
  const SLOT_RULES = [
    ['outfit_top', /camisole|shirt|t-?shirt|blouse|jacket|sweater|hoodie|coat|vest/],
    ['outfit_bottom', /denim|jeans|pants|trousers|shorts|skirt/],
    ['outfit_shoes', /shoes?|sneaker|boot|sandal|heel/],
    ['hair_', /hair|skullcap/],
    ['skin_', /./]
  ];
  function classifySlots(gscene) {
    gscene.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const tag = (mats.map(m => (m && m.name) || '').join('|') + ' ' + o.name).toLowerCase();
      for (const [prefix, re] of SLOT_RULES) {
        if (re.test(tag)) { o.name = prefix + '_' + o.name; break; }
      }
    });
  }

  async function loadGLBAvatar(kind) {
    const Ctor = await loadGLTFLoader();
    const loader = new Ctor();
    /* fetch 拿到 glTF JSON 做材质转换后交给 loader.parse（bin/贴图按 path 相对解析） */
    const url = GLB_SOURCES[kind];
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    const res = await fetch(url);
    if (!res.ok) throw new Error('gltf http ' + res.status);
    const json = patchSpecGloss(await res.json());
    const gltf = await new Promise((resolve, reject) =>
      loader.parse(JSON.stringify(json), base, resolve, reject)
    );
    const g = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!g) throw new Error('glb has no scene');
    /* 剔除模型自带灯光/相机，避免干扰场景布光 */
    const junk = [];
    g.traverse(o => { if (o.isLight || o.isCamera) junk.push(o); });
    for (const o of junk) { if (o.parent) o.parent.remove(o); }
    g.name = 'avatar_glb_' + kind;
    g.userData.isGLB = true;
    g.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false; // 蒙皮网格包围盒不可靠，防止转身时被误剔除
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && 'envMapIntensity' in m) m.envMapIntensity = 0.9;
    });
    classifySlots(g);
    return g;
  }

  /* ---- 几何小工具 ---- */
  function mesh(geo, mat, name) {
    const m = new T.Mesh(geo, mat);
    if (name) m.name = name;
    m.castShadow = true;
    m.receiveShadow = false;
    return m;
  }
  function latheGeo(pts, segs = 48) {
    return new T.LatheGeometry(pts.map(p => new T.Vector2(p[0], p[1])), segs);
  }
  function sph(r, mat, name, w = 32, h = 20) { return mesh(new T.SphereGeometry(r, w, h), mat, name); }
  function capsule(r, len, mat, name) { return mesh(new T.CapsuleGeometry(r, len, 8, 24), mat, name); }
  function cyl(rt, rb, h, mat, name) { return mesh(new T.CylinderGeometry(rt, rb, h, 28), mat, name); }
  function box(w, h, d, mat, name) { return mesh(new T.BoxGeometry(w, h, d), mat, name); }
  const V = (x, y, z) => new T.Vector3(x, y, z);

  /* ---- 布料褶皱：对几何体顶点做正弦径向位移（布料下摆/裤口/袖口波浪褶） ----
     yTop > yBot；mode: 'hem' 波幅向底缘递增（下摆），'top' 向顶缘递增（裤腰），'mid' 带中最大 */
  function pleat(geo, yTop, yBot, amp, freq, mode = 'hem') {
    const pos = geo.attributes.position;
    const span = yTop - yBot;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > yTop || y < yBot) continue;
      const t = span > 1e-6 ? (yTop - y) / span : 0;
      const fade = mode === 'hem' ? t * t : mode === 'top' ? (1 - t) * (1 - t) : Math.sin(t * Math.PI);
      const theta = Math.atan2(pos.getZ(i), pos.getX(i));
      const s = 1 + amp * Math.sin(freq * theta) * fade;
      pos.setXYZ(i, pos.getX(i) * s, y, pos.getZ(i) * s);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  /* ---- 顶点级前侧曲面：在纬度带内按高斯衰减把前侧(z>0)顶点向外推，
     用于胸部/胸肌的自然隆起（替代独立球体，避免生硬鼓包） ----
     bands: [{ yc 中心高度, sig 高斯宽度, amp 推出量 }]，amp 为 mesh z-scale 前的几何值 */
  function frontBulge(geo, bands) {
    if (!bands || !bands.length) return geo;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1e-5 || z <= 0) continue;
      const front = z / r;
      let dz = 0;
      for (const b of bands) dz += b.amp * Math.exp(-((y - b.yc) * (y - b.yc)) / (2 * b.sig * b.sig)) * front * front;
      if (dz > 0) pos.setZ(i, z + dz);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  /* ---- 程序化织物 normalMap：细织纹条纹 + 噪声，让白 T / 黑短裤有布料质感 ---- */
  function fabricNormalMap(rx, ry) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 4) {           // 经线（竖向凸起）
      ctx.fillStyle = 'rgba(150,128,255,0.55)';
      ctx.fillRect(x, 0, 1, 128);
      ctx.fillStyle = 'rgba(106,128,255,0.55)';
      ctx.fillRect(x + 2, 0, 1, 128);
    }
    for (let y = 0; y < 128; y += 6) {           // 纬线（横向微起伏）
      ctx.fillStyle = 'rgba(128,140,255,0.35)';
      ctx.fillRect(0, y, 128, 1);
    }
    for (let i = 0; i < 700; i++) {              // 纤维噪声
      const v = 112 + Math.floor(Math.random() * 32);
      ctx.fillStyle = `rgba(${v},${v},255,0.5)`;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 1, 1);
    }
    const tex = new T.CanvasTexture(c);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(rx, ry);
    return tex;
  }

  /* ---- 骨骼蒙皮肢体：Lathe 截面 + 双骨骼平滑权重（关节过渡带），zscale 烘焙进几何 ---- */
  function skinLimb(pts, mat, iA, iB, blendC, blendW, zscale, name) {
    const geo = latheGeo(pts, 24);
    const pos = geo.attributes.position, n = pos.count;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const y = pos.getY(i);
      let wA = T.MathUtils.clamp((y - (blendC - blendW)) / (2 * blendW), 0, 1);
      wA = wA * wA * (3 - 2 * wA); // smoothstep
      si[i * 4] = iA; si[i * 4 + 1] = iB;
      sw[i * 4] = wA; sw[i * 4 + 1] = 1 - wA;
    }
    geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new T.Float32BufferAttribute(sw, 4));
    geo.scale(1, 1, zscale); // 蒙皮网格不能靠 mesh.scale 压扁（会被 bind 抵消），直接烘进顶点
    const m = new T.SkinnedMesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = false;
    return m;
  }

  /* ---- 程序化人偶建模 ----
     骨架：hips → spine → chest → neck → head；chest → 肩 → 肘；hips → 髋 → 膝。
     四肢 = SkinnedMesh 双骨骼混合；躯干/衣裤/头/手足刚体挂接对应骨骼。
     人物面向 +z（相机方向）。 */
  function buildAvatar(kind) {
    const F = kind === 'female';
    const D = F ? {
      hipY: 0.90, spineY: 1.06, chestY: 1.23, neckY: 1.34, kneeY: 0.48, elbowY: 0.30,
      legX: 0.060,
      legPts: [[0.029, 0.075], [0.035, 0.14], [0.041, 0.22], [0.046, 0.32], [0.052, 0.44], [0.056, 0.55], [0.058, 0.62], [0.062, 0.72], [0.067, 0.82], [0.070, 0.88]],
      foot: [0.047, 0.9, 0.62, 1.85, 0.031, 0.05],
      torso: [[0.072, 0.86], [0.098, 0.90], [0.107, 0.95], [0.097, 1.02], [0.090, 1.08], [0.096, 1.16], [0.110, 1.24], [0.121, 1.30], [0.118, 1.335], [0.090, 1.365], [0.046, 1.39]], tz: 0.66,
      chestShape: [{ yc: 1.235, sig: 0.052, amp: 0.030 }],
      armO: [0.112, 1.268], tilt: 0.04, hs: 1.12,
      arm: [[0.026, -0.44], [0.028, -0.38], [0.031, -0.31], [0.030, -0.26], [0.034, -0.16], [0.037, -0.05], [0.039, 0.02], [0.005, 0.045]],
      hand: [0.028, -0.48], sleeve: [0.043, 0.05, -0.055],
      tee: [[0.130, 0.885], [0.122, 0.95], [0.112, 1.02], [0.116, 1.10], [0.126, 1.19], [0.137, 1.25], [0.141, 1.29], [0.136, 1.32], [0.117, 1.35], [0.089, 1.378], [0.050, 1.40]], tzz: 0.68,
      shorts: [[0.112, 0.75], [0.119, 0.80], [0.125, 0.85], [0.130, 0.89], [0.133, 0.915]], sz: 0.74,
      glute: [0.045, 0.044, 0.885, -0.050], sLeg: [0.080, 0.071, 0.20, 0.72, 0.88],
      neck: [0.046, 1.32, 1.46],
      head: [0.088, 0.88, 1.06, 0.95, 1.492],
      eye: [0.030, 0.004, 0.076],
      brow: [0.030, 0.0055, 0.030, 0.030, 0.0785],
      mouth: [-0.034, 0.076],
      ear: [0.014, 0.076],
      hairR: 0.104, hairTop: 1.19, hairBack: 1.9, hairS: [0.95, 1.05, 1.0], pony: true
    } : {
      hipY: 0.96, spineY: 1.14, chestY: 1.33, neckY: 1.455, kneeY: 0.50, elbowY: 0.32,
      legX: 0.066,
      legPts: [[0.031, 0.075], [0.038, 0.16], [0.045, 0.26], [0.050, 0.37], [0.054, 0.47], [0.057, 0.55], [0.060, 0.62], [0.064, 0.72], [0.070, 0.82], [0.074, 0.92]],
      foot: [0.050, 0.95, 0.62, 1.9, 0.033, 0.055],
      torso: [[0.078, 0.90], [0.104, 0.97], [0.114, 1.04], [0.112, 1.12], [0.116, 1.20], [0.130, 1.28], [0.146, 1.36], [0.152, 1.42], [0.144, 1.455], [0.104, 1.485], [0.052, 1.51]], tz: 0.68,
      chestShape: [{ yc: 1.335, sig: 0.062, amp: 0.018 }],
      armO: [0.136, 1.37], tilt: 0.05, hs: 1.12,
      arm: [[0.029, -0.47], [0.031, -0.40], [0.034, -0.32], [0.033, -0.27], [0.037, -0.17], [0.041, -0.06], [0.044, 0.02], [0.005, 0.045]],
      hand: [0.031, -0.50], sleeve: [0.047, 0.055, -0.06],
      tee: [[0.138, 0.925], [0.130, 1.00], [0.122, 1.08], [0.124, 1.17], [0.138, 1.26], [0.152, 1.33], [0.158, 1.38], [0.153, 1.43], [0.130, 1.475], [0.096, 1.495], [0.055, 1.515]], tzz: 0.72,
      shorts: [[0.122, 0.80], [0.128, 0.84], [0.134, 0.88], [0.140, 0.92], [0.143, 0.955]], sz: 0.74,
      glute: [0.048, 0.047, 0.945, -0.052], sLeg: [0.086, 0.076, 0.22, 0.77, 0.88],
      neck: [0.052, 1.45, 1.57],
      head: [0.091, 0.92, 1.04, 0.96, 1.645],
      eye: [0.031, 0.004, 0.078],
      brow: [0.034, 0.007, 0.032, 0.028, 0.081],
      mouth: [-0.036, 0.078],
      ear: [0.015, 0.081],
      hairR: 0.098, hairTop: 1.15, hairBack: 1.8, hairS: [0.985, 0.99, 1.0], pony: false
    };

    const skinMat = new T.MeshStandardMaterial({ color: 0xe7b48e, roughness: 0.55, envMapIntensity: 0.9 });
    const hairMat = new T.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.38 });
    const topMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
    topMat.normalMap = fabricNormalMap(5, 5);
    topMat.normalScale = new T.Vector2(0.38, 0.38);
    const botMat = new T.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.80 });
    botMat.normalMap = fabricNormalMap(6, 6);
    botMat.normalScale = new T.Vector2(0.45, 0.45);
    const scleraMat = new T.MeshStandardMaterial({ color: 0xf6f2ec, roughness: 0.32 });
    const eyeMat = new T.MeshStandardMaterial({ color: 0x231610, roughness: 0.4 });
    const pupilMat = new T.MeshStandardMaterial({ color: 0x0c0806, roughness: 0.3 });
    const hiMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.18 });
    const lipMat = new T.MeshStandardMaterial({ color: F ? 0xb26a68 : 0x9d5f5c, roughness: 0.55 });
    const shoeMat = new T.MeshStandardMaterial({ color: 0x333333, roughness: 0.55 });

    const g = new T.Group();
    g.name = 'avatar_' + kind;

    /* ---- 骨架 ---- */
    const hips = new T.Bone(); hips.name = 'hips'; hips.position.set(0, D.hipY, 0);
    const spine = new T.Bone(); spine.name = 'spine'; spine.position.set(0, D.spineY - D.hipY, 0);
    const chest = new T.Bone(); chest.name = 'chest'; chest.position.set(0, D.chestY - D.spineY, 0);
    const neckB = new T.Bone(); neckB.name = 'neck'; neckB.position.set(0, D.neckY - D.chestY, 0);
    const headB = new T.Bone(); headB.name = 'head'; headB.position.set(0, D.head[4] - D.neckY, 0);
    hips.add(spine); spine.add(chest); chest.add(neckB); neckB.add(headB);
    g.add(hips);

    const boneList = [hips, spine, chest, neckB, headB]; // 0-4

    /* ---- 躯干与衣物（挂骨骼，呼吸时随动）；胸型用顶点曲面，不再用独立球体 ---- */
    const torsoGeo = frontBulge(latheGeo(D.torso), D.chestShape);
    const torso = mesh(torsoGeo, skinMat, 'skin_torso');
    torso.scale.z = D.tz;
    torso.position.set(0, -D.chestY, 0);
    chest.add(torso);

    const teeGeo = pleat(latheGeo(D.tee), D.tee[1][1], D.tee[0][1] + 0.005, 0.018, 14, 'hem');       // 下摆波浪褶
    pleat(teeGeo, D.tee[7][1] + 0.02, D.tee[3][1], 0.006, 9, 'mid');                                  // 腰腹垂坠褶
    frontBulge(teeGeo, D.chestShape);                                                                 // 衣片随胸型自然隆起
    const tee = mesh(teeGeo, topMat, 'outfit_top');
    tee.scale.z = D.tzz;
    tee.position.set(0, -D.chestY, 0);
    chest.add(tee);

    const shortsGeo = pleat(latheGeo(D.shorts), D.shorts[2][1], D.shorts[0][1] + 0.005, 0.014, 12, 'hem'); // 裤摆波浪
    pleat(shortsGeo, D.shorts[4][1], D.shorts[4][1] - 0.03, 0.005, 10, 'top');                             // 裤腰褶
    const shorts = mesh(shortsGeo, botMat, 'outfit_bottom');
    shorts.scale.z = D.sz;
    shorts.position.set(0, -D.hipY, 0);
    hips.add(shorts);

    /* 颈（挂颈骨） */
    const neck = cyl(D.neck[0], D.neck[0] * 0.92, D.neck[2] - D.neck[1], skinMat, 'skin_neck');
    neck.position.set(0, (D.neck[1] + D.neck[2]) / 2 - D.neckY, 0);
    neck.castShadow = false;
    neck.receiveShadow = false;
    neckB.add(neck);

    const skinned = [];

    for (const side of [-1, 1]) {
      /* ---- 腿：髋骨→膝骨，SkinnedMesh 双骨骼混合 ---- */
      const iHip = boneList.length;
      const hipB = new T.Bone(); hipB.name = side < 0 ? 'hipL' : 'hipR';
      hipB.position.set(side * D.legX, 0, 0);
      hips.add(hipB); boneList.push(hipB);
      const iKnee = boneList.length;
      const kneeB = new T.Bone(); kneeB.name = side < 0 ? 'kneeL' : 'kneeR';
      kneeB.position.set(0, D.kneeY - D.hipY, 0);
      hipB.add(kneeB); boneList.push(kneeB);

      const legPtsLocal = D.legPts.map(p => [p[0], p[1] - D.hipY]);
      const leg = skinLimb(legPtsLocal, skinMat, iHip, iKnee, D.kneeY - D.hipY, 0.05, 0.8, 'skin_leg');
      hipB.add(leg);
      skinned.push(leg);

      /* 赤足 / 鞋（挂膝骨，随小腿） */
      const foot = sph(D.foot[0], skinMat, 'skin_foot');
      foot.scale.set(D.foot[1], D.foot[2], D.foot[3]);
      foot.position.set(0, D.foot[4] - D.kneeY, D.foot[5]);
      kneeB.add(foot);
      const shoe = sph(D.foot[0] * 1.06, shoeMat, 'outfit_shoes');
      shoe.scale.set(D.foot[1] * 1.1, D.foot[2] * 1.15, D.foot[3] * 1.05);
      shoe.position.set(0, D.foot[4] + 0.004 - D.kneeY, D.foot[5] + 0.008);
      shoe.visible = false;
      kneeB.add(shoe);

      /* 黑短裤裤腿（挂髋骨） */
      const slGeo = pleat(new T.CylinderGeometry(D.sLeg[0], D.sLeg[1], D.sLeg[2], 24), -D.sLeg[2] / 2 + 0.055, -D.sLeg[2] / 2 - 0.002, 0.012, 9, 'hem');
      const sl = mesh(slGeo, botMat, 'outfit_bottom');
      sl.scale.z = D.sLeg[4];
      sl.position.set(0, D.sLeg[3] - D.hipY, 0);
      hipB.add(sl);

      /* 臀部造型（挂髋骨，内收避免鼓包穿模感） */
      const gl = sph(D.glute[0], botMat, 'outfit_bottom');
      gl.scale.set(1, 0.78, 0.72);
      gl.position.set(0, D.glute[2] - D.hipY, D.glute[3]); // hipB 已含 legX 横向偏移
      hipB.add(gl);

      /* ---- 手臂：肩骨→肘骨，SkinnedMesh 双骨骼混合；A 姿微微外张 ---- */
      const iSh = boneList.length;
      const shB = new T.Bone(); shB.name = side < 0 ? 'shoulderL' : 'shoulderR';
      shB.position.set(side * D.armO[0], D.armO[1] - D.chestY, 0);
      shB.rotation.z = side * D.tilt;
      chest.add(shB); boneList.push(shB);
      const iEl = boneList.length;
      const elB = new T.Bone(); elB.name = side < 0 ? 'elbowL' : 'elbowR';
      elB.position.set(0, -D.elbowY, 0);
      shB.add(elB); boneList.push(elB);

      const arm = skinLimb(D.arm, skinMat, iSh, iEl, -(D.elbowY - 0.015), 0.055, 0.85, 'skin_arm');
      shB.add(arm);
      skinned.push(arm);

      const hand = sph(D.hand[0], skinMat, 'skin_hand');
      hand.scale.set(0.85, 1.15, 0.6);
      hand.position.set(0, D.hand[1] + D.elbowY, 0);
      elB.add(hand);

      const sleeveGeo = pleat(new T.CapsuleGeometry(D.sleeve[0], D.sleeve[1], 6, 20), -D.sleeve[1] / 2 - 0.012, -(D.sleeve[1] / 2 + D.sleeve[0] + 0.005), 0.008, 8, 'hem');
      const sleeve = mesh(sleeveGeo, topMat, 'outfit_top');
      sleeve.position.set(0, D.sleeve[2], 0);
      shB.add(sleeve);
    }

    /* ---- 头部（挂头骨，可微摆；局部坐标以头心为原点） ---- */
    const hg = new T.Group();
    hg.name = 'head';
    hg.scale.setScalar(D.hs || 1);
    const skull = sph(D.head[0], skinMat, 'skin_head', 40, 28);
    skull.scale.set(D.head[1], D.head[2], D.head[3]);
    hg.add(skull);
    /* 下颌/下巴收型：女偏尖巧，男偏方正 */
    const chin = sph(D.head[0] * 0.19, skinMat, 'skin_chin', 20, 14);
    chin.scale.set(...(F ? [0.86, 0.70, 0.78] : [1.0, 0.82, 0.9]));
    chin.position.set(0, -D.head[0] * 0.62, D.head[0] * 0.50);
    hg.add(chin);

    for (const side of [-1, 1]) {
      /* 眼：眼白 + 虹膜 + 瞳孔 + 高光 */
      const ex = side * D.eye[0], ey = D.eye[1], ez = D.eye[2];
      const sclera = sph(0.014, scleraMat, 'face_eye', 20, 14);
      sclera.scale.set(1.22, 0.82, 0.5);
      sclera.position.set(ex, ey, ez);
      hg.add(sclera);
      const iris = sph(0.009, eyeMat, 'face_iris', 16, 12);
      iris.scale.set(1, 1.1, 0.5);
      iris.position.set(ex, ey, ez + 0.006);
      hg.add(iris);
      const pupil = sph(0.0042, pupilMat, 'face_pupil', 10, 8);
      pupil.position.set(ex, ey, ez + 0.011);
      hg.add(pupil);
      const hi = sph(0.0028, hiMat, 'face_hi', 8, 6);
      hi.position.set(ex + side * 0.004, ey + 0.005, ez + 0.011);
      hg.add(hi);
      /* 眉 */
      const brow = box(D.brow[0], D.brow[1], 0.008, hairMat, 'hair_brow');
      brow.position.set(side * D.brow[2], D.brow[3], D.brow[4]);
      brow.rotation.z = side * 0.08;
      hg.add(brow);
      /* 耳 */
      const ear = sph(D.ear[0], skinMat, 'skin_ear', 16, 12);
      ear.scale.set(0.45, 1, 0.75);
      ear.position.set(side * D.ear[1], 0, 0);
      hg.add(ear);
    }

    /* 鼻：鼻梁 + 鼻头 + 鼻翼（秀气比例） */
    const bridge = box(0.009, 0.034, 0.010, skinMat, 'skin_nose');
    bridge.position.set(0, 0.010, D.eye[2] - 0.001);
    bridge.rotation.x = -0.15;
    hg.add(bridge);
    const noseTip = sph(0.0095, skinMat, 'skin_nose', 16, 12);
    noseTip.scale.set(1.15, 0.8, 0.95);
    noseTip.position.set(0, -0.008, D.eye[2] + 0.008);
    hg.add(noseTip);
    for (const side of [-1, 1]) {
      const wing = sph(0.0058, skinMat, 'skin_nose', 12, 10);
      wing.scale.set(1, 0.85, 0.9);
      wing.position.set(side * 0.010, -0.010, D.eye[2] + 0.002);
      hg.add(wing);
    }

    /* 嘴：上唇 + 下唇（收窄唇宽） */
    const lipU = sph(0.013, lipMat, 'face_mouth', 18, 12);
    lipU.scale.set(1.6, 0.4, 0.5);
    lipU.position.set(0, D.mouth[0] - 0.003, D.mouth[1]);
    hg.add(lipU);
    const lipL = sph(0.012, lipMat, 'face_mouth', 18, 12);
    lipL.scale.set(1.4, 0.45, 0.5);
    lipL.position.set(0, D.mouth[0] - 0.012, D.mouth[1] - 0.003);
    hg.add(lipL);

    /* 纯黑头发：头顶发帽 + 后脑补片；女=斜刘海壳层+侧鬓+单马尾（脑后束起垂至中背），男=寸头贴头皮 */
    const hairTop = mesh(new T.SphereGeometry(D.hairR, 36, 22, 0, Math.PI * 2, 0, D.hairTop), hairMat, 'hair_cap');
    hairTop.scale.set(D.hairS[0], D.hairS[1], D.hairS[2]);
    hg.add(hairTop);
    const hairBack = mesh(new T.SphereGeometry(D.hairR, 36, 26, Math.PI, Math.PI, 0, D.hairBack), hairMat, 'hair_back');
    hairBack.scale.set(D.hairS[0], D.hairS[1], D.hairS[2]);
    hairBack.position.y = 0.004;
    hg.add(hairBack);
    if (D.pony) {
      /* 斜刘海：前额壳层（±77°），下缘齐眉上，消除发帽与眉毛之间的断层 */
      const fringe = mesh(new T.SphereGeometry(D.hairR * 1.03, 32, 18, Math.PI / 2 - 1.35, 2.7, 0, 1.22), hairMat, 'hair_cap');
      fringe.scale.set(D.hairS[0] * 0.99, D.hairS[1], D.hairS[2]);
      fringe.position.set(0, 0.006, 0.005);
      hg.add(fringe);
      /* 两侧鬓发壳：覆盖太阳穴衔接刘海与后脑（前缘止步于 φ±51°，避免压眉） */
      for (const s of [-1, 1]) {
        const temple = mesh(new T.SphereGeometry(D.hairR * 1.005, 24, 16, s < 0 ? -0.9 : Math.PI - 0.9, 1.8, 0, 1.42), hairMat, 'hair_cap');
        temple.scale.set(D.hairS[0], D.hairS[1], D.hairS[2]);
        hg.add(temple);
      }
      /* 单马尾：脑后高位束起，沿背后自然垂落至中背；主束 + 渐细发束 + 发尖 */
      const curve = new T.CatmullRomCurve3([
        V(0, 0.055, -0.075), V(0.012, -0.05, -0.108), V(0.018, -0.17, -0.112), V(0.022, -0.26, -0.098)
      ]);
      hg.add(mesh(new T.TubeGeometry(curve, 24, 0.023, 12, false), hairMat, 'hair_pony'));
      for (const [t0, len, r0, r1] of [[0.3, 0.09, 0.014, 0.005], [0.62, 0.08, 0.011, 0.004]]) {
        const p = curve.getPointAt(t0), tan = curve.getTangentAt(t0).normalize();
        const strand = mesh(new T.CylinderGeometry(r1, r0, len, 7), hairMat, 'hair_strand');
        strand.position.copy(p).addScaledVector(tan, len * 0.42);
        strand.quaternion.setFromUnitVectors(V(0, 1, 0), tan);
        hg.add(strand);
      }
      const tie = sph(0.020, hairMat, 'hair_pony', 16, 12);
      tie.scale.set(1.1, 0.85, 0.85);
      tie.position.set(0.004, 0, -0.094);
      hg.add(tie);
      const tip = sph(0.018, hairMat, 'hair_pony', 14, 10);
      tip.position.set(0.022, -0.265, -0.096);
      hg.add(tip);
    }
    headB.add(hg);
    /* 头部不向身体投影：避免颌下/领口出现大片投影深色带 */
    hg.traverse(o => { o.castShadow = false; });

    g.userData.bones = { spine, chest, neckB, headB };
    g.userData.boneList = boneList;
    g.userData.skinned = skinned;
    return g;
  }

  /* ---- 骨骼绑定：Rest 姿态 + 全局缩放确定后计算逆矩阵，避免 fitAvatar 缩放破坏蒙皮 ---- */
  function bindLimbs(gscene) {
    const list = gscene.userData.skinned || [];
    const boneList = gscene.userData.boneList || [];
    if (!list.length || !boneList.length) return;
    gscene.updateMatrixWorld(true);
    for (const m of list) {
      const sk = new T.Skeleton(boneList);
      m.bind(sk);
    }
  }

  /* ---- 网格归类：按命名前缀分槽 ---- */
  function collectRefs(gscene) {
    const refs = { top: [], bottom: [], shoes: [], body: [], hair: [] };
    const names = [];
    gscene.traverse(obj => {
      if (!obj.isMesh) return;
      names.push(obj.name);
      const n = obj.name || '';
      if (n.startsWith('outfit_top')) refs.top.push(obj);
      else if (n.startsWith('outfit_bottom')) refs.bottom.push(obj);
      else if (n.startsWith('outfit_shoes')) refs.shoes.push(obj);
      else if (n.startsWith('hair_')) refs.hair.push(obj);
      else if (n.startsWith('skin_')) refs.body.push(obj);
    });
    self.__m3dMeshNames = names;
    return refs;
  }

  /* ---- 取景：实测包围盒 → 目标身高、贴地居中 → 按身高自动拉远相机 ---- */
  function fitAvatar(gscene, targetH) {
    root.updateMatrixWorld(true);
    let box = new T.Box3().setFromObject(root);
    const h0 = Math.max(0.001, box.max.y - box.min.y);
    const s = targetH / h0;
    gscene.scale.setScalar(gscene.scale.x * s); // 乘法缩放：缓存复用时在既有缩放基础上校正，避免被重置回原始身高
    root.updateMatrixWorld(true);
    box = new T.Box3().setFromObject(root);
    gscene.position.set(
      -(box.min.x + box.max.x) / 2,
      -box.min.y,
      -(box.min.z + box.max.z) / 2
    );
    root.updateMatrixWorld(true);
    box = new T.Box3().setFromObject(root);
    const size = box.getSize(new T.Vector3());
    const cy = (box.min.y + box.max.y) / 2;
    const halfFov = Math.tan((camera.fov * Math.PI) / 360);
    const aspect = camera.aspect || 0.6;
    const dist = Math.max(
      (size.y * 0.62) / halfFov,
      (0.5 * 0.62) / (halfFov * aspect),
      1.6
    );
    fitCam = { cy, y0: cy + size.y * 0.06, d0: dist };
    zoom = 1;
    applyZoom();
    self.__m3dFit = {
      h0: +h0.toFixed(3), s: +s.toFixed(3), targetH,
      size: { x: +size.x.toFixed(3), y: +size.y.toFixed(3), z: +size.z.toFixed(3) },
      dist: +dist.toFixed(3), zoom: 1
    };
    if (Math.abs(size.y - targetH) > 0.15) {
      console.warn('[m3d] normalize check failed, measured size y =', size.y.toFixed(3));
    }
    dirty = true;
  }

  /* 缩放+俯仰：沿视线推拉相机并绕模型垂直环视（滚轮/双指/上下拖拽共用） */
  function applyZoom() {
    if (!fitCam || !camera) return;
    const d = fitCam.d0 * zoom;
    camera.position.set(
      0,
      fitCam.cy + (fitCam.y0 - fitCam.cy) * zoom + Math.sin(pitch) * d,
      Math.cos(pitch) * d
    );
    camera.lookAt(0, fitCam.cy, 0);
    self.__m3dZoom = +zoom.toFixed(3);
    dirty = true;
  }

  /* ---- 换装染色：无衣物时恢复默认白上衣/黑短裤；鞋默认赤足（normalMap 保留织物质感） ---- */
  function applyWorn() {
    for (const slot of ['top', 'bottom']) {
      const item = worn[slot];
      for (const m of avatarRefs[slot] || []) {
        m.visible = true;
        const mat = m.material;
        mat.map = null;
        mat.color = new T.Color(item ? (item.color || '#9aa0a6') : OUTFIT_DEFAULT[slot]);
        mat.metalness = 0;
        mat.roughness = slot === 'bottom' ? 0.8 : 0.86;
      }
    }
    const shoesItem = worn.shoes;
    for (const m of avatarRefs.shoes || []) {
      m.visible = !!shoesItem;
      if (shoesItem) {
        const mat = m.material;
        mat.map = null;
        mat.color = new T.Color(shoesItem.color || '#333333');
        mat.metalness = 0;
        mat.roughness = 0.55;
      }
    }
    dirty = true;
  }

  /* ---- 程序化环境贴图：PMREM + 柔光箱布光，让皮肤/布料获得真实反射层次 ---- */
  function buildEnvironment() {
    const pmrem = new T.PMREMGenerator(renderer);
    const env = new T.Scene();
    env.add(new T.Mesh(new T.SphereGeometry(24, 16, 12), new T.MeshBasicMaterial({ color: 0xcfd8e6, side: T.BackSide })));
    const panel = (w, h, pos, color, intensity) => {
      const m = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity), side: T.DoubleSide })
      );
      m.position.copy(pos);
      m.lookAt(0, 1.2, 0);
      env.add(m);
    };
    panel(6, 4, V(5, 7, 5), 0xffffff, 6);     // 主顶前柔光箱
    panel(5, 3, V(-6, 3.5, 3), 0xdfe8ff, 3);  // 左侧冷补光
    panel(4, 3, V(2, 4, -6), 0xffffff, 2);    // 后侧轮廓光
    panel(8, 8, V(0, -6, 0), 0x8d949c, 0.8);  // 地面反弹
    const tex = pmrem.fromScene(env, 0.035).texture;
    pmrem.dispose();
    return tex;
  }

  function render() {
    if (!renderer || !dirty) return;
    renderer.render(scene, camera);
    dirty = false;
  }

  function loop(ts) {
    requestAnimationFrame(loop);
    /* 呼吸待机：脊椎微倾 + 胸腔起伏 + 头部轻摆（幅度极小，不影响拖拽旋转） */
    if (bones) {
      const t = (ts || 0) * 0.001;
      const br = Math.sin(t * 1.6);
      bones.spine.rotation.x = 0.011 * br;
      bones.chest.scale.setScalar(1 + 0.006 * br);
      bones.headB.rotation.x = -0.010 * br;
      bones.headB.rotation.z = 0.010 * Math.sin(t * 0.7 + 1.3);
      dirty = true;
    }
    if (targetYaw !== null && !dragging) {
      yaw += (targetYaw - yaw) * 0.16;
      if (Math.abs(targetYaw - yaw) < 0.0015) { yaw = targetYaw; targetYaw = null; }
      root.rotation.y = yaw;
      self.__m3dYaw = +yaw.toFixed(3);
      dirty = true;
    }
    render();
  }

  /* ---- 交互：单指/鼠标拖拽 360° 旋转；双指捏合 & 滚轮缩放 ---- */
  function bindDrag() {
    const el = renderer.domElement;
    let px = 0, py = 0;
    const pointers = new Map();
    let pinchD = 0, pinchZoom = 1;
    el.style.touchAction = 'none';

    el.addEventListener('pointerdown', e => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchD = Math.hypot(a.x - b.x, a.y - b.y);
        pinchZoom = zoom;
        dragging = false;
      } else {
        dragging = true; targetYaw = null; px = e.clientX; py = e.clientY;
      }
    });
    el.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinchD > 0) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 8) zoom = Math.min(2.4, Math.max(0.55, pinchZoom * (d / pinchD)));
        applyZoom();
        return;
      }
      if (!dragging) return;
      const dx = e.clientX - px, dy = e.clientY - py;
      px = e.clientX; py = e.clientY;
      yaw += dx * 0.012;
      pitch = Math.min(1.15, Math.max(-0.35, pitch + dy * 0.008));
      root.rotation.y = yaw;
      self.__m3dYaw = +yaw.toFixed(3);
      applyZoom();
    });
    const up = e => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchD = 0;
      if (pointers.size === 0) dragging = false;
      try { el.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => {
      e.preventDefault();
      zoom = Math.min(2.4, Math.max(0.55, zoom * Math.exp(e.deltaY * 0.0011)));
      applyZoom();
    }, { passive: false });
  }

  function fitSize() {
    if (!container || !renderer) return;
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (fitCam) applyZoom();
    dirty = true;
  }

  const Model3D = {
    /* 深度初始化：创建渲染器/场景/灯光，绑定容器 */
    async init(el) {
      if (!hasWebGL()) return false;
      await loadLib();
      container = el;
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.domElement.className = 'model-canvas';
      el.appendChild(renderer.domElement);

      scene = new T.Scene();
      camera = new T.PerspectiveCamera(30, 1, 0.1, 40);

      const hemi = new T.HemisphereLight(0xffffff, 0x9aa5b1, 0.5);
      scene.add(hemi);
      const key = new T.DirectionalLight(0xffffff, 2.1);
      key.position.set(2.2, 4.0, 2.6);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.near = 1; key.shadow.camera.far = 12;
      key.shadow.camera.left = -2; key.shadow.camera.right = 2;
      key.shadow.camera.top = 3.2; key.shadow.camera.bottom = -0.5;
      key.shadow.radius = 5;
      key.shadow.bias = -0.0003;
      key.shadow.camera.updateProjectionMatrix();
      scene.add(key);
      const fill = new T.DirectionalLight(0xdfeaff, 0.55);
      fill.position.set(-2.6, 2.2, -1.6);
      scene.add(fill);
      const rim = new T.DirectionalLight(0xffffff, 1.1);
      rim.position.set(-0.6, 2.4, -3.2);
      scene.add(rim);
      /* 正面柔光：提亮颌下投影，避免颈部出现深色带 */
      const front = new T.DirectionalLight(0xffffff, 0.7);
      front.position.set(0, 2.6, 4.2);
      scene.add(front);
      scene.environment = buildEnvironment();

      // 接影地面
      const ground = new T.Mesh(
        new T.CircleGeometry(1.5, 48),
        new T.ShadowMaterial({ opacity: 0.16 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);

      root = new T.Group();
      scene.add(root);

      bindDrag();
      ro = new ResizeObserver(fitSize);
      ro.observe(el);
      fitSize();
      requestAnimationFrame(loop);
      return true;
    },

    /* 构建/切换人偶：优先 GLB 写实模型，加载/解析失败回退程序化建模 */
    async setGender(kind) {
      if (!T) throw new Error('three not loaded');
      if (!HEIGHT[kind]) throw new Error('unknown gender: ' + kind);
      let gscene = avatarCache[kind];
      if (!gscene) {
        if (GLB_SOURCES[kind]) {
          try {
            gscene = await loadGLBAvatar(kind);
            console.info('[m3d] GLB avatar ready:', kind);
          } catch (e) {
            console.warn('[m3d] GLB 加载失败，回退程序化人偶:', e && (e.message || e));
          }
        }
        if (!gscene) gscene = buildAvatar(kind);
        avatarCache[kind] = gscene;
      }
      /* 复位缓动人偶的呼吸姿态，保证骨骼在标准 Rest 姿态下绑定 */
      const bb = gscene.userData.bones;
      if (bb) { bb.spine.rotation.set(0, 0, 0); bb.chest.scale.setScalar(1); bb.headB.rotation.set(0, 0, 0); }
      while (root.children.length) root.remove(root.children[0]);
      avatarRefs = collectRefs(gscene);
      yaw = 0; pitch = 0; root.rotation.y = 0; targetYaw = null;
      root.add(gscene);
      if (!gscene.userData.isGLB) {
        bindLimbs(gscene); // 预绑定骨架：three.js 计算包围盒时会读取 skeleton.bones，未绑定会抛错
        fitAvatar(gscene, HEIGHT[kind]);
        bindLimbs(gscene); // 缩放确定后重绑，刷新 bindMatrix 与 boneInverses，保证蒙皮在全局缩放下正确
      } else {
        fitAvatar(gscene, HEIGHT[kind]); // GLB 骨架加载时已绑定；缩放后的蒙皮刷新在 fitAvatar 内完成
      }
      bones = gscene.userData.bones || null;
      currentKind = kind;
      self.__m3dIsGLB = !!gscene.userData.isGLB;
      applyWorn();
      return true;
    },

    /* 应用当前穿着（3D 可渲染部位），未穿部位恢复默认着装 */
    setWorn(next) {
      worn = {
        top: next.top || null,
        bottom: next.bottom || null,
        shoes: next.shoes || null
      };
      if (currentKind) applyWorn();
    },

    /* 平滑转到指定角度（度） */
    setView(deg) {
      const t = (deg * Math.PI) / 180;
      let y = t;
      while (y - yaw > Math.PI) y -= Math.PI * 2;
      while (y - yaw < -Math.PI) y += Math.PI * 2;
      targetYaw = y;
    }
  };

  function bootstrap() {
    self.__m3dVer = M3D_VER;
    if (!hasWebGL()) { self.__m3dErr = 'no webgl'; return null; }
    return loadLib().then(() => Model3D).catch(e => {
      self.__m3dErr = (e && (e.message || String(e))) || 'lib load failed';
      console.warn('[m3d] bootstrap failed:', self.__m3dErr);
      return null;
    });
  }

  self.__m3dReady = bootstrap();
  self.Model3D = Model3D;
})();
