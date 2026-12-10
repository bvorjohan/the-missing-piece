import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { CONFIG } from "./config";
import "./style.css";

// ---------- constants ----------
const CUBE = 0.78; // cube edge, spacing is 1
const ORANGE = new THREE.Color("#f88b07");
const WARM = new THREE.Color(0.62, 0.52, 0.42);
const WAVE_SPEED = 5; // cells per second at the default size
const SNAP_DISTANCE = 1.5; // release closer than this and it fits
const SIZES = [2, 5, 9]; // lattice half-extents: 5^3, 11^3, 19^3
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- renderer ----------
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false; // the composer renders several passes per frame; reset by hand to count them all

const scene = new THREE.Scene();
scene.background = new THREE.Color("#0b0b0d");
scene.fog = new THREE.Fog("#0b0b0d", 14, 30);

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.7, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------- lights ----------
scene.add(new THREE.AmbientLight("#9aa3b5", 0.55));
const key = new THREE.DirectionalLight("#ffffff", 2.2);
key.position.set(4, 7, 8);
scene.add(key);
const rim = new THREE.DirectionalLight("#6f86ff", 0.9);
rim.position.set(-6, -2, -5);
scene.add(rim);
const gapLight = new THREE.PointLight(ORANGE, 0, 0, 2);

// ---------- lattice (colour is computed on the GPU) ----------
const group = new THREE.Group();
scene.add(group);
group.add(gapLight);

// Shared uniforms: the frame loop only touches these. No per-instance colour writes.
const uniforms = {
  uPull: { value: 0 }, // 0..1, how close the piece is to the gap
  uSolved: { value: 0 },
  uWave: { value: 0 }, // wave radius in cells
  uSpan: { value: 13 }, // radius at which the wave has faded out
  uOrange: { value: ORANGE },
  uWarm: { value: WARM },
};

const latticeMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.42, metalness: 0.12 });
latticeMat.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float aGapDist;\nvarying float vGapDist;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGapDist = aGapDist;");
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
      varying float vGapDist;
      uniform float uPull, uSolved, uWave, uSpan;
      uniform vec3 uOrange, uWarm;`,
    )
    .replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      // lean toward orange as the piece approaches the gap
      float nearGap = uPull * exp(-vGapDist * 0.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, uOrange, nearGap * 0.5);
      if (uSolved > 0.5) {
        // cubes the wave has passed settle to a warm tone; the front glows
        float lit = 1.0 - smoothstep(uWave - 0.9, uWave, vGapDist);
        diffuseColor.rgb = mix(diffuseColor.rgb, uWarm, lit * 0.8);
        float d = vGapDist - uWave;
        float glow = exp(-(d * d) / 0.45) * max(0.0, 1.0 - uWave / uSpan);
        diffuseColor.rgb += uOrange * glow * 2.4;
      }`,
    );
};

const GAP_CELL = new THREE.Vector3(1, -1, 2); // the missing cell, on the front face
let half = SIZES[0];
let lattice: THREE.InstancedMesh | null = null;
let instanceCount = 0;

// outline hint where the piece belongs
const ghost = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(0.94, 0.94, 0.94)),
  new THREE.LineBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.4 }),
);
group.add(ghost);

function buildLattice(h: number) {
  if (lattice) {
    group.remove(lattice);
    lattice.geometry.dispose();
    lattice.dispose();
  }
  half = h;
  GAP_CELL.set(1, -1, h);

  const positions: THREE.Vector3[] = [];
  for (let x = -h; x <= h; x++)
    for (let y = -h; y <= h; y++)
      for (let z = -h; z <= h; z++) {
        const corner = Math.abs(x) === h && Math.abs(y) === h && Math.abs(z) === h;
        if (corner) continue; // soften the silhouette
        if (x === GAP_CELL.x && y === GAP_CELL.y && z === GAP_CELL.z) continue;
        positions.push(new THREE.Vector3(x, y, z));
      }

  const geo = new RoundedBoxGeometry(CUBE, CUBE, CUBE, 3, 0.08);
  const gapDist = new Float32Array(positions.length);
  const mesh = new THREE.InstancedMesh(geo, latticeMat, positions.length);
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  positions.forEach((p, i) => {
    m.makeTranslation(p.x, p.y, p.z);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, color.setHSL(0.62, 0.1, 0.15 + rand() * 0.07));
    gapDist[i] = p.distanceTo(GAP_CELL);
  });
  geo.setAttribute("aGapDist", new THREE.InstancedBufferAttribute(gapDist, 1));
  group.add(mesh);
  lattice = mesh;
  instanceCount = positions.length;

  uniforms.uSpan.value = 6.5 * h;
  ghost.position.copy(GAP_CELL);
  gapLight.position.copy(GAP_CELL).add(new THREE.Vector3(0, 0, 1.2));
  if (phase === "solved") piece.position.copy(GAP_CELL);
}

// ---------- the piece ----------
const pieceGeo = new RoundedBoxGeometry(CUBE, CUBE, CUBE, 3, 0.08);
const pieceMat = new THREE.MeshStandardMaterial({
  color: ORANGE,
  emissive: ORANGE,
  emissiveIntensity: 0.55,
  roughness: 0.35,
  metalness: 0.1,
});
const piece = new THREE.Mesh(pieceGeo, pieceMat);
const hit = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 12), new THREE.MeshBasicMaterial({ visible: false }));
piece.add(hit);
scene.add(piece);

// ---------- state ----------
type Phase = "idle" | "dragging" | "snapping" | "solved";
let phase: Phase = "idle";
let time = 0;
let solvedAt = 0;
let pull = 0;
let flash = 0;
let shake = 0;
let solvedYaw = 0;
let swayYaw = 0;
let hasMoved = false;
const restPos = new THREE.Vector3();
const dragTarget = new THREE.Vector3();
const grabOffset = new THREE.Vector3();
const snapFromPos = new THREE.Vector3();
const snapFromQuat = new THREE.Quaternion();
let snapT = 0;
const pointer = new THREE.Vector2();
const parallax = new THREE.Vector2();

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const gapWorld = new THREE.Vector3();
const gapQuat = new THREE.Quaternion();
const spin = new THREE.Quaternion();
const spinAxis = new THREE.Vector3(0.4, 1, 0.2).normalize();

// ---------- layout ----------
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  camera.aspect = w / h;
  // keep the whole lattice in view, including on narrow screens
  const scale = (2 * half + 1) / 5;
  const camDist = (13 * scale) / Math.min(1, camera.aspect * 1.15);
  camera.position.set(0, 0.4, camDist);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  (scene.fog as THREE.Fog).near = camDist + 1 * scale;
  (scene.fog as THREE.Fog).far = camDist + 17 * scale;
  // park the piece off to the side, inside the view
  const side = Math.min(4.6, 2.1 + camera.aspect * 2.4) * scale;
  restPos.set(side, -2.4 * scale, 1.5);
  if (phase === "idle" && !hasMoved) piece.position.copy(restPos);
}
window.addEventListener("resize", resize);

// ---------- copy ----------
const copy = document.querySelector(".copy") as HTMLElement;
const lead = document.getElementById("lead") as HTMLElement;
const sub = document.getElementById("sub") as HTMLElement;
const cta = document.getElementById("cta") as HTMLAnchorElement;

lead.textContent = `There's a gap on ${CONFIG.teamName}.`;
sub.textContent = "Drag the orange piece into it, or press Space.";

function showSolvedCopy() {
  copy.classList.add("swap");
  window.setTimeout(() => {
    lead.textContent = `Fits. I'm ${CONFIG.name}.`;
    sub.textContent = CONFIG.tagline;
    copy.classList.remove("swap");
    if (CONFIG.cta.href) {
      cta.href = CONFIG.cta.href;
      cta.textContent = `${CONFIG.cta.label} \u2192`;
      cta.hidden = false;
      requestAnimationFrame(() => cta.classList.add("show"));
      cta.focus({ preventScroll: true });
    }
  }, 600);
}

// ---------- stats overlay ----------
const statsBtn = document.getElementById("statsBtn") as HTMLButtonElement;
const statsPanel = document.getElementById("stats") as HTMLElement;
const stressBtn = document.getElementById("stress") as HTMLButtonElement;
const el = (id: string) => document.getElementById(id) as HTMLElement;
const fpsEl = el("fps");
const btnFpsEl = el("btnFps");
const msEl = el("ms");
const callsEl = el("calls");
const instEl = el("inst");
let statsOpen = false;
let frameMs = 16.7;
let statsTimer = 0;
const fmt = new Intl.NumberFormat("en-US");

function toggleStats(force?: boolean) {
  statsOpen = force ?? !statsOpen;
  statsPanel.hidden = !statsOpen;
  statsBtn.setAttribute("aria-pressed", String(statsOpen));
}
function updateStressLabel() {
  const next = SIZES[(SIZES.indexOf(half) + 1) % SIZES.length];
  const n = (2 * next + 1) ** 3 - 9; // minus 8 corners and the gap
  stressBtn.textContent = next === SIZES[0] ? "Back to 116 cubes" : `Stress test: ${fmt.format(n)} cubes`;
}
statsBtn.addEventListener("click", () => toggleStats());
stressBtn.addEventListener("click", () => {
  buildLattice(SIZES[(SIZES.indexOf(half) + 1) % SIZES.length]);
  resize();
  updateStressLabel();
});

// ---------- interaction ----------
const raycaster = new THREE.Raycaster();
const dragPlane = new THREE.Plane();

function setPointer(e: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  parallax.set(pointer.x, pointer.y);
}

canvas.addEventListener("pointerdown", (e) => {
  if (phase !== "idle") return;
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  if (raycaster.intersectObject(hit, false).length === 0) return;
  phase = "dragging";
  hasMoved = true;
  canvas.setPointerCapture(e.pointerId);
  camera.getWorldDirection(tmpV);
  dragPlane.setFromNormalAndCoplanarPoint(tmpV, piece.position);
  const p = new THREE.Vector3();
  raycaster.ray.intersectPlane(dragPlane, p);
  grabOffset.copy(piece.position).sub(p);
  dragTarget.copy(piece.position);
  canvas.style.cursor = "grabbing";
});

canvas.addEventListener("pointermove", (e) => {
  setPointer(e);
  raycaster.setFromCamera(pointer, camera);
  if (phase === "dragging") {
    const p = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(dragPlane, p)) dragTarget.copy(p).add(grabOffset);
  } else if (phase === "idle") {
    canvas.style.cursor = raycaster.intersectObject(hit, false).length ? "grab" : "default";
  }
});

function release() {
  if (phase !== "dragging") return;
  canvas.style.cursor = "default";
  // the piece trails the pointer, so also count where the pointer wants it
  const d = Math.min(piece.position.distanceTo(gapWorld), dragTarget.distanceTo(gapWorld));
  if (d < SNAP_DISTANCE) {
    startSnap();
  } else {
    phase = "idle";
    restPos.copy(piece.position);
  }
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);

window.addEventListener("keydown", (e) => {
  if (e.key === "p" || e.key === "P") {
    toggleStats();
    return;
  }
  const onControl = (e.target as HTMLElement | null)?.closest("button, a");
  if ((e.key === " " || e.key === "Enter") && !onControl && (phase === "idle" || phase === "dragging")) {
    e.preventDefault();
    hasMoved = true;
    startSnap();
  }
});

function startSnap() {
  phase = "snapping";
  snapT = 0;
  snapFromPos.copy(piece.position);
  snapFromQuat.copy(piece.quaternion);
}

function finishSnap() {
  group.attach(piece);
  piece.position.copy(GAP_CELL);
  piece.quaternion.identity();
  piece.scale.setScalar(1);
  ghost.visible = false;
  phase = "solved";
  solvedAt = time;
  solvedYaw = group.rotation.y;
  flash = reduceMotion ? 0 : 1;
  shake = reduceMotion ? 0 : 1;
  showSolvedCopy();
}

// ---------- loop ----------
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

let last = performance.now();
function frame(now: number) {
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.05, rawDt);
  last = now;
  time += dt;
  frameMs += (rawDt * 1000 - frameMs) * 0.1;

  // group sway, then a full slow turn once solved
  if (phase === "solved") {
    solvedYaw += dt * (reduceMotion ? 0 : 0.28);
    group.rotation.y = solvedYaw;
    group.rotation.x += (0.18 - group.rotation.x) * (1 - Math.exp(-dt * 2));
  } else {
    const amp = reduceMotion ? 0 : 0.38;
    swayYaw = Math.sin(time * 0.4) * amp + parallax.x * 0.12;
    group.rotation.y += (swayYaw - group.rotation.y) * (1 - Math.exp(-dt * 4));
    const pitch = (reduceMotion ? 0 : Math.sin(time * 0.3) * 0.1) - 0.05 - parallax.y * 0.06;
    group.rotation.x += (pitch - group.rotation.x) * (1 - Math.exp(-dt * 4));
  }
  group.updateMatrixWorld(true);
  gapWorld.copy(GAP_CELL);
  group.localToWorld(gapWorld);
  group.getWorldQuaternion(gapQuat);

  // piece behaviour
  if (phase === "idle") {
    const bob = reduceMotion ? 0 : Math.sin(time * 1.6) * 0.12;
    tmpV.copy(restPos);
    tmpV.y += bob;
    piece.position.lerp(tmpV, 1 - Math.exp(-dt * 6));
    spin.setFromAxisAngle(spinAxis, reduceMotion ? 0 : dt * 0.6);
    piece.quaternion.premultiply(spin);
  } else if (phase === "dragging") {
    // magnet: near the gap, the target is pulled toward it
    const d = dragTarget.distanceTo(gapWorld);
    if (d < 1.6) dragTarget.lerp(gapWorld, (1 - d / 1.6) * 0.2);
    piece.position.lerp(dragTarget, 1 - Math.exp(-dt * 18));
    piece.quaternion.slerp(gapQuat, 1 - Math.exp(-dt * 6));
  } else if (phase === "snapping") {
    snapT = Math.min(1, snapT + dt / 0.28);
    const k = ease(snapT);
    piece.position.lerpVectors(snapFromPos, gapWorld, k);
    tmpQ.copy(snapFromQuat).slerp(gapQuat, k);
    piece.quaternion.copy(tmpQ);
    if (snapT >= 1) finishSnap();
  }

  // how much the lattice leans toward the piece
  const solved = phase === "solved";
  const reach = 7 * ((2 * half + 1) / 5);
  const target = solved ? 0 : Math.pow(Math.max(0, 1 - piece.position.distanceTo(gapWorld) / reach), 1.6);
  pull += (target - pull) * (1 - Math.exp(-dt * 6));

  // the whole colour effect is these few uniforms
  uniforms.uPull.value = pull;
  uniforms.uSolved.value = solved ? 1 : 0;
  uniforms.uWave.value = (time - solvedAt) * WAVE_SPEED * Math.max(1, half / 2);

  // light + ghost + piece glow
  flash = Math.max(0, flash - dt * 0.9);
  gapLight.intensity = pull * 14 + flash * 30;
  (ghost.material as THREE.LineBasicMaterial).opacity = 0.28 + 0.18 * Math.sin(time * 3) + pull * 0.4;
  pieceMat.emissiveIntensity = solved ? 0.35 + flash * 1.2 : 0.55 + pull * 0.5;

  // small camera kick on fit
  shake = Math.max(0, shake - dt * 3.5);
  const baseY = 0.4;
  camera.position.x = (Math.random() - 0.5) * 0.12 * shake;
  camera.position.y = baseY + (Math.random() - 0.5) * 0.12 * shake;

  renderer.info.reset();
  composer.render();

  statsTimer += dt;
  if (statsTimer > 0.25) {
    statsTimer = 0;
    const fps = String(Math.round(1000 / frameMs));
    btnFpsEl.textContent = `${fps} fps`;
    if (statsOpen) {
      fpsEl.textContent = fps;
      msEl.textContent = frameMs.toFixed(1);
      callsEl.textContent = String(renderer.info.render.calls);
      instEl.textContent = fmt.format(instanceCount + 1);
    }
  }
  requestAnimationFrame(frame);
}

buildLattice(SIZES[0]);
resize();
piece.position.copy(restPos);
updateStressLabel();
requestAnimationFrame(frame);
