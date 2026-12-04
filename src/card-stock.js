// Card dimensions in local coordinates. The printed face is centred on z = 0.
const WIDTH = 1;
const HEIGHT = 1.4;
const RADIUS = 0.045;
const SHEET = 0.008;

function roundedPerimeter() {
  const points = [];
  for (let corner = 0; corner < 4; corner++) {
    const cx = (corner === 0 || corner === 3 ? 1 : -1) * (WIDTH / 2 - RADIUS);
    const cy = (corner < 2 ? 1 : -1) * (HEIGHT / 2 - RADIUS);
    for (let step = 0; step <= 7; step++) {
      const angle = (corner + step / 7) * Math.PI / 2;
      points.push([cx + RADIUS * Math.cos(angle), cy + RADIUS * Math.sin(angle)]);
    }
  }
  return points;
}

function faceGeometry(THREE, perimeter) {
  const positions = [0, 0, 0];
  const uv = [0.5, 0.5];
  const indices = [];
  perimeter.forEach(([x, y], i) => {
    positions.push(x, y, 0);
    uv.push(x / WIDTH + 0.5, y / HEIGHT + 0.5);
    indices.push(0, i + 1, (i + 1) % perimeter.length + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Each cut sheet catches a sliver of light at the rim. A tiny recessed seam and
// a near-imperceptible registration drift keep the stack from looking solid.
function edgeGeometry(THREE, perimeter, sheets) {
  const positions = [];
  const colors = [];
  const indices = [];
  const lip = new THREE.Color(0xf6e8cd);
  const paper = new THREE.Color(0xdac6a6);
  const seam = new THREE.Color(0x9d8166);
  const size = perimeter.length;

  function ring(z, inset, shiftX, shiftY, color) {
    const start = positions.length / 3;
    for (const [x, y] of perimeter) {
      positions.push(x * (1 - 2 * inset / WIDTH) + shiftX, y * (1 - 2 * inset / HEIGHT) + shiftY, z);
      colors.push(color.r, color.g, color.b);
    }
    if (start === 0) return;
    for (let i = 0; i < size; i++) {
      const j = (i + 1) % size;
      const prev = start - size;
      indices.push(prev + i, start + i, start + j, prev + i, start + j, prev + j);
    }
  }

  ring(0, 0, 0, 0, lip);
  for (let i = 0; i < sheets; i++) {
    const top = -i * SHEET;
    const dx = i ? Math.sin(i * 2.4) * 0.0014 : 0;
    const dy = i ? Math.sin(i * 1.7) * 0.0011 : 0;
    ring(top - SHEET * 0.18, 0, dx, dy, lip);
    ring(top - SHEET * 0.76, 0, dx, dy, paper);
    ring(top - SHEET, i === sheets - 1 ? 0 : 0.001, 0, 0, seam);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function linenTexture(THREE) {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const over = ((x >> 2) + (y >> 2)) % 2;
      const thread = Math.cos((over ? x : y) * Math.PI / 2);
      const value = Math.round(140 + 34 * thread);
      const i = (y * size + x) * 4;
      pixels.set([value, value, value, 255], i);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(10, 14);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createCardStock(THREE) {
  const perimeter = roundedPerimeter();
  const face = faceGeometry(THREE, perimeter);
  const edges = new Map();
  const linen = linenTexture(THREE);
  const inks = [new Map(), new Map()];
  const paper = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });

  function printedSide(texture, muted) {
    const cache = inks[muted ? 1 : 0];
    if (!cache.has(texture)) {
      // Partial unlit colour keeps tiny rules legible in the shadows of the rail.
      // The remaining ink and varnish respond to the light as the card turns.
      const ink = new THREE.MeshPhongMaterial({
        map: texture, emissiveMap: texture, emissive: 0xffffff,
        emissiveIntensity: muted ? 0.21 : 0.46,
        color: new THREE.Color().setRGB(...(muted ? [0.29, 0.27, 0.25] : [0.57, 0.57, 0.57])),
        specular: 0x25231f, shininess: 28, bumpMap: linen, bumpScale: 0.0007,
      });
      cache.set(texture, ink);
    }
    return cache.get(texture);
  }

  function make(faceTexture, backTexture, { layers = 1, muted = false } = {}) {
    const count = Math.max(1, Math.floor(layers));
    if (!edges.has(count)) edges.set(count, edgeGeometry(THREE, perimeter, count));
    const group = new THREE.Group();
    group.userData.thickness = count * SHEET;
    const top = new THREE.Mesh(face, printedSide(faceTexture, muted));
    const bottom = new THREE.Mesh(face, printedSide(backTexture, muted));
    bottom.rotation.y = Math.PI;
    bottom.position.z = -group.userData.thickness;
    const edge = new THREE.Mesh(edges.get(count), paper);
    group.add(top, bottom, edge);
    for (const mesh of group.children) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    return group;
  }

  function dispose() {
    face.dispose();
    for (const geometry of edges.values()) geometry.dispose();
    for (const cache of inks) {
      for (const material of cache.values()) material.dispose();
      cache.clear();
    }
    edges.clear();
    paper.dispose();
    linen.dispose();
  }

  return { make, dispose };
}
