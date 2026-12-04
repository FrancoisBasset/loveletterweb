// The still life is scaled as a unit so the seal, paper folds and dip pen retain
// their physical proportions at different table sizes. Its origin is the bottle.
function lathe(THREE, profile, segments = 20) {
  return new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments);
}

function colouredGeometry(THREE, positions, colors, indices) {
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

function pen(THREE) {
  const positions = [], colors = [], indices = [];
  const color = new THREE.Color();
  function point(x, y, z, tint, value = 1) {
    positions.push(x, y, z);
    color.set(tint).multiplyScalar(value);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
  }
  // An arc in the shaft and upward-swept barbs give the vane a bowed cross-section.
  const axis = t => new THREE.Vector3(.18*t + .34*t*t, .46 + .99*t, -.07*t - .40*t*t);
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const c = axis(t);
    const r = .015 * (1 - .93*t);
    for (let j = 0; j < 5; j++) {
      const a = j * Math.PI * 2 / 5;
      const p = point(c.x + r*Math.cos(a), c.y, c.z + r*Math.sin(a), 0xf1dfae, .88 + .10*Math.cos(a));
      const q = i * 5 + (j + 1) % 5;
      if (i) indices.push(p-5, q, p, p-5, q-5, q);
    }
  }

  for (const sign of [-1, 1]) {
    const steps = 52;
    const broad = sign > 0 ? .145 : .21;
    for (let n = 0; n < steps; n++) {
      const u = n / steps, v = (n+1) / steps;
      const vein = (amount, outer) => {
        const t = .19 + .81 * amount;
        const c = axis(t);
        const width = broad * Math.pow(Math.sin(Math.PI * amount), .78) * (1.13 - .25 * amount);
        const irregular = .97 + .03 * Math.sin(n * 2.73 + sign);
        const w = width * outer * irregular;
        const rise = .32*w + .067 * Math.sin(Math.PI*amount) * outer;
        // Two larger notches break up the outer edge, similar to separated barbs.
        const notch = outer && (n === (sign > 0 ? 12 : 29) || n === (sign > 0 ? 38 : 17)) ? .7 : 1;
        const tint = !outer ? 0xb48c57 : 0xe9d3a0;
        const band = .91 + .065 * Math.cos(amount*30.5 + .4*sign) + .042*Math.sin(n * 4.1);
        return point(c.x + sign*w*notch, c.y + rise, c.z + w*.35 - rise*.5, tint, band);
      };
      const a = vein(u, 0), b = vein(u, 1), c = vein(v, 1), d = vein(v, 0);
      indices.push(a,b,c, a,c,d);
    }
  }
  return colouredGeometry(THREE, positions, colors, indices);
}

function foldedPaper(THREE) {
  const positions = [], colors = [], indices = [];
  function panel(tint, corners) {
    const offset = positions.length / 3;
    const color = new THREE.Color(tint);
    for (const position of corners) {
      positions.push(...position);
      colors.push(color.r, color.g, color.b);
    }
    for (let j = 1; j < corners.length - 1; j++) indices.push(offset, offset+j, offset+j+1);
  }
  const w = .65, d = .38;
  const a = [-w,.032,-d], b = [w,.029,-d], c = [w,.037,d], e = [-w,.025,d];
  panel(0xcfb992, [a,e,c,b]);
  panel(0xa58a64, [e,[-w,.009,d],[w,.009,d],c]);
  panel(0xceb492, [a,[-w,.009,-d],[-w,.009,d],e]);
  panel(0xc9ae87, [b,c,[w,.009,d],[w,.009,-d]]);
  panel(0xe4cda5, [a,e,[.02,.049,.015]]);
  panel(0xead6b2, [b,[.02,.05,.024],c]);
  panel(0xefddb9, [e,c,[.012,.052,-.066]]);
  // The actual flap is creased and slightly lifted at its sealed point.
  const flap = [.009,.067,.105], top = [-.025,.046,-d];
  panel(0xb69b77, [a,[.009,.055,.12],b]);
  panel(0xf4e5c4, [a, flap, top]);
  panel(0xedd9b7, [top, flap, b]);
  return colouredGeometry(THREE, positions, colors, indices);
}

function waxSeal(THREE) {
  const positions = [], colors = [], indices = [];
  const profile = [[0,.088,0xb3413d],[.053,.091,0xae3836],[.067,.095,0xa33031],
    [.075,.104,0xc35349],[.089,.099,0x972629],[.100,.086,0x791b22],[.110,.067,0x6a1721]];
  const count = 48;
  const color = new THREE.Color();
  profile.forEach(([radius, height, tint], ring) => {
    for (let n = 0; n < count; n++) {
      const a = n/count * 2*Math.PI;
      const wobble = 1 + .064*Math.sin(5*a+.6) + .038*Math.cos(3*a);
      positions.push(Math.cos(a)*radius*wobble, height + (ring > 3 ? .002*Math.cos(3*a) : 0),
        .08 + Math.sin(a)*radius*wobble*.92);
      color.set(tint);
      colors.push(color.r, color.g, color.b);
      const i = ring*count + n, j = ring*count + (n+1)%count;
      if (ring) indices.push(i-count,j,i, i-count,j-count,j);
    }
  });
  // Raised five-leaf engraving left by the signet in the wax.
  for (let k = 0; k < 5; k++) {
    const start = positions.length/3, a = k*Math.PI*2/5 - .12;
    const shape = [[.01,0,.094],[.031,-.011,.095],[.051,0,.093],[.031,.011,.095],[.030,0,.1]];
    for (const [r,w,h] of shape) {
      positions.push(Math.cos(a)*r-Math.sin(a)*w,h,.08+Math.sin(a)*r+Math.cos(a)*w);
      color.set(0xbe4840);
      colors.push(color.r,color.g,color.b);
    }
    for (let i=0;i<4;i++) indices.push(start+i, start+4, start+(i+1)%4);
  }
  return colouredGeometry(THREE, positions, colors, indices);
}

export function createTableProps(THREE) {
  const group = new THREE.Group();
  group.name = 'Correspondance de la cour';
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x254244, metalness: .12, roughness: .20, clearcoat: .8,
    clearcoatRoughness: .13, flatShading: true,
  });
  const brass = new THREE.MeshStandardMaterial({color:0xb08a4d,metalness:.63,roughness:.27});
  const ink = new THREE.MeshPhongMaterial({color:0x100f19,specular:0x80939a,shininess:86});
  const feather = new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.8});
  const paper = new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.94});
  const wax = new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.29});
  group.visible = false;
  function install(parent, geometry, material) {
    const object = new THREE.Mesh(geometry,material);
    object.castShadow = true;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  }
  // Opaque dark ink behind cut-glass facets avoids a costly transmission pass.
  install(group, lathe(THREE, [[.15,.009],[.23,.019],[.265,.08],[.244,.284],
    [.216,.335],[.131,.382],[.125,.438],[.111,.45]], 10), glass);
  install(group, lathe(THREE, [[.125,.409],[.137,.417],[.132,.434],[.126,.44],
    [.143,.45],[.142,.465],[.13,.477],[.104,.477],[.102,.462]], 24), brass);
  install(group, lathe(THREE, [[.105,.453],[.103,.446],[0,.446]], 24), ink);
  install(group, pen(THREE), feather);
  const letter = new THREE.Group();
  letter.position.set(-.70,.001,.34);
  letter.rotation.y = -.31;
  group.add(letter);
  install(letter,foldedPaper(THREE),paper);
  install(letter,waxSeal(THREE),wax);

  function resize(width, depth) {
    const desktop = typeof window === 'undefined' || window.matchMedia('(min-width: 760px) and (min-height: 480px)').matches;
    group.visible = desktop && width/depth >= 1.0;
    const size = Math.min(width,depth)*.088;
    group.scale.setScalar(size);
    group.position.set(width*.385,0,-depth*.14);
  }
  function dispose() {
    group.traverse(object => object.geometry?.dispose());
    for (const material of [glass,brass,ink,feather,paper,wax]) material.dispose();
  }
  return {group, resize, dispose};
}
