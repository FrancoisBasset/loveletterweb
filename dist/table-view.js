// The game owns interaction and visibility. WebGL mirrors the current table and
// lives outside #app so replacing a hand doesn't recreate the graphics context.
const root = document.documentElement;
const app = document.getElementById('app');
let createScene;
let loading = false;
let unavailable = false;
let software = false;
let canvas = null;
let scene = null;
let observedGame = null;
let layoutFrame = 0;

const sizeObserver = new ResizeObserver(scheduleLayout);

function releaseScene() {
  sizeObserver.disconnect();
  observedGame = null;
  delete root.dataset.tableRenderer;
  const previous = scene;
  scene = null;
  const surface = canvas;
  canvas = null;
  previous?.dispose();
  surface?.remove();
}

function fallback(surface) {
  if (surface !== canvas) return;
  const retryWithSoftware = !software && surface?.dataset.backend !== 'canvas2d';
  releaseScene();
  if (retryWithSoftware) {
    // Replace the canvas: a surface that acquired WebGL cannot also acquire 2D.
    software = true;
    updateScene();
  } else {
    unavailable = true;
  }
}

function activeGame() {
  return root.dataset.tableView === '3d' ? app.querySelector('main.game') : null;
}

async function loadRenderer() {
  loading = true;
  try {
    ({ createTableScene: createScene } = await import('./table-scene.js'));
  } catch {
    unavailable = true;
  } finally {
    loading = false;
    updateScene();
  }
}

function updateScene() {
  const game = activeGame();
  if (!game) {
    unavailable = false;
    software = false;
    if (canvas) releaseScene();
    return;
  }
  if (unavailable || loading || document.hidden) return;
  if (!createScene) {
    void loadRenderer();
    return;
  }
  try {
    if (!scene) {
      const surface = document.createElement('canvas');
      surface.className = 'table-surface';
      surface.setAttribute('aria-hidden', 'true');
      canvas = surface;
      app.before(surface);
      root.dataset.tableRenderer = 'three';
      scene = createScene(surface, () => queueMicrotask(() => fallback(surface)), { software });
    }
    if (observedGame !== game) {
      sizeObserver.disconnect();
      sizeObserver.observe(game);
      observedGame = game;
    }
    scene.sync(game);
  } catch {
    fallback(canvas);
  }
}

function scheduleLayout() {
  if (!scene || layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0;
    updateScene();
  });
}

new MutationObserver(updateScene).observe(root, { attributes: true, attributeFilter: ['data-table-view'] });
new MutationObserver(updateScene).observe(app, {
  childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'class', 'hidden'],
});
window.addEventListener('resize', scheduleLayout);
window.addEventListener('scroll', scheduleLayout, { passive: true, capture: true });
app.addEventListener('focusin', scheduleLayout);
app.addEventListener('focusout', scheduleLayout);
app.addEventListener('pointerover', scheduleLayout);
app.addEventListener('pointerout', scheduleLayout);
document.addEventListener('visibilitychange', updateScene);
window.addEventListener('pagehide', releaseScene);
window.addEventListener('pageshow', updateScene);
updateScene();
