import { createTableProps } from './table-props.js';

// The rail is swept along the perimeter so the walnut grain follows the joinery.
// Its profile and the flush brass inlays keep their width in portrait as well.
function canvasTexture(THREE, width, height, paint, asColor = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Surface texture unavailable');
  paint(context, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  if (asColor) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function fabricPixels(context, width, height, relief = false) {
  const image = context.createImageData(width, height);
  const tau = Math.PI * 2;
  let seed = 937;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 4294967296 - .5;
      const u = tau * x / width, v = tau * y / height;
      const nap = Math.sin(2*u + Math.sin(v)) * Math.cos(v - u) + .55 * Math.cos(3*v + Math.cos(u));
      const weave = ((x + (y >> 1)) & 3) === 0 ? 1 : -.34;
      const value = noise * 12 + nap * 3 + weave * 4;
      const i = (y * width + x) * 4;
      if (relief) {
        image.data[i] = image.data[i+1] = image.data[i+2] = 128 + weave * 19 + noise * 37;
      } else {
        image.data[i] = 96 + value;
        image.data[i+1] = 25 + value * .48;
        image.data[i+2] = 44 + value * .61;
      }
      image.data[i+3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  if (relief) return;

  // Low-contrast damask woven into the velvet, with a different sheen on the warp.
  function sprig(x, y, angle) {
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.beginPath();
    context.moveTo(0, 0);
    context.bezierCurveTo(22, -9, 20, -32, 6, -45);
    context.bezierCurveTo(-3, -54, 2, -69, 13, -75);
    context.strokeStyle = 'rgba(230,144,133,.095)';
    context.lineWidth = 1.5;
    context.stroke();
    [[13,-11, .65], [16,-23,-.8], [12,-37,.55], [5,-51,-.82], [6,-65,.52]].forEach(([dx,dy,a])=>{
      context.save();
      context.translate(dx,dy);
      context.rotate(a);
      context.beginPath();
      context.moveTo(0,0);
      context.bezierCurveTo(-9,-5,-9,-14,-4,-20);
      context.bezierCurveTo(3,-14,6,-6,0,0);
      context.fillStyle = 'rgba(223,131,129,.078)';
      context.fill();
      context.restore();
    });
    context.restore();
  }
  for (const [x, y] of [[128,128],[0,0],[256,0],[0,256],[256,256]]) {
    for (let i=0; i<4; i++) sprig(x,y,i*Math.PI/2 + Math.PI/4);
  }
}

function walnutPixels(context, width, height) {
  const image = context.createImageData(width, height);
  let seed = 4237;
  for (let y=0; y<height; y++) {
    for (let x=0; x<width; x++) {
      const u = x / width * Math.PI*2, v = y / height * Math.PI*2;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const meander = Math.sin(u + .7*Math.sin(2*v)) + .65*Math.sin(2*u - v);
      const grain = .5 + .5*Math.sin(14*v + 3.8*meander);
      const pore = Math.pow(.5 + .5*Math.sin(46*v + 8.5*meander),7);
      const value = 17*grain + 5*Math.sin(3*v + meander) - 12*pore + 7*(seed/4294967296-.5);
      const i=(y*width+x)*4;
      image.data[i]=93+value;
      image.data[i+1]=45+value*.73;
      image.data[i+2]=27+value*.53;
      image.data[i+3]=255;
    }
  }
  context.putImageData(image,0,0);
}

function perimeter(width, depth, unit) {
  const radius = unit * .252;
  const centers = [
    [width/2-radius, depth/2-radius],
    [-width/2+radius, depth/2-radius],
    [-width/2+radius,-depth/2+radius],
    [width/2-radius,-depth/2+radius],
  ];
  const points = [];
  centers.forEach(([cx,cz], corner)=>{
    for(let step=0;step<=16;step++) {
      const angle=(corner+step/16)*Math.PI/2;
      const nx=Math.cos(angle), nz=Math.sin(angle);
      points.push({x:cx+nx*radius,z:cz+nz*radius,nx,nz});
    }
  });
  return [...points,points[0]];
}

function makeGeometry(THREE, positions, uvs, indices, colors) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  if (colors) geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function molding(THREE, outline, unit, profile) {
  const positions=[], uvs=[], indices=[];
  const stride=profile.length;
  let distance=0;
  outline.forEach((point,i)=>{
    if (i) distance+=Math.hypot(point.x-outline[i-1].x,point.z-outline[i-1].z);
    profile.forEach(([inset,elevation],j)=>{
      positions.push(point.x-unit*inset*point.nx,unit*elevation,point.z-unit*inset*point.nz);
      uvs.push(distance/(unit*.62),j/(stride-1));
      if (i && j) {
        const d=i*stride+j,c=d-1,b=d-stride,a=b-1;
        indices.push(a,b,c,b,d,c);
      }
    });
  });
  return makeGeometry(THREE,positions,uvs,indices);
}

function playingSurface(THREE, outline, unit, width, depth) {
  const positions=[0,0,0], uvs=[0,0], colors=[1,1,1], indices=[];
  // Broad radial falloff towards the installed rail. Vertex color modulates the
  // woven material without baking a directional highlight into the texture.
  const scales=[.48,.78,.94,1];
  const brightness=[1.0,.95,.85,.58];
  const count=outline.length-1;
  scales.forEach((scale,ring)=>{
    for (let i=0;i<count;i++) {
      const point=outline[i];
      const x=(point.x-unit*.039*point.nx)*scale;
      const z=(point.z-unit*.039*point.nz)*scale;
      positions.push(x,0,z);
      uvs.push(x/(unit*.31),-z/(unit*.31));
      const value=brightness[ring]*(1-.055*x/width-.07*z/depth);
      colors.push(value,value,value);
      const start=1+ring*count;
      const current=start+i,next=start+(i+1)%count;
      if (!ring) indices.push(0,next,current);
      else indices.push(current-count,next,current, current-count,next-count,next);
    }
  });
  return makeGeometry(THREE,positions,uvs,indices,colors);
}

// Gilt lozenges follow the curved corner molding. Their narrow leaf shapes
// fit between the two brass fillets, as in period furniture marquetry.
function cornerInlays(THREE,width,depth,unit) {
  const positions=[],indices=[],uvs=[];
  const radius=.252*unit;
  for (const sx of [-1,1]) for (const sz of [-1,1]) {
    const cx=sx*(width/2-radius),cz=sz*(depth/2-radius);
    const angle=Math.atan2(sz,sx);
    for (const [offset,length,halfWidth] of [[-.052,.017,.0024],[0,.025,.0046],[.052,.017,.0024]]) {
      const start=positions.length/3;
      const shapes=[[-length,0],[0,halfWidth],[length,0],[0,-halfWidth]];
      for (const [along,across] of shapes) {
        const theta=angle+(offset+along)/.227;
        const r=radius-unit*(.025+across);
        positions.push(cx+r*Math.cos(theta),unit*.0049,cz+r*Math.sin(theta));
        uvs.push(0,0);
      }
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  return makeGeometry(THREE,positions,uvs,indices);
}

export function createFurniture(THREE) {
  const group = new THREE.Group();
  group.name = 'Walnut and velvet table';
  const table = new THREE.Group();
  const props = createTableProps(THREE);
  group.add(table,props.group);
  const cloth = canvasTexture(THREE,256,256,(ctx,w,h)=>fabricPixels(ctx,w,h));
  const nap = canvasTexture(THREE,256,256,(ctx,w,h)=>fabricPixels(ctx,w,h,true),false);
  const wood = canvasTexture(THREE,512,128,walnutPixels);
  const velvet = new THREE.MeshPhysicalMaterial({
    sheen: .53, sheenRoughness: .88, sheenColor: 0x602638,
    map:cloth,bumpMap:nap,bumpScale:.0018,roughness:.93,vertexColors:true,
  });
  const walnut = new THREE.MeshStandardMaterial({map:wood,roughness:.36,metalness:.045});
  velvet.shadowSide = walnut.shadowSide = THREE.DoubleSide;
  const darkWood = new THREE.MeshStandardMaterial({map:wood,color:0x9e7666,roughness:.45});
  // Some diffuse reflectance remains under indirect light, as on old lacquered brass.
  const brass = new THREE.MeshStandardMaterial({color:0xc79554,metalness:.5,roughness:.35});
  const piping = new THREE.MeshStandardMaterial({color:0x673c31,roughness:.86});

  function clearMeshes() {
    for (const mesh of table.children) mesh.geometry.dispose();
    table.clear();
  }

  let previousWidth=0,previousDepth=0;
  function resize(width, depth) {
    if (!(width>0 && depth>0) || (Math.abs(width-previousWidth)<.001 && Math.abs(depth-previousDepth)<.001)) return;
    previousWidth=width; previousDepth=depth;
    clearMeshes();
    const unit=Math.min(width,depth);
    const outline=perimeter(width,depth,unit);
    function add(geometry,material) {
      const mesh=new THREE.Mesh(geometry,material);
      mesh.receiveShadow=true;
      mesh.castShadow=material===velvet || material===walnut;
      table.add(mesh);
    }
    function rail(material,profile) {
      add(molding(THREE,outline,unit,profile),material);
    }
    // Turned apron, gilded bead, convex rail, inlaid fillet, inner lip and fabric cord.
    rail(darkWood,[[.009,-.038],[.005,-.037],[.003,-.032],[.002,-.027],[.003,-.023],[.002,-.019]]);
    rail(brass,[[.002,-.026],[.0018,-.0254],[.0018,-.0242],[.002,-.0237]]);
    rail(walnut,[[.002,-.020],[0,-.015],[0,-.008],[.002,-.003],[.005,.0015],[.009,.0038],[.014,.0045]]);
    rail(brass,[[.014,.0045],[.0148,.0048],[.0164,.0048],[.0172,.0045]]);
    rail(walnut,[[.0172,.0045],[.024,.0043],[.03,.0038],[.033,.0028],[.036,.002]]);
    rail(brass,[[.036,.002],[.0368,.0023],[.0377,.0021],[.038,.0016]]);
    rail(piping,[[.038,.0016],[.039,.001],[.0398,-.00015]]);
    add(cornerInlays(THREE,width,depth,unit),brass);
    add(playingSurface(THREE,outline,unit,width,depth),velvet);
    props.resize(width,depth);
  }

  function dispose() {
    clearMeshes();
    props.dispose();
    group.clear();
    for (const material of [velvet,walnut,darkWood,brass,piping]) material.dispose();
    for (const texture of [cloth,nap,wood]) texture.dispose();
  }
  return {group,resize,dispose};
}
