// "Underwater" setting for the viewer: a look, not a physical simulation.
// Blue water that swallows distance, sunlight from above, caustic light rippling over upward-facing skin, shafts of
// light ("god rays"), drifting particles, a water surface the animal can break through, and depth of field.
// Everything is plain three.js with one extra full-screen pass for the depth of field. Turned off, the scene is
// exactly as it was.
import * as THREE from 'three';

const CAUSTIC_GLSL = /* glsl */`
float oceanCaustic(vec2 uv, float t) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0; vec2 i = p; float c = 1.0;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
  }
  c = 1.17 - pow(max(c / 4.0, 0.0), 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.6);
}
float oceanHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float oceanNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(oceanHash(i), oceanHash(i + vec2(1, 0)), f.x), mix(oceanHash(i + vec2(0, 1)), oceanHash(i + vec2(1, 1)), f.x), f.y); }`;

const WATER = { top: 0x4fb4d6, mid: 0x146089, deep: 0x04182b, fog: 0x10557c, skyHigh: 0x5d8fb8, skyLow: 0xb9cbd6 };

// Adds the water's effect to a standard material: below the surface a colour cast, caustic light and distance haze;
// at the waterline a band of foam; above it, plain daylight on wet skin. Strength 0 leaves the material untouched.
function soak(material, U) {
  if (material.userData.ocean) return;
  material.userData.ocean = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uOcean: U.uOcean, uOceanTime: U.uTime, uOceanCell: U.uCell, uOceanSurface: U.uSurface, uOceanFog: U.uFogColor, uOceanDensity: U.uDensity, uOceanAbove: U.uAbove });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOceanPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvOceanPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOceanPos;\nuniform float uOcean, uOceanTime, uOceanCell, uOceanSurface, uOceanDensity, uOceanAbove; uniform vec3 uOceanFog;\n' + CAUSTIC_GLSL)
      .replace('#include <opaque_fragment>', /* glsl */`
        if (uOcean > 0.0) {
          float oceanBand = uOceanCell * 0.10;
          float oceanRag = (oceanNoise(vOceanPos.xz / oceanBand * 0.7 + uOceanTime * 0.6) - 0.5) * oceanBand * 1.6;   // an uneven waterline
          float oceanBelow = uOceanSurface + oceanRag - vOceanPos.y;                    // + under water, - in the air
          float oceanWet = smoothstep(-oceanBand * 0.25, oceanBand * 0.25, oceanBelow);
          vec3 oceanN = inverseTransformDirection(normal, viewMatrix);
          float oceanUp = smoothstep(-0.25, 0.55, oceanN.y);                            // sunlight only reaches skin that faces up
          vec2 oceanUv = vOceanPos.xz / uOceanCell + vec2(0.03, 0.017) * uOceanTime;
          float oceanC = oceanCaustic(oceanUv, uOceanTime * 0.55) * 0.65 + oceanCaustic(oceanUv * 1.9 + 3.1, uOceanTime * 0.4) * 0.35;
          float oceanDeep = clamp(oceanBelow / (uOceanCell * 14.0), 0.0, 1.0);          // caustics fade with depth below the surface
          vec3 oceanLit = outgoingLight * vec3(0.56, 0.86, 1.0);                         // water absorbs red first
          oceanLit += diffuseColor.rgb * vec3(0.70, 0.95, 1.0) * oceanC * oceanUp * (1.0 - 0.8 * oceanDeep) * 0.95;
          float oceanDist = length(vViewPosition) * mix(1.0, 0.30, uOceanAbove) + max(oceanBelow, 0.0) * 0.9 * uOceanAbove;   // seen from the air, haze grows with depth
          oceanLit = mix(oceanLit, uOceanFog, 1.0 - exp(-uOceanDensity * uOceanDensity * oceanDist * oceanDist));
          vec3 oceanDry = outgoingLight * 1.12 + vec3(0.05) * pow(max(oceanN.y, 0.0), 6.0);                                  // wet skin in daylight
          outgoingLight = mix(outgoingLight, mix(oceanDry, oceanLit, oceanWet), uOcean);
          float oceanF = oceanBelow / (oceanBand * 0.55);
          float oceanFoam = exp(-oceanF * oceanF) * (0.55 + 0.45 * oceanNoise(vOceanPos.xz / oceanBand * 2.3 - uOceanTime));
          outgoingLight = mix(outgoingLight, vec3(0.93, 0.97, 0.98), 0.85 * oceanFoam * uOcean);
        }
        #include <opaque_fragment>`);
  };
  material.needsUpdate = true;
}

// How far the water surface sits above the middle of the animal, as a fraction of the animal's size, for each moment
// of a clip. Feeding lunges come up from depth, break the surface for the gulp, lie at the surface while coasting,
// then sink back. Anything else stays at depth. (The animations themselves stay in place; the water moves instead,
// so the animal stays in the middle of the review window.)
const DEEP = 1.15;
const ease = (t, a, b) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
export function surfaceFor(clip, time, duration) {
  if (!clip || !/lunge|feed|breach/i.test(clip) || !(duration > 0)) return DEEP;
  const t = time * 13 / duration;                                    // the feeding clips are timed on a 13 s pattern
  // A feeding blue whale is far too heavy to leap clear. It comes up until about half of its mouth is out of the
  // water for the gulp, then sinks again as the mouth closes, and is under the surface before it turns upright.
  // Levels measured on the blue whale clips: half the mouth is out at 0.21 when rolled on its side. Upright, 0.12 keeps the raised upper jaw from standing tall.
  const gulp = /side|roll/i.test(clip) ? 0.21 : 0.12, under = 0.50;
  const rise = ease(t, 0.5, 3.6), dip = ease(t, 6.3, 8.4), sink = ease(t, 8.4, 12.6);
  return (DEEP + (gulp - DEEP) * rise) * (1 - dip) * (1 - sink) + (under * dip) * (1 - sink) + DEEP * sink;
}

export function createOcean({ scene, camera, renderer, materials, lights, bounds }) {
  const { centre, radius } = bounds();
  const still = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
  const U = {
    uOcean: { value: 0 }, uTime: { value: 0 }, uCell: { value: radius * 0.2 }, uSurface: { value: centre.y + radius * DEEP }, uAbove: { value: 0 },
    uFogColor: { value: new THREE.Color(WATER.fog) }, uDensity: { value: 0.15 / radius }, uCentre: { value: centre.clone() }, uRadius: { value: radius }, uBreach: { value: 0 },
  };
  for (const m of materials) soak(m, U);
  const group = new THREE.Group(); group.visible = false; scene.add(group);

  // What lies beyond everything else: water in every direction when the camera is under the surface, sky when above.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { uTime: U.uTime, uAbove: U.uAbove, uTop: { value: new THREE.Color(WATER.top) }, uMid: { value: new THREE.Color(WATER.mid) }, uDeep: { value: new THREE.Color(WATER.deep) },
      uSkyHigh: { value: new THREE.Color(WATER.skyHigh) }, uSkyLow: { value: new THREE.Color(WATER.skyLow) } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      varying vec3 vDir; uniform float uTime, uAbove; uniform vec3 uTop, uMid, uDeep, uSkyHigh, uSkyLow;
      void main() {
        vec3 d = normalize(vDir); vec3 col;
        if (uAbove > 0.5) col = d.y > 0.0 ? mix(uSkyLow, uSkyHigh, pow(max(d.y, 0.0), 0.6)) : mix(uSkyLow * 0.55, uMid, smoothstep(0.0, -0.25, d.y));
        else { col = mix(uMid, uDeep, smoothstep(0.0, -0.85, d.y)); col = mix(col, uTop, smoothstep(0.0, 0.95, d.y)); }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -10; sky.frustumCulled = false; group.add(sky);

  // The water surface: bright rippling underside with a clear "window" straight overhead; from the air, dark water
  // that mirrors the sky at grazing angles. Foam gathers where the animal breaks through.
  const surface = new THREE.Mesh(new THREE.CircleGeometry(radius * 60, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: U.uTime, uAbove: U.uAbove, uCell: U.uCell, uCentre: U.uCentre, uRadius: U.uRadius, uBreach: U.uBreach, uFog: U.uFogColor, uDensity: U.uDensity,
      uSkyLow: { value: new THREE.Color(WATER.skyLow) }, uSkyHigh: { value: new THREE.Color(WATER.skyHigh) } },
    vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`
      varying vec3 vW; uniform float uTime, uAbove, uCell, uRadius, uBreach, uDensity; uniform vec3 uCentre, uFog, uSkyLow, uSkyHigh;
      ${CAUSTIC_GLSL}
      void main() {
        vec3 toCam = cameraPosition - vW; float dist = length(toCam); vec3 V = toCam / dist;
        vec2 uv = vW.xz / (uCell * 2.2);
        float rip = oceanCaustic(uv + vec2(0.02, 0.013) * uTime, uTime * 0.5);
        vec3 col; float alpha;
        if (uAbove > 0.5) {
          float fres = pow(1.0 - max(V.y, 0.0), 3.0);
          col = mix(vec3(0.02, 0.17, 0.27), mix(uSkyLow, uSkyHigh, 0.35), 0.06 + 0.84 * fres) + vec3(0.9) * rip * 0.10 * (0.25 + fres);
          alpha = mix(0.30, 0.97, fres);
          float far = dist / (uRadius * 30.0); col = mix(col, uSkyLow * 0.8, 1.0 - exp(-far * far));                 // fades into the horizon
        } else {
          float window = smoothstep(0.50, 0.78, -V.y);                                                    // light only comes straight down through the surface
          col = mix(vec3(0.03, 0.20, 0.30), vec3(0.40, 0.74, 0.88), window) + vec3(0.55, 0.80, 0.85) * rip * (0.12 + 0.5 * window);
          alpha = 0.90;
          col = mix(col, uFog, 1.0 - exp(-uDensity * uDensity * dist * dist));
        }
        vec2 q = (vW.xz - uCentre.xz) / uRadius;                                                           // churned water around the animal
        float churn = smoothstep(0.75, 0.12, length(q * vec2(1.0, 1.9))) * uBreach;
        float foam = churn * smoothstep(0.35, 0.85, oceanNoise(vW.xz / uCell * 3.1 + uTime * 0.35) * 0.6 + oceanNoise(vW.xz / uCell * 9.0 - uTime * 0.5) * 0.5 + churn * 0.25);
        col = mix(col, vec3(0.92, 0.96, 0.97), 0.85 * foam); alpha = max(alpha, foam);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }`,
  }));
  surface.renderOrder = 4; surface.frustumCulled = false; group.add(surface);

  // Shafts of light slanting down from the surface. Each is a long strip that always turns its face to the camera.
  const rays = [];
  const rayGeo = new THREE.PlaneGeometry(1, 1, 1, 12);
  const axis = new THREE.Vector3(0.20, -1, 0.10).normalize();
  const rand = (() => { let s = 20261231; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  for (let i = 0; i < 16; i++) {
    const a = rand() * Math.PI * 2, r = radius * (0.25 + 3.0 * Math.sqrt(rand()));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: {
        uTime: U.uTime, uAbove: U.uAbove, uSeed: { value: rand() * 100 }, uAxis: { value: axis }, uLen: { value: radius * (4.2 + 2.0 * rand()) },
        uBase: { value: new THREE.Vector3(centre.x + Math.cos(a) * r, 0, centre.z + Math.sin(a) * r) },
        uWidth: { value: radius * (0.22 + 0.55 * rand()) }, uGain: { value: 0.10 + 0.10 * rand() },
      },
      vertexShader: /* glsl */`
        uniform vec3 uBase; uniform vec3 uAxis; uniform float uLen; uniform float uWidth; varying vec2 vUv;
        void main() {
          vUv = uv; float along = 1.0 - uv.y;                                       // 0 at the surface, 1 at the bottom of the shaft
          vec3 c = uBase + uAxis * along * uLen;
          vec3 side = cross(uAxis, normalize(cameraPosition - c)); side = side / max(length(side), 1e-4);
          vec3 wp = c + side * (uv.x - 0.5) * uWidth * (0.55 + 0.9 * along);        // shafts spread as they go down
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float uTime, uSeed, uGain, uAbove; varying vec2 vUv;
        float h(float x) { return fract(sin(x * 127.1 + uSeed) * 43758.5453); }
        float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h(i), h(i + 1.0), f); }
        void main() {
          float along = clamp(1.0 - vUv.y, 0.0, 1.0);
          float across = pow(clamp(sin(3.14159265 * clamp(vUv.x, 0.0, 1.0)), 0.0, 1.0), 1.6);
          float streak = 0.45 + 0.55 * n1(vUv.x * 7.0 + uSeed) * n1(vUv.x * 19.0 - uTime * 0.07);     // finer beams inside the shaft
          float fade = smoothstep(0.0, 0.10, along) * pow(clamp(1.0 - along, 0.0, 1.0), 1.35);                          // strongest near the surface, gone at depth
          float flicker = 0.62 + 0.38 * sin(uTime * (0.35 + 0.3 * h(3.0)) + uSeed + along * 2.5);
          float beam = across * streak * fade * flicker * uGain * (1.0 - 0.8 * uAbove);
          gl_FragColor = vec4(vec3(0.50, 0.82, 0.95) * clamp(beam, 0.0, 1.0), 1.0);
        }`,
    });
    const ray = new THREE.Mesh(rayGeo, mat); ray.frustumCulled = false; ray.renderOrder = 5; group.add(ray); rays.push(ray);
  }

  // Drifting particles ("marine snow") give the water depth and make movement readable. None above the surface.
  const COUNT = 520, span = radius * 3.2;
  const pos = new Float32Array(COUNT * 3), drift = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = (rand() * 2 - 1) * span + [centre.x, centre.y, centre.z][k];
    drift[i * 3] = (rand() - 0.5) * 0.02; drift[i * 3 + 1] = -(0.006 + rand() * 0.014); drift[i * 3 + 2] = (rand() - 0.5) * 0.02;
  }
  const snowGeo = new THREE.BufferGeometry(); snowGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  const g = dot.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.4, 'rgba(255,255,255,.45)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const dotTex = new THREE.CanvasTexture(dot);
  const waterline = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ map: dotTex, color: 0xcfeeff, size: radius * 0.016, sizeAttenuation: true, transparent: true, opacity: 0.55,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false, clippingPlanes: [waterline] }));
  snow.frustumCulled = false; group.add(snow);

  // Depth of field: the scene is drawn to an off-screen image with its depth, then one pass softens whatever lies
  // in front of or behind the point the camera is turning about. Pins are drawn afterwards, so they stay sharp.
  let dof = null;
  try {
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4) });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tColor: { value: target.texture }, tDepth: { value: target.depthTexture }, uNear: { value: 0.1 }, uFar: { value: 100 }, uFocus: { value: 10 }, uRange: { value: 1 }, uMaxPx: { value: 8 }, uTexel: { value: new THREE.Vector2(1, 1) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        #include <packing>
        varying vec2 vUv; uniform sampler2D tColor, tDepth; uniform float uNear, uFar, uFocus, uRange, uMaxPx; uniform vec2 uTexel;
        float eyeDepth(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar); }
        float blurOf(float z) { return clamp((abs(z - uFocus) - uRange) / (uRange * 3.5), 0.0, 1.0); }
        void main() {
          float z0 = eyeDepth(vUv), c0 = blurOf(z0);
          vec3 acc = clamp(texture2D(tColor, vUv).rgb, 0.0, 64.0); float wsum = 1.0;
          for (int i = 1; i <= 22; i++) {                                              // taps on a golden-angle spiral
            float fi = float(i), r = sqrt(fi / 22.0), a = fi * 2.39996323;
            vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uMaxPx * uTexel * c0;
            float zs = eyeDepth(uv), w = zs >= z0 - uRange * 0.25 ? 1.0 : blurOf(zs);     // sharp things in front do not smear onto what is behind them
            acc += clamp(texture2D(tColor, uv).rgb, 0.0, 64.0) * w; wsum += w;
          }
          gl_FragColor = vec4(acc / wsum, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    quad.frustumCulled = false;
    const quadScene = new THREE.Scene(); quadScene.add(quad);
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    dof = { target, quad, quadScene, quadCam, size: new THREE.Vector2() };
  } catch { dof = null; }

  const dry = { hemiSky: lights.hemi.color.clone(), hemiGround: lights.hemi.groundColor.clone(), hemiI: lights.hemi.intensity, sunC: lights.sun.color.clone(), sunI: lights.sun.intensity, sunP: lights.sun.position.clone(), fillC: lights.fill.color.clone(), fillI: lights.fill.intensity };
  let on = false, level = DEEP, slow = 0, last = 0, frames = 0;

  return {
    get on() { return on; },
    set(value) {
      on = !!value; last = 0; group.visible = on; U.uOcean.value = on ? 1 : 0; renderer.localClippingEnabled = on;
      if (on) {
        lights.hemi.color.set(0x9bd6ee); lights.hemi.groundColor.set(0x0a3550); lights.hemi.intensity = 1.55;
        lights.sun.color.set(0xdaf5ff); lights.sun.intensity = 2.3; lights.sun.position.set(-axis.x, -axis.y, -axis.z);
        lights.fill.color.set(0x2c6f90); lights.fill.intensity = 0.55;
      } else {
        lights.hemi.color.copy(dry.hemiSky); lights.hemi.groundColor.copy(dry.hemiGround); lights.hemi.intensity = dry.hemiI;
        lights.sun.color.copy(dry.sunC); lights.sun.intensity = dry.sunI; lights.sun.position.copy(dry.sunP);
        lights.fill.color.copy(dry.fillC); lights.fill.intensity = dry.fillI;
      }
    },
    // clip state from the viewer decides where the water surface is
    update(dt, state) {
      if (!on) return;
      if (!still) U.uTime.value += dt;
      const want = surfaceFor(state && state.clip, state ? state.time : 0, state ? state.duration : 0);
      const moved = want - level; level = want;
      const y = centre.y + radius * level;
      U.uSurface.value = y; surface.position.y = y; waterline.constant = y;
      U.uAbove.value = camera.position.y > y ? 1 : 0;
      U.uBreach.value = 1 - ease(level, 0.22, 0.60);
      for (const r of rays) r.material.uniforms.uBase.value.y = y;
      sky.position.copy(camera.position); sky.scale.setScalar(camera.far * 0.9);
      if (still) return;
      // particles drift; when the water level moves they are carried with it, which reads as the animal rising or sinking
      const lo = [centre.x - span, centre.y - span, centre.z - span], size = span * 2, step = dt * radius, carry = moved * radius;
      for (let i = 0; i < COUNT * 3; i++) {
        const k = i % 3; let v = pos[i] + drift[i] * step + (k === 1 ? carry : 0);
        if (v < lo[k]) v += size; else if (v > lo[k] + size) v -= size;
        pos[i] = v;
      }
      snowGeo.attributes.position.needsUpdate = true;
    },
    // Draws the frame with depth of field. focus = distance to the point in focus. Returns false if it cannot,
    // so the caller draws normally. Layer 0 holds the scene, layer 1 the pins.
    render(focus) {
      if (!on || !dof) return false;
      // On a device that cannot keep up, give up the depth of field and keep the rest.
      const now = performance.now(); if (last) { slow += now - last; frames++; } last = now;
      if (frames === 40) { if (slow / frames > 50 && !globalThis.CE_KEEP_DOF) { dof.target.dispose(); dof = null; return false; } slow = 0; frames = 0; }
      renderer.getDrawingBufferSize(dof.size);
      if (dof.target.width !== dof.size.x || dof.target.height !== dof.size.y) dof.target.setSize(dof.size.x, dof.size.y);
      const u = dof.quad.material.uniforms;
      u.uNear.value = camera.near; u.uFar.value = camera.far; u.uFocus.value = focus; u.uRange.value = radius * 0.42;
      u.uTexel.value.set(1 / dof.size.x, 1 / dof.size.y); u.uMaxPx.value = Math.max(4, dof.size.y / 110);
      const layers = camera.layers.mask, auto = renderer.autoClear;
      camera.layers.set(0); renderer.setRenderTarget(dof.target); renderer.render(scene, camera);
      renderer.setRenderTarget(null); renderer.render(dof.quadScene, dof.quadCam);
      renderer.autoClear = false; renderer.clearDepth(); camera.layers.set(1); renderer.render(scene, camera);
      renderer.autoClear = auto; camera.layers.mask = layers;
      return true;
    },
    dispose() {
      scene.remove(group); renderer.localClippingEnabled = false;
      sky.geometry.dispose(); sky.material.dispose(); surface.geometry.dispose(); surface.material.dispose(); rayGeo.dispose(); for (const r of rays) r.material.dispose();
      snowGeo.dispose(); snow.material.dispose(); dotTex.dispose();
      if (dof) { dof.target.depthTexture.dispose(); dof.target.dispose(); dof.quad.geometry.dispose(); dof.quad.material.dispose(); }
    },
  };
}
