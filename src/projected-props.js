import * as THREE from 'three';
import { createTableProps } from './table-props.js';

let triangles;
const viewer = new THREE.Vector3(0, .87, .49).normalize();
const lamp = new THREE.Vector3(-.44, .85, -.31).normalize();
const halfAngle = lamp.clone().add(viewer).normalize();

function sampleMeshes() {
  const props = createTableProps(THREE);
  props.group.updateMatrixWorld(true);
  const faces = [];
  const tint = new THREE.Color();
  const pattern = new THREE.Color();
  props.group.traverse(mesh => {
    if (!mesh.isMesh) return;
    const {position, color} = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    const vertices = Array.from({length:position.count}, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld));
    const material = mesh.material;
    for (let k=0;k<index.count;k+=3) {
      const i = index.getX(k), j = index.getX(k+1), h = index.getX(k+2);
      const points = [vertices[i],vertices[j],vertices[h]];
      const normal = new THREE.Vector3().subVectors(points[1],points[0])
        .cross(new THREE.Vector3().subVectors(points[2],points[0]));
      if (normal.lengthSq()<1e-14) continue;
      normal.normalize();
      if (normal.dot(viewer)<0) {
        if (material.side !== THREE.DoubleSide) continue;
        normal.negate();
      }
      tint.copy(material.color);
      if (color) {
        pattern.setRGB((color.getX(i)+color.getX(j)+color.getX(h))/3,
          (color.getY(i)+color.getY(j)+color.getY(h))/3,
          (color.getZ(i)+color.getZ(j)+color.getZ(h))/3);
        tint.multiply(pattern);
      }
      const diffuse = Math.max(0,normal.dot(lamp));
      tint.multiplyScalar(.57 + .49*diffuse);
      if (!color || material.roughness<.4) {
        const strength = material.isMeshPhysicalMaterial ? .3 : .14;
        const specular = strength * Math.pow(Math.max(0,normal.dot(halfAngle)),material.roughness<.28 ? 45 : 24);
        tint.r+=specular; tint.g+=specular*.88; tint.b+=specular*.75;
      }
      const depth = points.reduce((sum,p)=>sum+p.dot(viewer),0)/3;
      faces.push({points,depth,style:tint.getStyle()});
    }
  });
  props.dispose();
  return faces.sort((a,b)=>a.depth-b.depth);
}

function contact(ctx, point, x, z, radiusX, radiusZ, opacity) {
  const center=point(x,.001,z), side=point(x+radiusX,.001,z), end=point(x,.001,z+radiusZ);
  ctx.save();
  ctx.transform(side.x-center.x,side.y-center.y,end.x-center.x,end.y-center.y,center.x,center.y);
  const shade=ctx.createRadialGradient(0,0,.4,0,0,1);
  shade.addColorStop(0,'rgba(23, 9, 7,'+opacity+')');
  shade.addColorStop(1,'rgba(23, 9, 7,0)');
  ctx.fillStyle=shade;
  ctx.fillRect(-1,-1,2,2);
  ctx.restore();
}

export function paintProjectedProps(ctx, project, width, depth) {
  const desktop = typeof window === 'undefined' || window.matchMedia('(min-width: 760px) and (min-height: 480px)').matches;
  if (!desktop || width/depth<1) return;
  const scale = Math.min(width,depth)*.088;
  const world = (x,y,z)=>project(width*.385+scale*x, scale*y, -depth*.14+scale*z);
  triangles ??= sampleMeshes();
  ctx.save();
  contact(ctx, world, -.66, .40, .78, .54, .32);
  contact(ctx, world, .04, .06, .36, .34, .57);

  // The transformed vertices are shared by neighbouring facets. Each screen
  // position is computed once even on the feather's closely spaced ridges.
  const projected = new Map();
  function screen(vertex) {
    if (!projected.has(vertex)) projected.set(vertex,world(vertex.x,vertex.y,vertex.z));
    return projected.get(vertex);
  }
  ctx.lineWidth=.28;
  ctx.lineJoin='round';
  for (const {points,style} of triangles) {
    const a=screen(points[0]), b=screen(points[1]), c=screen(points[2]);
    ctx.beginPath();
    ctx.moveTo(a.x,a.y);
    ctx.lineTo(b.x,b.y);
    ctx.lineTo(c.x,c.y);
    ctx.closePath();
    // Subpixel overlap prevents hairlines where Canvas antialiases both sides.
    ctx.fillStyle=style;
    ctx.strokeStyle=style;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
