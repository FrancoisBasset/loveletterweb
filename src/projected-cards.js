// Canvas2D fallback for devices without a WebGL context. Project the same paper
// stock used by the GPU renderer, including its reverse face and cut edges.
const HALF_WIDTH = .5;
const HALF_HEIGHT = .7;
const RADIUS = .045;
const corners = [[-.5,.7],[.5,.7],[.5,-.7],[-.5,-.7]];
const rim = [];
for (const [cx, cy, start] of [
  [-HALF_WIDTH+RADIUS, HALF_HEIGHT-RADIUS, Math.PI],
  [HALF_WIDTH-RADIUS, HALF_HEIGHT-RADIUS, Math.PI/2],
  [HALF_WIDTH-RADIUS, -HALF_HEIGHT+RADIUS, 0],
  [-HALF_WIDTH+RADIUS, -HALF_HEIGHT+RADIUS, -Math.PI/2],
]) {
  for (let i=0; i<=4; i++) {
    const angle=start-i*Math.PI/8;
    rim.push([cx+RADIUS*Math.cos(angle),cy+RADIUS*Math.sin(angle)]);
  }
}

function polygon(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].y);
  ctx.closePath();
}

function cross(a,b,c) {
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
}

function atDepth(THREE, mesh, project, points, z) {
  const pos = new THREE.Vector3();
  return points.map(([x,y]) => project(pos.set(x,y,z).applyMatrix4(mesh.matrixWorld)));
}

// Use two texture triangles for the perspective quad. The common diagonal is
// expanded fractionally inside the enclosing clip to avoid a light hairline.
function imageTriangle(ctx,image,width,height,source,dest) {
  const [a,b,c]=dest;
  const [s,t,u]=source;
  const sx=t[0]-s[0], sy=t[1]-s[1], tx=u[0]-s[0], ty=u[1]-s[1];
  const det=sx*ty-tx*sy;
  const ax=((b.x-a.x)*ty-(c.x-a.x)*sy)/det;
  const ay=((b.y-a.y)*ty-(c.y-a.y)*sy)/det;
  const bx=((c.x-a.x)*sx-(b.x-a.x)*tx)/det;
  const by=((c.y-a.y)*sx-(b.y-a.y)*tx)/det;
  const mx=(a.x+b.x+c.x)/3, my=(a.y+b.y+c.y)/3;
  const padded=dest.map(p=>{
    const len=Math.max(1,Math.hypot(p.x-mx,p.y-my));
    return {x:p.x+(p.x-mx)*1.25/len, y:p.y+(p.y-my)*1.25/len};
  });
  ctx.save();
  polygon(ctx,padded);
  ctx.clip();
  ctx.transform(ax,ay,bx,by,a.x-ax*s[0]-bx*s[1],a.y-ay*s[0]-by*s[1]);
  ctx.drawImage(image,0,0,width,height);
  ctx.restore();
}

function mapImage(ctx,image,points) {
  const w=image.naturalWidth||image.width, h=image.naturalHeight||image.height;
  if (!w || !h) return;
  const uv=[[0,0],[w,0],[w,h],[0,h]];
  imageTriangle(ctx,image,w,h,[uv[0],uv[1],uv[2]],[points[0],points[1],points[2]]);
  imageTriangle(ctx,image,w,h,[uv[0],uv[2],uv[3]],[points[0],points[2],points[3]]);
}

const shadowStamps = new Map();
function shadowTexture(raised) {
  if (shadowStamps.has(raised)) return shadowStamps.get(raised);
  const stamp = document.createElement('canvas');
  stamp.width=160; stamp.height=212;
  const ctx=stamp.getContext('2d');
  ctx.shadowColor='#150c10';
  // Draw only the shadow, so the penumbra also softens *inside* the silhouette.
  ctx.shadowOffsetX=200;
  ctx.shadowBlur=raised?18:5;
  ctx.fillStyle='#150c10';
  ctx.beginPath();
  ctx.roundRect(15-200,15,130,182,7);
  ctx.fill();
  shadowStamps.set(raised,stamp);
  return stamp;
}

export function drawProjectedShadow(ctx, THREE, binding, project) {
  const mesh=binding.mesh;
  const point=new THREE.Vector3();
  const points=corners.map(([x,y])=>{
    point.set(x*1.23,y*1.165,-mesh.userData.thickness).applyMatrix4(mesh.matrixWorld);
    // Warm light comes from the back left. Lifted paper casts a displaced shadow.
    point.x+=Math.max(0,point.y)*.57;
    point.z+=Math.max(0,point.y)*.48;
    point.y=.002;
    return project(point);
  });
  ctx.save();
  const raised=binding.kind==='flight' || binding.kind==='hand';
  ctx.globalAlpha=raised ? .27 : .35;
  mapImage(ctx,shadowTexture(raised),points);
  ctx.restore();
}

function drawEdges(ctx, binding, top, bottom) {
  const sheets=binding.layers;
  // Only the outward-facing facets of the rim are visible. Long edges catch
  // different amounts of light and the thin seams follow the deck's real count.
  for (let i=0;i<rim.length;i++) {
    const j=(i+1)%rim.length;
    const a=top[i], b=top[j], c=bottom[j], d=bottom[i];
    if (cross(a,b,c)>=0) continue;
    const light=Math.max(0, Math.min(1,.5+.28*(rim[i][0]+rim[j][0])+.14*(rim[i][1]+rim[j][1])));
    ctx.fillStyle='rgb('+Math.round(187+42*light)+' '+Math.round(158+43*light)+' '+Math.round(120+45*light)+')';
    polygon(ctx,[a,b,c,d]); ctx.fill();
    if (sheets<=1) continue;
    const height=Math.hypot(a.x-d.x,a.y-d.y);
    const step=Math.max(1,Math.ceil(sheets/Math.max(1,height/1.35)));
    ctx.strokeStyle='rgba(81,55,37,.47)'; ctx.lineWidth=.55;
    ctx.beginPath();
    for(let n=step;n<sheets;n+=step) {
      const t=n/sheets;
      ctx.moveTo(a.x+(d.x-a.x)*t,a.y+(d.y-a.y)*t);
      ctx.lineTo(b.x+(c.x-b.x)*t,b.y+(c.y-b.y)*t);
    }
    ctx.stroke();
  }
}

export function drawProjectedCard(ctx, THREE, binding, project) {
  const {mesh}=binding;
  const thickness=mesh.userData.thickness;
  const top=atDepth(THREE,mesh,project,rim,0);
  const bottom=atDepth(THREE,mesh,project,rim,-thickness);
  const face=atDepth(THREE,mesh,project,corners,0);
  const area=cross(face[0],face[1],face[2]);
  const front=area>=0;
  ctx.save();
  drawEdges(ctx,binding,top,bottom);
  if (Math.abs(area)>1) {
    const back=front?null:atDepth(THREE,mesh,project,corners,-thickness);
    const points=front?face:[back[1],back[0],back[3],back[2]];
    const outline=front?top:bottom;
    polygon(ctx,outline); ctx.clip();
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='medium';
    mapImage(ctx,(front?binding.front:binding.back).image,points);
    if(binding.muted) {
      ctx.fillStyle='rgba(34,24,29,.37)';
      polygon(ctx,outline);
      ctx.fill();
    }
    const sheen=ctx.createLinearGradient(points[0].x,points[0].y,points[2].x+.01,points[2].y);
    sheen.addColorStop(0,'rgba(255,235,192,.085)');
    sheen.addColorStop(.55,'rgba(168,126,69,0)');
    sheen.addColorStop(1,'rgba(43,21,24,.065)');
    ctx.fillStyle=sheen; polygon(ctx,outline);ctx.fill();
    ctx.strokeStyle='rgba(242,216,169,.7)';ctx.lineWidth=1.1;ctx.stroke();
  }
  ctx.restore();
}
