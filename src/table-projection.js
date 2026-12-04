import { createProjectedFurniture } from './projected-furniture.js';
import { drawProjectedCard, drawProjectedShadow } from './projected-cards.js';

// The software backend uses exactly the same camera, card poses and scene graph.
// Only the static furniture is rasterised once; flips and travel redraw the cards.
export function createTableProjection(canvas, THREE) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  const backdrop = document.createElement('canvas');
  const background = backdrop.getContext('2d', { alpha: false });
  const furniture = createProjectedFurniture(THREE);
  const clip = new THREE.Vector3();
  let width = 0, height = 0, ratio = 1, cached = false;

  function setSize(w, h, pixelRatio) {
    width = w;
    height = h;
    ratio = pixelRatio;
    canvas.width = backdrop.width = Math.max(1, Math.round(width * ratio));
    canvas.height = backdrop.height = Math.max(1, Math.round(height * ratio));
    cached = false;
  }

  function render(scene, camera, group, boardWidth, boardDepth, bindings) {
    scene.updateMatrixWorld(true);
    function project(point) {
      clip.copy(point).project(camera);
      return { x: (clip.x + 1) * width / 2, y: (1 - clip.y) * height / 2, z: clip.z };
    }
    if (!cached) {
      background.setTransform(ratio, 0, 0, ratio, 0, 0);
      background.save();
      furniture.draw(background, group, project, width, height, boardWidth, boardDepth);
      background.restore();
      cached = true;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backdrop, 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const visible = [];
    for (const binding of bindings.values()) {
      if (!binding.mesh.visible) continue;
      drawProjectedShadow(ctx, THREE, binding, project);
      visible.push({binding, depth: project(binding.mesh.position).z});
    }
    visible.sort((a,b) => b.depth - a.depth);
    for (const {binding} of visible) drawProjectedCard(ctx, THREE, binding, project);
  }

  function dispose() {
    furniture.dispose();
    backdrop.width = backdrop.height = 1;
  }
  return { setSize, render, invalidate() { cached = false; }, dispose };
}
