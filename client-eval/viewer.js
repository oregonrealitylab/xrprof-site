// xrprof client eval: the 3D viewer. Shows one model (optionally playing an animation clip),
// lets the reviewer orbit and zoom, and places comment orbs that stay stuck to the skin as it moves.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createOcean } from './ocean.js?v=1';

const buffers = new Map(); // model id -> Promise<ArrayBuffer>, so moving between tasks does not download again

// Download a model once, reporting progress as a fraction.
export function fetchModel(url, token, id, onProgress) {
  if (!buffers.has(id)) {
    const job = (async () => {
      const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error(r.status === 404 ? 'That model is no longer here.' : 'The model could not be loaded.');
      const total = +r.headers.get('Content-Length') || 0;
      if (!r.body || !total) return r.arrayBuffer();
      const reader = r.body.getReader(), out = new Uint8Array(total);
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (got + value.length > total) return new Blob([out.subarray(0, got), value]).arrayBuffer(); // length was wrong; fall back
        out.set(value, got); got += value.length;
        if (onProgress) onProgress(got / total);
      }
      return out.buffer;
    })();
    job.catch(() => buffers.delete(id));
    buffers.set(id, job);
  }
  return buffers.get(id);
}
export function rememberModel(id, buffer) { buffers.set(id, Promise.resolve(buffer)); }

// The animation clips inside a .glb, as { name, duration }.
export async function readClips(buffer) {
  const gltf = await new GLTFLoader().parseAsync(buffer.slice(0), '');
  const clips = gltf.animations.map((a) => ({ name: a.name, duration: a.duration }));
  gltf.scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); for (const m of [].concat(o.material)) { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); } } });
  return clips;
}

const BACKGROUNDS = { dark: 0x141a1f, sea: 0x1b4a61, light: 0xd3dbe1 };
const ORB = { open: ['#ffd27a', '#ff9d1a'], resolved: ['#9be7c9', '#2f9f79'], pending: ['#ffffff', '#9fd4ff'] };

function orbTexture(kind, label) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), [core, glow] = ORB[kind];
  const halo = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  halo.addColorStop(0, glow + 'cc'); halo.addColorStop(0.35, glow + '66'); halo.addColorStop(1, glow + '00');
  g.fillStyle = halo; g.fillRect(0, 0, 128, 128);
  const ball = g.createRadialGradient(56, 54, 2, 64, 64, 24);
  ball.addColorStop(0, '#ffffff'); ball.addColorStop(0.45, core); ball.addColorStop(1, glow);
  g.fillStyle = ball; g.beginPath(); g.arc(64, 64, 23, 0, Math.PI * 2); g.fill();
  g.lineWidth = 3; g.strokeStyle = 'rgba(12,15,13,.85)'; g.stroke();
  if (label) {
    g.fillStyle = '#0c0f0d'; g.font = '700 ' + (String(label).length > 2 ? 22 : 28) + 'px "IBM Plex Mono", monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(label), 64, 66);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function createViewer({ host, buffer, clips = [], onSpot, onOrb, onTick }) {
  const gltf = await new GLTFLoader().parseAsync(buffer.slice(0), '');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const canvas = renderer.domElement;
  canvas.className = 'stage'; canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D model. Drag to rotate, scroll or pinch to zoom, double-click a spot to comment.');
  host.append(canvas);

  const scene = new THREE.Scene();
  const flat = new THREE.Color(BACKGROUNDS.dark);
  scene.background = flat;
  // Even, daylight-like lighting so skin colours read true from every side.
  const hemi = new THREE.HemisphereLight(0xeaf2f8, 0x5c6870, 1.9); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.0); sun.position.set(0.5, 1, 0.6); scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdfe8f0, 0.7); fill.position.set(-0.6, -0.4, -0.7); scene.add(fill);

  const model = gltf.scene; scene.add(model);
  const meshes = [];
  model.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.userData.own = o.material; meshes.push(o); } });
  const plain = new THREE.MeshStandardMaterial({ color: 0x9aa4ab, roughness: 0.7, metalness: 0 });

  // Animation
  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map();
  for (const a of gltf.animations) actions.set(a.name, mixer.clipAction(a));
  const state = { clip: '', time: 0, duration: 0, playing: false, speed: 1 };
  let action = null;
  function setClip(name, keepTime) {
    const next = actions.get(name) || null;
    if (action && action !== next) action.stop();
    action = next;
    state.clip = next ? name : ''; state.duration = next ? next.getClip().duration : 0;
    if (!next) { state.playing = false; state.time = 0; mixer.stopAllAction(); return; }
    next.reset().setLoop(THREE.LoopRepeat, Infinity).play();
    next.paused = !state.playing; next.timeScale = state.speed;
    seek(keepTime ? Math.min(state.time, state.duration) : 0);
  }
  function seek(t) {
    if (!action) return;
    state.time = Math.max(0, Math.min(state.duration, t));
    action.time = state.time >= state.duration ? Math.max(0, state.duration - 1e-4) : state.time;
    mixer.update(0);
  }
  function play() { if (action) { state.playing = true; action.paused = false; } }
  function pause() { state.playing = false; if (action) action.paused = true; }
  function setSpeed(s) { state.speed = s; if (action) action.timeScale = s; }

  // Camera, framed on the model
  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000); camera.layers.enable(1);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.09; controls.zoomToCursor = true; controls.screenSpacePanning = true;
  const box = new THREE.Box3(), centre = new THREE.Vector3(), tmpBox = new THREE.Box3();
  let radius = 1;
  function measure() {
    scene.updateMatrixWorld(true); box.makeEmpty();
    for (const m of meshes) { m.computeBoundingBox(); box.union(tmpBox.copy(m.boundingBox).applyMatrix4(m.matrixWorld)); }
    box.getCenter(centre); radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-3);
  }
  function resetView() {
    // Start side-on and slightly above, close enough that a long model fills most of the width.
    const d = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.aspect < 1.2 ? 0.95 / Math.min(camera.aspect, 1) : 0.88);
    camera.position.copy(centre).add(new THREE.Vector3(0.42, 0.22, 0.88).normalize().multiplyScalar(d));
    camera.near = radius / 200; camera.far = radius * 40; camera.updateProjectionMatrix();
    controls.target.copy(centre); controls.minDistance = radius * 0.03; controls.maxDistance = radius * 8; controls.update();
  }

  if (clips.length) setClip(clips[0].name);
  measure();
  // Optional underwater setting (off until chosen)
  const ocean = createOcean({ scene, camera, renderer, lights: { hemi, sun, fill }, bounds: () => ({ centre: centre.clone(), radius }),
    materials: [...new Set(meshes.flatMap((m) => [].concat(m.userData.own))), plain] });

  // Comment orbs
  const orbs = new Map(); // thread id -> { sprite, mesh, tri, w, at, kind, label }
  let selected = null, pending = null;
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), vP = new THREE.Vector3();
  function resolveAnchor(anchor, live) {
    const at = new THREE.Vector3().fromArray(anchor.at);
    // A pin rides on its triangle of the mesh. That still holds after the model file is replaced, as long as the
    // replacement has the same mesh (same name and vertex count), which is the case for a re-export with new
    // textures or animation. Only a different mesh leaves the pin at the place it was first put.
    if (!anchor.tri || !anchor.w) return { at };
    const [i, name] = [parseInt(anchor.mesh, 10), String(anchor.mesh).replace(/^\d+:/, '')];
    const mesh = (meshes[i] && meshes[i].name === name && meshes[i]) || meshes.find((m) => m.name === name);
    const count = mesh ? mesh.geometry.attributes.position.count : 0;
    if (!mesh || anchor.tri.some((n) => n >= count)) return { at };
    if (!live && anchor.n && anchor.n !== count) return { at };
    return { at, mesh, tri: anchor.tri, w: anchor.w };
  }
  function place(o, out) {
    if (!o.mesh) return out.copy(o.at);
    o.mesh.getVertexPosition(o.tri[0], vA); o.mesh.getVertexPosition(o.tri[1], vB); o.mesh.getVertexPosition(o.tri[2], vC);
    out.set(0, 0, 0).addScaledVector(vA, o.w[0]).addScaledVector(vB, o.w[1]).addScaledVector(vC, o.w[2]);
    return o.mesh.localToWorld(out);
  }
  function makeSprite(kind, label) {
    const mat = new THREE.SpriteMaterial({ fog: false, map: orbTexture(kind, label), transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
    const s = new THREE.Sprite(mat); s.renderOrder = 10; s.layers.set(1); scene.add(s);   // pins live on their own layer so they are drawn sharp, after any depth of field
    return s;
  }
  function dropSprite(s) { scene.remove(s); s.material.map.dispose(); s.material.dispose(); }
  // threads: [{ id, anchor, live, resolved, label }]
  function setThreads(list) {
    const keep = new Set(list.map((t) => t.id));
    for (const [id, o] of orbs) if (!keep.has(id)) { dropSprite(o.sprite); orbs.delete(id); }
    for (const t of list) {
      const kind = t.resolved ? 'resolved' : 'open', old = orbs.get(t.id);
      if (old && old.kind === kind && old.label === t.label) continue;
      if (old) dropSprite(old.sprite);
      orbs.set(t.id, { ...resolveAnchor(t.anchor, t.live), kind, label: t.label, sprite: makeSprite(kind, t.label) });
    }
  }
  function setPending(anchor) {
    if (pending) { dropSprite(pending.sprite); pending = null; }
    if (anchor) pending = { ...resolveAnchor(anchor, true), sprite: makeSprite('pending', '+') };
  }

  // Picking
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function toNdc(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    return r;
  }
  function orbAt(e) {
    const r = toNdc(e);
    let best = null, bestD = 22;
    for (const [id, o] of orbs) {
      vP.copy(o.sprite.position).project(camera);
      if (vP.z > 1) continue;
      const d = Math.hypot((vP.x - ndc.x) * r.width / 2, (vP.y - ndc.y) * r.height / 2);
      if (d < bestD) { bestD = d; best = id; }
    }
    return best;
  }
  function spotAt(e) {
    toNdc(e); scene.updateMatrixWorld(true);
    for (const m of meshes) m.computeBoundingSphere();
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit || !hit.face) return null;
    const b = hit.barycoord || new THREE.Vector3(1 / 3, 1 / 3, 1 / 3);
    return {
      // rel: the spot as fractions of the model's resting bounding box, so an export can say roughly where it is
      anchor: { mesh: meshes.indexOf(hit.object) + ':' + hit.object.name, tri: [hit.face.a, hit.face.b, hit.face.c], w: [b.x, b.y, b.z], at: hit.point.toArray(), n: hit.object.geometry.attributes.position.count,
        rel: ['x', 'y', 'z'].map((k) => (hit.point[k] - box.min[k]) / Math.max(box.max[k] - box.min[k], 1e-6)) },
      clip: state.clip, time: state.time,
    };
  }
  let down = null, lastTap = null;
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e) => {
    if (!down) return;
    const still = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 7 && performance.now() - down.t < 450;
    down = null;
    if (!still) return;
    const id = orbAt(e);
    if (id) { lastTap = null; onOrb && onOrb(id); return; }
    // Touch screens have no double-click: two quick taps on the same place count as one.
    if (e.pointerType !== 'mouse') {
      const now = performance.now();
      if (lastTap && now - lastTap.t < 520 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 32) { lastTap = null; spot(e); }
      else lastTap = { x: e.clientX, y: e.clientY, t: now };
    }
  };
  let lastSpot = 0; // a double-tap can also arrive as a browser double-click: act on it once
  function spot(e) { const now = performance.now(); if (now - lastSpot < 600) return; const s = spotAt(e); if (s && onSpot) { lastSpot = now; onSpot(s); } }
  const onDbl = (e) => { if (!orbAt(e)) spot(e); };
  const onMove = (e) => { if (e.pointerType === 'mouse' && !e.buttons) canvas.style.cursor = orbAt(e) ? 'pointer' : 'grab'; };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('dblclick', onDbl); canvas.addEventListener('pointermove', onMove);

  // Size
  function fit() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(fit); ro.observe(host);
  fit(); resetView();

  // Loop
  const clock = new THREE.Clock();
  let raf = 0, pulse = 0, lastSent = '';
  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (action && state.playing) { mixer.update(dt); state.time = action.time; }
    controls.update(); scene.updateMatrixWorld(true);
    pulse += dt;
    const beat = 1 + 0.08 * Math.sin(pulse * 3.2), unit = Math.max(1, 560 / (host.clientHeight || 560)); // keep orbs tappable on short screens
    for (const [id, o] of orbs) { place(o, o.sprite.position); o.sprite.scale.setScalar((id === selected ? 0.088 * beat : 0.06) * unit); o.sprite.material.opacity = selected && id !== selected ? 0.75 : 1; }
    if (pending) { place(pending, pending.sprite.position); pending.sprite.scale.setScalar(0.085 * beat * unit); }
    ocean.update(dt, state);
    if (!ocean.render(camera.position.distanceTo(controls.target))) renderer.render(scene, camera);
    const sent = state.clip + '|' + state.time.toFixed(2) + '|' + state.playing + '|' + state.speed;
    if (sent !== lastSent) { lastSent = sent; onTick && onTick(state); }
  }
  frame();

  return {
    state, canvas, clipNames: [...actions.keys()],
    setClip, seek, play, pause, setSpeed, resetView, setThreads, setPending,
    toggle() { state.playing ? pause() : play(); },
    step(frames) { pause(); seek(state.time + frames / 30); },
    select(id) { selected = id; },
    // Where the camera is, so the first-visit guide can tell when someone has turned or zoomed the model.
    viewState() { return { az: controls.getAzimuthalAngle(), pol: controls.getPolarAngle(), dist: camera.position.distanceTo(controls.target) }; },
    // Turn the camera to face a comment without changing the zoom much.
    lookAt(id) {
      const o = orbs.get(id); if (!o) return;
      const p = place(o, new THREE.Vector3()), dist = Math.min(camera.position.distanceTo(controls.target), radius * 2.2);
      const out = p.clone().sub(centre); if (out.lengthSq() < 1e-8) out.set(0, 0, 1);
      camera.position.copy(p).add(out.normalize().multiplyScalar(dist)); controls.target.copy(p); controls.update();
    },
    setBackground(mode) {
      const wet = mode === 'underwater';
      ocean.set(wet); scene.background = wet ? null : flat.set(BACKGROUNDS[mode] ?? BACKGROUNDS.dark);
    },
    setPlain(on) { for (const m of meshes) m.material = on ? plain : m.userData.own; },
    dispose() {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); ocean.dispose();
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('dblclick', onDbl); canvas.removeEventListener('pointermove', onMove);
      for (const o of orbs.values()) dropSprite(o.sprite);
      if (pending) dropSprite(pending.sprite);
      for (const m of meshes) { m.geometry.dispose(); for (const mat of [].concat(m.userData.own)) { for (const k in mat) if (mat[k] && mat[k].isTexture) mat[k].dispose(); mat.dispose(); } }
      plain.dispose(); renderer.dispose(); canvas.remove();
    },
  };
}
