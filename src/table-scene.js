import * as THREE from 'three';
import { createFurniture } from './table-furniture.js';
import { createCardStock } from './card-stock.js';
import { createTableProjection } from './table-projection.js';

const SOURCE_IMAGES = [
  '.hand-card > img', '.hand-slot > img', '.draw-pile > img', '.discard-slot img',
  '.reserve-card img', '.removed-cards img', '.effect-slot img', '.card-flight .flight-front img',
  '.table-reading[data-phase="hold"] .reading-card > img',
].join(',');
const TABLE_PITCH = THREE.MathUtils.degToRad(26);
const CAMERA_DISTANCE = 21;
const Y_UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TAU = Math.PI * 2;

function cardKind(img) {
  if (img.closest('.card-flight')) return 'flight';
  if (img.closest('.reading-card')) return 'reading';
  if (img.closest('.draw-pile')) return 'deck';
  if (img.closest('.last-play')) return 'discard';
  if (img.closest('.hand-card')) return 'hand';
  if (img.closest('.hand-slot')) return 'opponent';
  if (img.closest('.removed-cards')) return 'removed';
  return 'table';
}

function anchorTilt(selector = '') {
  if (selector.includes('.reading-card')) return TABLE_PITCH;
  if (selector.includes('.hand-card')) return 0.43;
  if (selector.includes('[data-hand-index=')) return 0.1;
  return 0;
}

function handAngle(button) {
  const count = button.parentElement.children.length;
  const index = Number(button.dataset.index) || 0;
  return count > 1 ? THREE.MathUtils.degToRad((index - (count - 1) / 2) * -6) : 0;
}

function motionState(element) {
  const motion = element?.getAnimations?.()[0];
  const progress = motion?.effect?.getComputedTiming().progress ?? 1;
  return { progress, running: motion?.playState === 'running' || motion?.pending };
}

function turnAngle(element) {
  const transform = getComputedStyle(element).transform;
  if (transform === 'none') return 0;
  const matrix = new DOMMatrixReadOnly(transform);
  return Math.atan2(-matrix.m13, matrix.m11);
}

// A soft contact patch supplements the directional shadow at paper-scale distances,
// where conventional shadow-map bias would detach a card from the cloth.
function contactMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 168;
  const ctx = canvas.getContext('2d');
  ctx.shadowBlur = 7;
  ctx.shadowColor = '#000';
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.roundRect(14, 14, 100, 140, 5);
  ctx.fill();
  const map = new THREE.CanvasTexture(canvas);
  return new THREE.MeshBasicMaterial({
    map, color: 0x25121a, transparent: true, opacity: 0.26,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
}

export function createTableScene(canvas, onFailure, { software = false } = {}) {
  const options = { alpha: false, antialias: true, powerPreference: 'low-power' };
  const context = software ? null : canvas.getContext('webgl2', options);
  const renderer = context ? new THREE.WebGLRenderer({ canvas, context, ...options }) : null;
  const projection = renderer ? null : createTableProjection(canvas, THREE);
  canvas.dataset.backend = renderer ? 'webgl' : 'canvas2d';
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161018);
  scene.fog = new THREE.Fog(0x171017, 31, 78);
  const camera = new THREE.PerspectiveCamera(28, 1, 0.2, 130);
  camera.position.set(0, CAMERA_DISTANCE * Math.cos(TABLE_PITCH), CAMERA_DISTANCE * Math.sin(TABLE_PITCH));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  if (renderer) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  scene.add(new THREE.HemisphereLight(0xffefd7, 0x65535e, 1.45));
  const key = new THREE.DirectionalLight(0xffe6c6, 2.15);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.008;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xffe6d3, 0.65);
  rim.position.set(5, 6, 4);
  scene.add(rim);

  const furniture = createFurniture(THREE);
  scene.add(furniture.group);
  const floorGeometry = new THREE.PlaneGeometry(200, 200);
  const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x291e25, roughness: 0.92 });
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const cards = createCardStock(THREE);
  const shadeGeometry = new THREE.PlaneGeometry(1.28, 1.68);
  const shadeMaterial = contactMaterial();
  const textures = new Map();
  const loader = new THREE.TextureLoader();
  const anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  const ray = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  const plane = new THREE.Plane(Y_UP, 0);
  const position = new THREE.Vector3();
  const near = new THREE.Vector3();
  const far = new THREE.Vector3();
  const left = new THREE.Vector3();
  const right = new THREE.Vector3();
  const bindings = new Map();
  let game, width = 0, height = 0, frame = 0, dirty = true, stopped = false;
  let boardWidth = 0, boardDepth = 0;

  function queue() {
    if (!stopped && !frame && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function load(url) {
    if (!url) return null;
    if (textures.has(url)) return textures.get(url);
    textures.set(url, null);
    loader.load(url, texture => {
      if (stopped) { texture.dispose(); return; }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      textures.set(url, texture);
      dirty = true;
      queue();
    }, undefined, () => { /* Keep this face in the DOM if its GPU texture is unavailable. */ });
    return null;
  }

  function pointOnTable(x, y, elevation, result) {
    mouse.set(x / width * 2 - 1, 1 - y / height * 2);
    ray.setFromCamera(mouse, camera);
    plane.constant = -elevation;
    ray.ray.intersectPlane(plane, result);
    return result;
  }

  function arrangeFurniture() {
    const rect = game.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const inset = width < 650 ? 0.012 : 0.035;
    const topInset = width < 650 ? Math.min(42, rect.height * 0.055) : rect.height * 0.022;
    pointOnTable(cx, rect.top + topInset, 0, far);
    pointOnTable(cx, rect.bottom - rect.height * 0.027, 0, near);
    pointOnTable(rect.left + rect.width * inset, rect.top + rect.height * 0.48, 0, left);
    pointOnTable(rect.right - rect.width * inset, rect.top + rect.height * 0.48, 0, right);
    const w = Math.max(0.1, right.x - left.x);
    const d = Math.max(0.1, near.z - far.z);
    const group = furniture.group;
    const centerX = (left.x + right.x) / 2, centerZ = (near.z + far.z) / 2;
    if (Math.abs(group.position.x - centerX) + Math.abs(group.position.z - centerZ) > 0.0001) {
      projection?.invalidate();
    }
    group.position.set(centerX, 0, centerZ);
    if (Math.abs(w - boardWidth) > 0.005 || Math.abs(d - boardDepth) > 0.005) {
      furniture.resize(w, d);
      boardWidth = w;
      boardDepth = d;
      projection?.invalidate();
    }
    floor.position.y = -Math.min(w, d) * 0.14;
    const spread = Math.max(w, d) * 0.72;
    key.target.position.copy(group.position);
    key.position.copy(group.position).addScaledVector(lightDirection, spread * 1.9);
    Object.assign(key.shadow.camera, {
      left: -spread, right: spread, top: spread, bottom: -spread,
      near: 0.2, far: spread * 3.8,
    });
    key.shadow.camera.updateProjectionMatrix();
  }
  const lightDirection = new THREE.Vector3(-0.57, 1, -0.48).normalize();

  function removeBinding(binding) {
    scene.remove(binding.mesh, binding.shadow);
    binding.image.removeAttribute('data-mesh-ready');
    binding.backImage?.removeAttribute('data-mesh-ready');
  }

  // The DOM is the viewer's authorised projection of the game; in particular a
  // hidden hand has only a back URL here. The renderer never reads engine state.
  function collect() {
    const seen = new Set();
    const backImage = game.querySelector('.reserve-card img, .flight-back img');
    const standardBack = load(backImage?.src);
    const discardLayers = THREE.MathUtils.clamp(Number(game.querySelector('.last-play')?.dataset.stackSize) || 0, 0, 21);
    for (const image of game.querySelectorAll(SOURCE_IMAGES)) {
      if (image.closest('.is-departing, .is-arriving, .is-spent, [hidden]')) continue;
      const kind = cardKind(image);
      const flight = kind === 'flight' ? image.closest('.card-flight') : null;
      const reverse = flight?.querySelector('.flight-back img');
      const front = load(image.src), back = reverse ? load(reverse.src) : standardBack;
      if (!front || !back) continue;
      let layers = 1;
      if (kind === 'deck') layers = Math.min(21, Number(image.parentElement.querySelector('.pile-count')?.textContent) || 1);
      if (kind === 'discard') layers = Math.max(1, discardLayers);
      const muted = !!image.closest('.unplayable, .is-inactive, .is-out');
      let binding = bindings.get(image);
      if (binding && (binding.front !== front || binding.back !== back || binding.layers !== layers || binding.muted !== muted)) {
        removeBinding(binding);
        bindings.delete(image);
        binding = null;
      }
      if (!binding) {
        const mesh = cards.make(front, back, { layers, muted });
        const shadow = new THREE.Mesh(shadeGeometry, shadeMaterial);
        shadow.renderOrder = 1;
        scene.add(mesh, shadow);
        binding = { image, backImage: reverse, kind, flight, mesh, shadow, front, back, layers, muted };
        bindings.set(image, binding);
      }
      binding.discardLayers = discardLayers;
      seen.add(image);
    }
    for (const [image, binding] of bindings) {
      if (!seen.has(image)) { removeBinding(binding); bindings.delete(image); }
    }
  }

  function positionCard(binding) {
    const { image, mesh, kind, shadow, flight } = binding;
    const hand = kind === 'hand' ? image.parentElement : null;
    const slot = kind === 'opponent' ? image.parentElement : null;
    const turning = slot?.classList.contains('is-turning');
    const anchor = flight || (turning ? slot : image);
    const rect = anchor.getBoundingClientRect();
    mesh.visible = rect.width > 0.25 && rect.height > 0.25 && rect.bottom >= -20 && rect.top < height + 20;
    shadow.visible = mesh.visible;
    if (!mesh.visible) return false;
    const x = rect.left + rect.width / 2;
    let y = rect.top + rect.height / 2;
    const isRaised = hand && (hand.matches(':focus-visible, [aria-pressed="true"]') ||
      (hand.matches('.is-playable:hover') && matchMedia('(hover: hover)').matches));
    let tilt = kind === 'reading' ? TABLE_PITCH : hand ? 0.43 : slot ? 0.1 : 0;
    let fan = hand ? handAngle(hand) : 0;
    let flip = 0, arc = 0, stackLift = 0, running = false;
    if (hand && isRaised) y -= Math.min(9, rect.height * 0.047);
    if (slot) {
      const index = Number(slot.dataset.handIndex) || 0;
      fan = slot.parentElement.children.length > 1 ? (index - 0.5) * -0.075 : 0;
    }
    if (turning) {
      flip = turnAngle(image);
      running = motionState(image).running;
    }
    if (flight) {
      const motion = motionState(flight);
      running = motion.running;
      const phase = motion.progress;
      const pileHeight = binding.discardLayers * mesh.userData.thickness;
      if (flight.dataset.destination === 'discard') stackLift = pileHeight * phase;
      if (flight.dataset.sourceSelector === '.discard-slot img') stackLift = pileHeight * (1 - phase);
      arc = Math.max(0, Math.sin(phase * Math.PI));
      const fromTilt = anchorTilt(flight.dataset.sourceSelector);
      const toTilt = anchorTilt(flight.dataset.targetSelector);
      tilt = THREE.MathUtils.lerp(fromTilt, toTilt, phase) + 0.10 * arc;
      fan = Math.sin(phase * TAU) * 0.045;
      flip = turnAngle(flight.querySelector('.flight-card-inner'));
    }
    // Project the centre onto a horizontal plane, then scale by its camera
    // distance. This keeps the physical face and its accessible hit target aligned.
    pointOnTable(x, y, 0, position);
    pointOnTable(x + rect.width / 2, y, 0, right);
    const baseWidth = Math.abs(right.x - position.x) * 2;
    const order = slot ? Number(slot.dataset.handIndex) || 0 : kind === 'removed' ?
      Array.prototype.indexOf.call(image.parentElement.children, image) : 0;
    const lift = 0.005 + baseWidth * (mesh.userData.thickness + stackLift + Math.abs(Math.sin(tilt)) * 0.7 +
      (hand ? (isRaised ? 0.12 : 0.06) : kind === 'reading' ? 0.04 : 0) + (flight ? arc * 0.65 + 0.04 : 0) + order * 0.016);
    pointOnTable(x, y, lift, position);
    pointOnTable(x + rect.width / 2, y, lift, right);
    const actualWidth = Math.abs(right.x - position.x) * 2;
    mesh.position.copy(position);
    mesh.scale.setScalar(actualWidth);
    mesh.quaternion.setFromAxisAngle(X_AXIS, -Math.PI / 2 + tilt);
    mesh.rotateOnAxis(Z_AXIS, fan);
    mesh.rotateOnAxis(Y_UP, flip);
    shadow.position.set(position.x + actualWidth * 0.016, 0.002 + order * 0.0002, position.z + actualWidth * 0.028);
    shadow.rotation.set(-Math.PI / 2, 0, fan);
    shadow.scale.set(actualWidth * (1 + arc * 0.06), actualWidth * Math.cos(tilt), 1);
    shadow.visible = !flight || arc < 0.14;
    return running;
  }

  function paint() {
    frame = 0;
    if (stopped || !game?.isConnected || document.hidden) return;
    try {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (w !== width || h !== height) {
        width = w; height = h;
        const maxPixels = width < 700 ? 1450000 : 2400000;
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(maxPixels / (w * h)));
        if (renderer) {
          renderer.setPixelRatio(ratio);
          renderer.setSize(w, h, false);
        } else {
          projection.setSize(w, h, ratio);
        }
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        dirty = true;
      }
      if (dirty) { arrangeFurniture(); collect(); dirty = false; }
      let moving = false;
      for (const binding of bindings.values()) moving = positionCard(binding) || moving;
      if (renderer) renderer.render(scene, camera);
      else projection.render(scene, camera, furniture.group, boardWidth, boardDepth, bindings);
      for (const binding of bindings.values()) {
        binding.image.toggleAttribute('data-mesh-ready', binding.mesh.visible);
        binding.backImage?.toggleAttribute('data-mesh-ready', binding.mesh.visible);
      }
      if (moving) queue();
    } catch (error) {
      onFailure(error);
    }
  }

  function sync(element) {
    game = element;
    dirty = true;
    queue();
  }
  function contextLost(event) {
    event.preventDefault();
    if (!stopped) onFailure(new Error('WebGL context lost'));
  }
  canvas.addEventListener('webglcontextlost', contextLost);
  document.addEventListener('visibilitychange', queue);

  function dispose() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    canvas.removeEventListener('webglcontextlost', contextLost);
    document.removeEventListener('visibilitychange', queue);
    for (const binding of bindings.values()) removeBinding(binding);
    bindings.clear();
    cards.dispose();
    furniture.dispose();
    for (const texture of textures.values()) texture?.dispose();
    textures.clear();
    shadeMaterial.map.dispose();
    shadeMaterial.dispose();
    shadeGeometry.dispose();
    floorGeometry.dispose();
    floorMaterial.dispose();
    key.shadow.dispose();
    projection?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }
  return { sync, dispose };
}
