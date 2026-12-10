(function (root) {
  "use strict";
  const metres = 111320;
  const validPoint = point => Array.isArray(point) && point.length === 2 &&
    point.every(Number.isFinite) && Math.abs(point[0]) <= 85 && Math.abs(point[1]) <= 180;

  function projection(origin, degrees) {
    const east = metres * Math.cos(origin[0] * Math.PI / 180);
    const radians = degrees * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    return {
      point([lat, lng]) {
        const x = (lng - origin[1]) * east, y = (lat - origin[0]) * metres;
        return [x * c - y * s, x * s + y * c];
      },
      coordinate([x, y]) {
        return [origin[0] + (y * c - x * s) / metres, origin[1] + (x * c + y * s) / east]
          .map(value => Number(value.toFixed(7)));
      }
    };
  }

  function box(x, y, width, length) {
    const w = width / 2, l = length / 2;
    return [[x-w,y-l],[x+w,y-l],[x+w,y+l],[x-w,y+l]];
  }

  function contains(point, polygon) {
    let inside = false;
    const [x,y] = point;
    for (let i=0, j=polygon.length-1; i<polygon.length; j=i++) {
      const [a,b]=polygon[i], [c,d]=polygon[j];
      if ((b>y)!==(d>y) && x<(c-a)*(y-b)/(d-b)+a) inside=!inside;
    }
    return inside;
  }

  function cross(a,b,c) {
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  }

  function crosses(a,b,c,d) {
    return cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0;
  }

  function sides(polygon) {
    return polygon.map((point,index)=>[point,polygon[(index+1)%polygon.length]]);
  }

  function boundaryIsValid(boundary) {
    if (!Array.isArray(boundary) || boundary.length<3 || boundary.length>48 || !boundary.every(validPoint)) return false;
    const shape=boundary.map(projection(boundary[0],0).point);
    if (shape.some(([x,y])=>Math.hypot(x,y)>1500)) return false;
    const edges=sides(shape);
    return new Set(boundary.map(point=>point.join(","))).size===boundary.length &&
      Math.abs(edges.reduce((area,[a,b])=>area+a[0]*b[1]-a[1]*b[0],0))>=4 &&
      !edges.some(([a,b],i)=>edges.slice(i+1).some(([c,d])=>crosses(a,b,c,d)));
  }

  function dimensions(width,length,bearing) {
    return Number.isFinite(width) && width>=.5 && width<=100 && Number.isFinite(length) && length>=.5 &&
      length<=200 && Number.isFinite(bearing) && bearing>=0 && bearing<=359;
  }

  function outline(point,width,length,bearing) {
    if (!validPoint(point) || !dimensions(width,length,bearing)) return [];
    return box(0,0,width,length).map(projection(point,bearing).coordinate);
  }

  function layout(boundary,{count,width,length,bearing,gap,aisle}) {
    if (!boundaryIsValid(boundary) || !dimensions(width,length,bearing) ||
        !Number.isInteger(count) || count<1 || count>160 || !Number.isFinite(gap) || gap<.1 || gap>50 ||
        !Number.isFinite(aisle) || aisle<.1 || aisle>100) return [];
    const project=projection(boundary[0],bearing);
    const projected=boundary.map(project.point);
    const xs=projected.map(point=>point[0]), ys=projected.map(point=>point[1]);
    const [left,right,bottom,top]=[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
    const fence=sides(projected), unitPitch=width+gap, rowPitch=length+aisle;
    let best=[];
    for (const [shiftX,shiftY] of [[0,0],[.5,0],[0,.5],[.5,.5]]) {
      const result=[];
      const pad=.12;
      for (let y=bottom+pad+length/2+rowPitch*shiftY; y+length/2<top-pad && result.length<count; y+=rowPitch) {
        for (let x=left+pad+width/2+unitPitch*shiftX; x+width/2<right-pad && result.length<count; x+=unitPitch) {
          const points=box(x,y,width,length);
          if (points.every(point=>contains(point,projected)) &&
              !sides(points).some(([a,b])=>fence.some(([c,d])=>crosses(a,b,c,d)))) {
            result.push(points.map(project.coordinate));
          }
        }
      }
      if (result.length===count) return result;
      if (result.length>best.length) best=result;
    }
    return best;
  }

  function command(text) {
    const normalized=String(text || "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu,"");
    const match=normalized.match(/\b(\d{1,3})\s*(cars?|parking (?:spots?|spaces?|bays?)|boats?|berths?|spaces?)\b|(\d{1,3})\s*(αυτοκινητα|αμαξια|σκαφη|βαρκες|θεσεις)/u);
    if (!match) return null;
    const count=Number(match[1] || match[3]), noun=match[2] || match[4];
    const kind=/boat|berth|σκαφ|βαρκ/.test(noun)?"boat":/car|parking|αυτοκινητ|αμαξ/.test(noun)?"car":"space";
    return count>=1 && count<=160 ? {count,kind} : null;
  }

  const api={layout,outline,boundaryIsValid,command};
  if (typeof module!=="undefined") module.exports=api;
  else root.SpaceNetMapSpaces=api;
})(globalThis);
