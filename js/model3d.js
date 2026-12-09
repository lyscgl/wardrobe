/* 3D 换装人偶模块（真实感虚拟人 + WebGL 自由旋转）
 *
 * - three.js / GLTFLoader 多 CDN 运行时加载（GLTFLoader 以 blob 补丁方式解决裸导入）
 * - 人偶：Ready Player Me 全身 GLB（本地 assets 优先，远程兜底）
 *   网格命名：Wolf3D_Outfit_Top / Wolf3D_Outfit_Bottom / Wolf3D_Outfit_Footwear / Wolf3D_Hair / Wolf3D_Body
 * - 上下装/鞋子按衣物主色染色（去掉贴图保留法线/粗糙度细节）
 * - 任何失败都会以 false/null 收场，由调用方回退到 SVG 方案
 */
(() => {
  const THREE_VERSION = '0.160.0';
  const THREE_CDNS = [
    `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.min.js`,
    `https://unpkg.com/three@${THREE_VERSION}/build/three.module.min.js`,
    `https://cdnjs.cloudflare.com/ajax/libs/three.js/${THREE_VERSION}/three.module.min.js`
  ];
  const LOADER_CDNS = [
    `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/loaders/GLTFLoader.js`,
    `https://unpkg.com/three@${THREE_VERSION}/examples/jsm/loaders/GLTFLoader.js`
  ];

  const AVATARS = {
    female: {
      local: 'assets/avatar-female.glb',
      remote: 'https://models.readyplayer.me/64bfa15f0e72c63d7c3934a6.glb?morphTargets=none&textureAtlas=1024&useHands=false&lod=1'
    },
    male: {
      local: 'assets/avatar-male.glb',
      remote: 'https://models.readyplayer.me/64e3055495439dfcf3f0b665.glb?morphTargets=none&textureAtlas=1024&useHands=false&lod=1'
    }
  };

  const NAME_PATTERNS = {
    top: /^Wolf3D_Outfit_Top$/,
    bottom: /^Wolf3D_Outfit_Bottom$/,
    shoes: /^Wolf3D_Outfit_Footwear$/,
    body: /^Wolf3D_Body$/,
    hair: /^Wolf3D_Hair$/
  };

  let T = null;          // three 模块命名空间
  let GLTFLoaderCtor = null;

  let renderer = null, scene = null, camera = null, root = null;
  let container = null, ro = null;
  let avatarRefs = {};   // { top:[mesh], bottom:[], shoes:[], body:[], hair:[] }
  let avatarCache = {};  // kind -> gltf.scene
  let currentKind = null;
  let worn = { top: null, bottom: null, shoes: null };

  let yaw = 0, targetYaw = null, dragging = false, dirty = true;

  function hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch (e) { return false; }
  }

  async function loadLib() {
    if (T && GLTFLoaderCtor) return;
    let lastErr = new Error('no cdn');
    for (const url of THREE_CDNS) {
      try { T = await import(url); break; } catch (e) { lastErr = e; }
    }
    if (!T) throw lastErr;
    for (const url of LOADER_CDNS) {
      try {
        const src = await (await fetch(url)).text();
        const patched = src.replace(/from\s*(['"])three\1/g, `from '${url.replace('/examples/jsm/loaders/GLTFLoader.js', '/build/three.module.min.js')}'`);
        const b = URL.createObjectURL(new Blob([patched], { type: 'text/javascript' }));
        const mod = await import(b);
        if (mod.GLTFLoader) { GLTFLoaderCtor = mod.GLTFLoader; break; }
      } catch (e) { lastErr = e; }
    }
    if (!GLTFLoaderCtor) throw lastErr;
  }

  async function loadAvatarGLB(kind, onProgress) {
    if (avatarCache[kind]) return avatarCache[kind];
    const conf = AVATARS[kind];
    const loader = new GLTFLoaderCtor();
    let lastErr = null;
    for (const url of [conf.local, conf.remote]) {
      try {
        const gltf = await loader.loadAsync(url, onProgress);
        avatarCache[kind] = gltf.scene;
        return gltf.scene;
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  function prepareAvatar(gscene) {
    const refs = { top: [], bottom: [], shoes: [], body: [], hair: [] };
    gscene.traverse(obj => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = false;
      const name = obj.name || '';
      let slot = null;
      for (const k of Object.keys(NAME_PATTERNS)) {
        if (NAME_PATTERNS[k].test(name)) { slot = k; break; }
      }
      if (!slot) return;
      obj.material = obj.material.clone();
      refs[slot].push(obj);
    });
    // 归一化：总高 1.7m，脚底贴地，水平居中
    const box = new T.Box3().setFromObject(gscene);
    const h = Math.max(0.001, box.max.y - box.min.y);
    const s = 1.7 / h;
    gscene.scale.setScalar(s);
    box.setFromObject(gscene);
    gscene.position.set(
      -(box.min.x + box.max.x) / 2,
      -box.min.y,
      -(box.min.z + box.max.z) / 2
    );
    return refs;
  }

  function applyWorn() {
    const map = { top: 'top', bottom: 'bottom', shoes: 'shoes' };
    for (const slot of Object.keys(map)) {
      const meshes = avatarRefs[slot] || [];
      const item = worn[slot];
      for (const m of meshes) {
        if (!item) { m.visible = false; continue; }
        m.visible = true;
        const mat = m.material;
        mat.map = null;
        mat.color = new T.Color(item.color || '#9aa0a6');
        mat.metalness = 0;
        mat.roughness = slot === 'shoes' ? 0.55 : 0.85;
      }
    }
    dirty = true;
  }

  function render() {
    if (!renderer || !dirty) return;
    renderer.render(scene, camera);
    dirty = false;
  }

  function loop() {
    requestAnimationFrame(loop);
    if (targetYaw !== null && !dragging) {
      yaw += (targetYaw - yaw) * 0.16;
      if (Math.abs(targetYaw - yaw) < 0.0015) { yaw = targetYaw; targetYaw = null; }
      root.rotation.y = yaw;
      dirty = true;
    }
    render();
  }

  function bindDrag() {
    const el = renderer.domElement;
    let px = 0;
    el.style.touchAction = 'pan-y';
    el.addEventListener('pointerdown', e => {
      dragging = true; targetYaw = null; px = e.clientX;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - px; px = e.clientX;
      yaw += dx * 0.012;
      root.rotation.y = yaw;
      dirty = true;
    });
    const up = e => { dragging = false; el.releasePointerCapture(e.pointerId); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function fitSize() {
    if (!container || !renderer) return;
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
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
      renderer.toneMappingExposure = 1.08;
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.domElement.className = 'model-canvas';
      el.appendChild(renderer.domElement);

      scene = new T.Scene();
      camera = new T.PerspectiveCamera(30, 1, 0.1, 40);
      camera.position.set(0, 1.26, 3.55);
      camera.lookAt(0, 0.98, 0);

      const hemi = new T.HemisphereLight(0xffffff, 0x9aa5b1, 0.85);
      scene.add(hemi);
      const key = new T.DirectionalLight(0xffffff, 2.3);
      key.position.set(2.2, 4.0, 2.6);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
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

    /* 加载/切换人偶，成功后返回 true */
    async setGender(kind, onProgress) {
      const gscene = await loadAvatarGLB(kind, onProgress);
      if (root.children.length) root.remove(root.children[0]);
      avatarRefs = prepareAvatar(gscene);
      root.add(gscene);
      currentKind = kind;
      yaw = 0; root.rotation.y = 0; targetYaw = null;
      applyWorn();
      return true;
    },

    /* 应用当前穿着（仅 3D 可渲染的部位） */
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
    if (!hasWebGL()) return null;
    return loadLib().then(() => Model3D).catch(() => null);
  }

  self.__m3dReady = bootstrap();
  self.Model3D = Model3D;
})();
