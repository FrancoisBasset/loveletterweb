import { paintProjectedProps } from './projected-props.js';

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach((p,i)=> i ? ctx.lineTo(p.x,p.y) : ctx.moveTo(p.x,p.y));
  ctx.closePath();
}

function radialWash(ctx, x, y, radiusX, radiusY, stops) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(radiusX,radiusY);
  const gradient=ctx.createRadialGradient(0,0,0,0,0,1);
  stops.forEach(([at,color])=>gradient.addColorStop(at,color));
  ctx.fillStyle=gradient;
  ctx.fillRect(-1,-1,2,2);
  ctx.restore();
}

function tableOutline(project,width,depth,unit,inset=0,y=0) {
  const radius=unit*.252,points=[];
  const sides=[[1,1],[-1,1],[-1,-1],[1,-1]];
  sides.forEach(([sx,sz],corner)=>{
    const x=sx*(width/2-radius),z=sz*(depth/2-radius);
    for(let i=0;i<=16;i++) {
      const angle=(corner+i/16)*Math.PI/2;
      points.push(project(x+(radius-inset)*Math.cos(angle),y,z+(radius-inset)*Math.sin(angle)));
    }
  });
  return points;
}

function fabricCanvas(image, width, depth, unit) {
  const canvas=document.createElement('canvas');
  // Reserve texture detail for the visible part of exceptionally tall boards.
  const scale=Math.min(220,1536/Math.max(width,depth));
  canvas.width=Math.max(1,Math.ceil(width*scale));
  canvas.height=Math.max(1,Math.ceil(depth*scale));
  const ctx=canvas.getContext('2d');
  ctx.scale(unit*.31*scale/image.width,unit*.31*scale/image.height);
  ctx.fillStyle=ctx.createPattern(image,'repeat');
  ctx.fillRect(0,0,width/(unit*.31)*image.width+2,depth/(unit*.31)*image.height+2);
  return canvas;
}

// The camera has zero roll and yaw. Rows of a horizontal plane project to rows
// on screen, so narrow scan bands retain perspective without triangle seams.
function drawCloth(ctx,project,mesh,width,depth,unit) {
  const contour=tableOutline(project,width,depth,unit,.0383*unit);
  const texture=fabricCanvas(mesh.material.map.image,width,depth,unit);
  ctx.save();
  polygon(ctx,contour);
  ctx.clip();
  const top=project(-width/2,0,-depth/2),bottom=project(-width/2,0,depth/2);
  const bands=Math.max(28,Math.ceil(Math.abs(bottom.y-top.y)/5));
  for(let i=0;i<bands;i++) {
    const z=(i/bands-.5)*depth;
    const a=project(-width/2,0,z),b=project(width/2,0,z);
    const c=project(-width/2,0,z+depth/bands);
    const right=c.x<a.x ? b.x+(a.x-c.x) : b.x;
    const left=Math.min(a.x,c.x);
    ctx.drawImage(texture,0,i*texture.height/bands,texture.width,texture.height/bands,
      left,a.y,right-left,Math.max(.5,c.y-a.y+.5));
  }
  const center=project(0,0,0),left=project(-width/2,0,0),right=project(width/2,0,0);
  const w=right.x-left.x,h=bottom.y-top.y;
  // Raking light from the back left across the direction of the nap.
  const light=ctx.createLinearGradient(left.x,top.y,right.x,bottom.y);
  light.addColorStop(0,'rgba(239,162,94,.18)');
  light.addColorStop(.52,'rgba(133,42,45,.02)');
  light.addColorStop(1,'rgba(32,8,26,.22)');
  ctx.fillStyle=light;
  ctx.fillRect(left.x-w*.3,top.y-3,w*1.6,h+6);
  radialWash(ctx,center.x-w*.19,center.y-h*.21,w*.72,h*.72,[
    [0,'rgba(236,156,123,.12)'],[.65,'rgba(177,83,81,.045)'],[1,'rgba(150,78,75,0)']
  ]);
  // Inner rail casts a small soft occlusion on the velvet.
  polygon(ctx,contour);
  ctx.shadowColor='rgba(29,6,12,.76)';ctx.shadowBlur=Math.max(2,w*.009);
  ctx.lineWidth=Math.max(2,w*.006); ctx.strokeStyle='rgba(49,17,20,.50)';
  ctx.stroke();
  ctx.restore();
  texture.width=texture.height=1;
}

function litColor(color,factor,warmth=0) {
  const channels=[color.r,color.g,color.b].map((c,i)=>{
    const srgb=c<=.0031308 ? 12.92*c : 1.055*Math.pow(c,1/2.4)-.055;
    return Math.max(0,Math.min(255,Math.round(srgb*factor*255 + warmth*(i===0?19:i===1?10:4))));
  });
  return 'rgb('+channels.join(',')+')';
}

// Reuse the GPU geometry's profile, grain UVs and vertex normals for each facet.
// The camera-facing facets alone are submitted, sorted from back to front.
function furnitureFaces(THREE,table,project) {
  const faces=[],local=new THREE.Vector3();
  const light=new THREE.Vector3(-.53,.84,-.25).normalize();
  const half=new THREE.Vector3(-.27,.95,.16).normalize();
  for(const mesh of table.children) {
    const material=mesh.material;
    if(material.bumpMap)continue;
    const geo=mesh.geometry,position=geo.attributes.position,uv=geo.attributes.uv;
    const points=Array.from({length:position.count},(_,i)=>
      project(local.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld)));
    const normal=geo.attributes.normal;
    let stride=1;
    while(stride<uv.count && uv.getX(stride)===0)stride++;
    function add(ids,grain) {
      const p=ids.map(i=>points[i]);
      const signed=(p[1].x-p[0].x)*(p[2].y-p[0].y)-(p[1].y-p[0].y)*(p[2].x-p[0].x);
      if(signed>=-.001)return;
      const n=new THREE.Vector3();
      ids.forEach(i=>n.add(local.fromBufferAttribute(normal,i)));
      n.normalize();
      const diffuse=Math.max(0,n.dot(light));
      const spec=Math.pow(Math.max(0,n.dot(half)),material.map ? 20 : 13);
      const depth=p.reduce((sum,v)=>sum+v.z,0)/p.length;
      faces.push({p,depth,material,diffuse,spec,grain});
    }
    if(stride===uv.count) {
      // Decorative marquetry uses ordinary triangles, with zero UVs.
      const indices=geo.getIndex().array;
      for(let i=0;i<indices.length;i+=3)add([indices[i],indices[i+1],indices[i+2]],null);
      continue;
    }
    for(let i=stride;i<position.count;i+=stride)for(let j=1;j<stride;j++) {
      const d=i+j, b=d-stride, a=b-1, c=d-1;
      const grain=material.map && {
        u:uv.getX(a),v:uv.getY(a),du:uv.getX(c)-uv.getX(a),dv:uv.getY(b)-uv.getY(a),
      };
      add([a,b,d,c],grain);
    }
  }
  return faces.sort((a,b)=>b.depth-a.depth);
}

function drawWoodAndBrass(ctx,faces) {
  const patterns=new Map();
  for(const {p,material,diffuse,spec,grain} of faces) {
    polygon(ctx,p);
    if(grain && grain.du && grain.dv) {
      const image=material.map.image;
      if(!patterns.has(image))patterns.set(image,ctx.createPattern(image,'repeat'));
      const pattern=patterns.get(image);
      const a=(p[3].x-p[0].x)/(grain.du*image.width),b=(p[3].y-p[0].y)/(grain.du*image.width);
      const c=(p[1].x-p[0].x)/(grain.dv*image.height),d=(p[1].y-p[0].y)/(grain.dv*image.height);
      const x=p[0].x-a*grain.u*image.width-c*grain.v*image.height;
      const y=p[0].y-b*grain.u*image.width-d*grain.v*image.height;
      pattern.setTransform(new DOMMatrix([a,b,c,d,x,y]));
      ctx.fillStyle=pattern;ctx.fill();
      const dark=material.color.r<.8;
      if(dark || diffuse<.64) {
        ctx.fillStyle='rgba(26,12,10,'+(dark?.32:.20)*(1-.55*diffuse)+')';
      } else {
        ctx.fillStyle='rgba(248,192,132,'+(.03+.13*diffuse+.23*spec)+')';
      }
      ctx.fill();
    } else {
      ctx.fillStyle=litColor(material.color,.57+.48*diffuse+.31*spec,spec);
      ctx.fill();
    }
  }
}

export function createProjectedFurniture(THREE) {
  const vector=new THREE.Vector3();
  function draw(ctx,furnitureGroup,project,width,height,boardWidth,boardDepth) {
    const table=furnitureGroup.children[0];
    const unit=Math.min(boardWidth,boardDepth);
    const onTable=(x,y,z)=>project(vector.set(x,y,z).applyMatrix4(furnitureGroup.matrixWorld));
    const top=tableOutline(onTable,boardWidth,boardDepth,unit);
    const foot=tableOutline(onTable,boardWidth,boardDepth,unit,unit*.008,-unit*.038);
    ctx.save();
    const floor=ctx.createLinearGradient(0,0,width*.7,height);
    floor.addColorStop(0,'#4e3734');floor.addColorStop(.48,'#30242b');floor.addColorStop(1,'#18131b');
    ctx.fillStyle=floor;ctx.fillRect(0,0,width,height);
    radialWash(ctx,width*.35,height*.03,width*.84,height*.66,[
      [0,'rgba(191,133,91,.15)'],[1,'rgba(191,133,91,0)']
    ]);
    const span=Math.min(width,height);
    // The thin darker contact shadow sits inside a longer soft cast shadow.
    ctx.save(); polygon(ctx,foot);ctx.fillStyle='#24181b';
    ctx.shadowColor='rgba(6,4,9,.78)';ctx.shadowBlur=span*.047;
    ctx.shadowOffsetX=span*.017;ctx.shadowOffsetY=span*.050;ctx.fill();
    ctx.shadowColor='rgba(12,6,7,.68)';ctx.shadowBlur=span*.012;
    ctx.shadowOffsetY=span*.013;ctx.fill();ctx.restore();
    // Solid underpaint closes sub-pixel gaps between adjacent polished moldings.
    polygon(ctx,top);ctx.fillStyle='#633823';ctx.fill();
    const felt=table.children.find(mesh=>mesh.material.bumpMap);
    if(felt)drawCloth(ctx,onTable,felt,boardWidth,boardDepth,unit);
    drawWoodAndBrass(ctx,furnitureFaces(THREE,table,project));
    if(furnitureGroup.children[1]?.visible)paintProjectedProps(ctx,onTable,boardWidth,boardDepth,unit);
    ctx.restore();
  }
  return {draw,dispose(){}};
}
