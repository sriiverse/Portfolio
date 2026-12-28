/**
 * scene.js — Dimensional SRIIVERSEAI wordmark and project-open resolve.
 *
 * Letterforms are painted from Syne, then extruded in perspective.
 * Edge lighting, pointer tilt, and a quiet drafting frame sit in the
 * same composition as the identity block. The loop runs only while the
 * hero is visible and the pointer or entrance is still settling.
 */
import * as THREE from 'three';

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PLANE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const WORD_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uMap;
uniform vec3 uFace;
uniform vec2 uMouse;
uniform float uTime;
uniform float uReveal;
uniform float uSlice;
uniform float uDistort;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 uv = vUv;
  float a0 = texture2D(uMap, uv).a;
  float l = texture2D(uMap, uv + vec2(-0.006, 0.0)).a;
  float r = texture2D(uMap, uv + vec2(0.006, 0.0)).a;
  float d = texture2D(uMap, uv + vec2(0.0, -0.006)).a;
  float u = texture2D(uMap, uv + vec2(0.0, 0.006)).a;
  float edge = smoothstep(0.02, 0.42, abs(l - r) + abs(d - u));

  uv += vec2(sin(uv.y * 18.0 + uTime * 0.35), cos(uv.x * 14.0 - uTime * 0.28)) * edge * uDistort * (1.0 - uSlice);
  float alpha = texture2D(uMap, uv).a;
  if (alpha < 0.08) discard;

  vec3 n = normalize(vec3(l - r, d - u, 0.62));
  vec3 light = normalize(vec3((uMouse - 0.5) * 1.8, 0.78));
  float diff = clamp(dot(n, light), 0.0, 1.0);
  float spec = pow(diff, 14.0);
  float rim = smoothstep(0.12, 0.7, alpha) * (1.0 - smoothstep(0.7, 0.98, alpha));

  vec3 color;
  if (uSlice > 0.01) {
    color = mix(uFace * 0.18, uFace * 0.42, 1.0 - uSlice);
    color += vec3(0.18, 0.08, 0.04) * (1.0 - uSlice);
  } else {
    color = uFace * (0.58 + diff * 0.5);
    color += vec3(1.0, 0.86, 0.68) * spec * 0.42;
    color += mix(vec3(1.0, 0.92, 0.82), uFace, 0.35) * rim * (0.28 + diff * 0.45);
    color += vec3(1.0, 0.72, 0.42) * edge * 0.18;
  }

  color += hash(uv * 380.0 + uTime) * 0.025;
  color *= mix(0.12, 1.0, uReveal);
  gl_FragColor = vec4(color, alpha);
}
`;

const STAGE_FRAG = `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uReveal;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 uv = vUv;
  vec3 ground = vec3(0.063, 0.059, 0.051);
  vec3 lift = vec3(0.102, 0.094, 0.082);
  vec3 color = mix(ground, lift, uv.y * 0.7);
  float floorBand = smoothstep(0.08, 0.22, uv.y) * (1.0 - smoothstep(0.22, 0.46, uv.y));
  color += vec3(0.04, 0.036, 0.03) * floorBand;
  color += hash(uv * uRes + uTime * 0.2) * 0.018;
  color *= mix(0.35, 1.0, uReveal);
  gl_FragColor = vec4(color, 1.0);
}
`;

const RESOLVE_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uShot;
uniform float uProgress;
uniform float uTime;

void main() {
  vec2 uv = vUv;
  float band = step(0.5, fract(uv.y * 28.0 + uTime * 0.4));
  vec2 shift = vec2((1.0 - uProgress) * 0.04 * (band - 0.5), 0.0);
  vec3 shot = texture2D(uShot, uv + shift).rgb;
  vec3 plate = vec3(0.10, 0.09, 0.08) + vec3(0.18, 0.08, 0.03) * band;
  float scan = smoothstep(uProgress - 0.08, uProgress + 0.02, 1.0 - uv.y);
  vec3 color = mix(plate, shot, scan);
  gl_FragColor = vec4(color, 1.0);
}
`;

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function finePointer() {
  return window.matchMedia('(pointer: fine) and (min-width: 861px)').matches;
}

function paintWord(canvas, text, color, fontSize) {
  const ctx = canvas.getContext('2d');
  const tracking = `${Math.round(fontSize * -0.045)}px`;
  ctx.font = `800 ${fontSize}px Syne, sans-serif`;
  ctx.letterSpacing = tracking;
  const width = Math.ceil(ctx.measureText(text).width + fontSize * 0.28);
  const height = Math.ceil(fontSize * 1.28);
  canvas.width = width;
  canvas.height = height;
  ctx.font = `800 ${fontSize}px Syne, sans-serif`;
  ctx.letterSpacing = tracking;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color;
  ctx.fillText(text, fontSize * 0.08, fontSize * 0.98);
  return { width, height };
}

function makeTexture(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function makeWord({ canvas, color, slices, distort }) {
  const size = paintWord(canvas, canvas.dataset.text, color, canvas.dataset.size);
  const texture = makeTexture(canvas);
  const aspect = size.width / size.height;
  const height = Number(canvas.dataset.world);
  const geometry = new THREE.PlaneGeometry(height * aspect, height);
  const group = new THREE.Group();
  const shared = {
    uMap: { value: texture },
    uFace: { value: new THREE.Color(color) },
    uMouse: { value: new THREE.Vector2(0.5, 0.55) },
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uDistort: { value: distort },
  };

  for (let i = slices; i >= 1; i -= 1) {
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared, uSlice: { value: i / slices } },
      vertexShader: VERT,
      fragmentShader: WORD_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.z = -i * 0.034;
    group.add(mesh);
  }

  const face = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...shared, uSlice: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: WORD_FRAG,
      transparent: true,
    }),
  );
  group.add(face);
  group.userData = { texture, geometry, shared, width: height * aspect, height };
  return group;
}

export function initScene(canvas) {
  const hero = canvas.closest('.hero') || document.getElementById('hero');
  if (!hero) return { setFocus() {}, setOpen() {}, destroy() {} };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    document.documentElement.classList.add('no-webgl');
    return { setFocus() {}, setOpen() {}, destroy() {} };
  }

  const reduced = reducedMotion();
  const mobile = !finePointer();
  const dprCap = mobile ? 1 : 1.5;
  const slices = mobile ? 7 : 14;
  const distort = reduced || mobile ? 0 : 0.0035;

  const sriiCanvas = document.createElement('canvas');
  sriiCanvas.dataset.text = 'SRIIVERSE';
  sriiCanvas.dataset.size = '360';
  sriiCanvas.dataset.world = '1.58';
  const aiCanvas = document.createElement('canvas');
  aiCanvas.dataset.text = 'AI';
  aiCanvas.dataset.size = '280';
  aiCanvas.dataset.world = '1.16';

  const stageUniforms = {
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uReveal: { value: reduced ? 1 : 0 },
  };
  const stageScene = new THREE.Scene();
  const stageCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  stageScene.add(new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: stageUniforms,
      vertexShader: PLANE_VERT,
      fragmentShader: STAGE_FRAG,
      depthWrite: false,
    }),
  ));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  camera.position.set(0.08, 0.08, 7.35);

  const root = new THREE.Group();
  const srii = makeWord({ canvas: sriiCanvas, color: '#f3efe6', slices, distort });
  const ai = makeWord({ canvas: aiCanvas, color: '#ff5a1f', slices, distort });
  srii.position.set(-0.2, 0.38, 0);
  ai.position.set(1.55, -0.78, 0.08);
  root.add(srii, ai);

  root.rotation.x = 0.08;
  root.rotation.y = -0.18;
  scene.add(root);

  const mouse = { x: 0.5, y: 0.55, tx: 0.5, ty: 0.55 };
  let frameId = 0;
  let running = false;
  let visible = true;
  let settleUntil = 0;
  let destroyed = false;
  let open = 0;
  const clock = new THREE.Clock();

  const words = [srii, ai];

  const setReveal = (value) => {
    words.forEach((word) => { word.userData.shared.uReveal.value = value; });
    stageUniforms.uReveal.value = value;
  };
  if (reduced) setReveal(1);

  const resize = () => {
    const width = hero.clientWidth || window.innerWidth;
    const height = hero.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(height, 1);
    camera.updateProjectionMatrix();
    stageUniforms.uRes.value.set(width, height);
    srii.position.set(width < 720 ? -0.05 : -0.22, width < 720 ? 0.42 : 0.28, 0);
    ai.position.set(width < 720 ? 0.78 : 1.38, width < 720 ? -0.78 : -0.7, 0.08);
    root.position.x = 0;
    root.scale.setScalar(1);
    root.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(srii).union(new THREE.Box3().setFromObject(ai));
    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    corners.forEach((corner) => {
      corner.project(camera);
      minX = Math.min(minX, corner.x);
      maxX = Math.max(maxX, corner.x);
    });
    const span = Math.max(0.2, maxX - minX);
    const target = width < 720 ? 1.78 : 1.74;
    const scale = Math.min(1.05, target / span) * (1 - open * 0.16);
    root.scale.setScalar(scale);
  };

  const renderOnce = () => {
    renderer.autoClear = true;
    renderer.render(stageScene, stageCamera);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = true;
  };

  const stop = () => {
    running = false;
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
  };

  const draw = () => {
    if (destroyed || !running) return;
    frameId = requestAnimationFrame(draw);
    if (document.hidden || !visible) {
      stop();
      return;
    }

    const t = clock.getElapsedTime();
    stageUniforms.uTime.value = reduced ? 0 : t;
    mouse.x += (mouse.tx - mouse.x) * 0.08;
    mouse.y += (mouse.ty - mouse.y) * 0.08;
    words.forEach((word) => {
      word.userData.shared.uTime.value = reduced ? 0 : t;
      word.userData.shared.uMouse.value.set(mouse.x, mouse.y);
    });

    if (!reduced && !mobile) {
      root.rotation.y += ((mouse.x - 0.5) * -0.22 - 0.14 - root.rotation.y) * 0.07;
      root.rotation.x += ((0.5 - mouse.y) * 0.14 + 0.06 - root.rotation.x) * 0.07;
    }
    root.position.y = -0.12 - open * 0.9;
    renderOnce();

    const settled = Math.abs(mouse.tx - mouse.x) < 0.001 && Math.abs(mouse.ty - mouse.y) < 0.001;
    const revealed = srii.userData.shared.uReveal.value >= 1;
    if (reduced || (settled && performance.now() > settleUntil && revealed && open < 0.02)) {
      stop();
    }
  };

  const start = (ms = 700) => {
    if (destroyed) return;
    if (reduced) {
      renderOnce();
      return;
    }
    settleUntil = performance.now() + ms;
    if (!running && visible && !document.hidden) {
      running = true;
      draw();
    }
  };

  const onMove = (e) => {
    if (reduced || mobile) return;
    const rect = hero.getBoundingClientRect();
    mouse.tx = (e.clientX - rect.left) / Math.max(rect.width, 1);
    mouse.ty = 1 - (e.clientY - rect.top) / Math.max(rect.height, 1);
    start(480);
  };

  const onResize = () => {
    resize();
    renderOnce();
  };

  const io = new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting);
    canvas.style.visibility = visible ? 'visible' : 'hidden';
    if (!visible) stop();
    else {
      if (open < 0.05) canvas.style.opacity = '1';
      start(240);
    }
  }, { threshold: 0.02 });
  io.observe(hero);

  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('resize', onResize);

  const boot = async () => {
    try { await document.fonts.ready; } catch (e) { /* fallback fonts still paint */ }
    paintWord(sriiCanvas, 'SRIIVERSE', '#f3efe6', 360);
    paintWord(aiCanvas, 'AI', '#ff5a1f', 280);
    srii.userData.texture.needsUpdate = true;
    ai.userData.texture.needsUpdate = true;
    resize();
    document.documentElement.classList.add('webgl-type');
    if (reduced) {
      setReveal(1);
      renderOnce();
      document.documentElement.classList.add('hero-lit');
    } else {
      start(1600);
    }
  };
  boot();

  return {
    setFocus() {},
    setReveal(value) {
      setReveal(value);
      start(200);
    },
    setOpen(value) {
      open = value;
      canvas.style.opacity = String(1 - value * 0.92);
      if (value >= 0.98) stop();
      else start(200);
    },
    refreshMask() {
      resize();
      renderOnce();
    },
    destroy() {
      destroyed = true;
      stop();
      io.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', onResize);
      words.forEach((word) => {
        word.userData.texture.dispose();
        word.userData.geometry.dispose();
      });
      renderer.dispose();
    },
  };
}

export function resolvePlate(img, canvas) {
  if (!img || !canvas || reducedMotion() || !finePointer()) {
    if (canvas) canvas.hidden = true;
    return Promise.resolve();
  }

  const run = () => new Promise((resolve) => {
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    } catch (err) {
      canvas.hidden = true;
      resolve();
      return;
    }

    const texture = new THREE.Texture(img);
    texture.needsUpdate = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    const uniforms = {
      uShot: { value: texture },
      uProgress: { value: 0 },
      uTime: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: PLANE_VERT,
      fragmentShader: RESOLVE_FRAG,
    });
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));

    const width = img.clientWidth || 1200;
    const height = img.clientHeight || 675;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    canvas.hidden = false;

    const start = performance.now();
    let raf = 0;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / 900);
      uniforms.uProgress.value = p;
      uniforms.uTime.value = (now - start) / 1000;
      renderer.render(scene, camera);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        cancelAnimationFrame(raf);
        canvas.hidden = true;
        canvas.style.display = 'none';
        texture.dispose();
        material.dispose();
        renderer.dispose();
        resolve();
      }
    };
    raf = requestAnimationFrame(tick);
  });

  if (img.complete && img.naturalWidth) return run();
  return new Promise((resolve) => {
    img.addEventListener('load', () => { run().then(resolve); }, { once: true });
    img.addEventListener('error', () => { canvas.hidden = true; resolve(); }, { once: true });
  });
}
