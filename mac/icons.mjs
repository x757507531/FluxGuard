import { crc32, deflateSync } from 'node:zlib';

// Draw the same pulse as public/mark.svg at each native icon resolution.
const points = [[6,22],[13,22],[18,10],[23,30],[27,18],[34,18]];
const lines = points.slice(1).map(([x,y],i)=>{
  const [a,b] = points[i];
  const u=x-a,v=y-b;
  return {a,b,u,v,len:u*u+v*v};
});
function distance(x,y) {
  let d=Infinity;
  for (const {a,b,u,v,len} of lines) {
    const t=Math.min(1,Math.max(0,((x-a)*u+(y-b)*v)/len));
    const dx=x-a-t*u,dy=y-b-t*v;
    d=Math.min(d,dx*dx+dy*dy);
  }
  return Math.sqrt(d);
}
function int(n) {
  const b=Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(name,bytes) {
  const data = Buffer.concat([Buffer.from(name),bytes]);
  return Buffer.concat([int(bytes.length),data,int(crc32(data))]);
}
const clamp=n=>Math.min(1,Math.max(0,n));
export function png(n,tray=false) {
  const buf=Buffer.alloc(n*(1+4*n));
  const scale=(tray ? 34 : 48)/n;
  let i=0;
  for(let row=0;row<n;row++) {
    i++;
    for(let col=0;col<n;col++) {
      const x=20+(col+.5-n/2)*scale,y=20+(row+.5-n/2)*scale;
      const wave=clamp(.5+((tray ? 1.95 : 1.7)-distance(x,y))/scale);
      if (tray) {
        i+=3;
        buf[i++]=Math.round(255*wave);
      } else {
        const edge=Math.hypot(Math.max(0,Math.abs(x-20)-10.5),Math.max(0,Math.abs(y-20)-10.5));
        const a=clamp(.5+(9.5-edge)/scale);
        const shade=(x+y)/80;
        for(const [base,diff,ink] of [[117,65,11],[247,31,40],[211,26,36]]) {
          buf[i++]=Math.round((base-shade*diff)*(1-wave)+ink*wave);
        }
        buf[i++]=Math.round(255*a);
      }
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([int(n),int(n),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',deflateSync(buf)),chunk('IEND',Buffer.alloc(0))]);
}

export function appIcon() {
  const parts = Object.entries({icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024})
    .map(([name,n])=>{
      const bytes=png(n);
      return Buffer.concat([Buffer.from(name),int(bytes.length+8),bytes]);
    });
  const body=Buffer.concat(parts);
  return Buffer.concat([Buffer.from('icns'),int(body.length+8),body]);
}
