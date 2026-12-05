// SPDX-License-Identifier: Apache-2.0
// A section drawing of the three execution layers in the example.
export function drawSection(canvas) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const x = 440, y = 260, dx = 164, dy = 70;
  const point = (u,v,h) => [x+(u-v)*dx, y+(u+v)*dy-h];
  const path = (pts, color, fill) => {
    c.beginPath();
    pts.forEach(([a,b],i) => i ? c.lineTo(a,b) : c.moveTo(a,b));
    if (fill) { c.closePath(); c.fillStyle=fill; c.fill(); }
    c.lineWidth=1.5; c.strokeStyle=color; c.stroke();
  };
  for(let i=-6;i<=6;i++) {
    path([point(-4,i/2,-60),point(4,i/2,-60)],'#2d3938');
    path([point(i/2,-4,-60),point(i/2,4,-60)],'#2d3938');
  }
  for(const [height,color,top,wall] of [[0,'#71827f','#31413e','#293330'],[70,'#c9d9cb','#57675e','#36443e'],[156,'#ff7849','#cc5835','#8c3c28']]) {
    const p=(u,v,z=height)=>point(u,v,z);
    path([p(-.77,.77),p(.77,.77),p(.77,.77,height-18),p(-.77,.77,height-18)],color,wall);
    path([p(.77,-.77),p(.77,.77),p(.77,.77,height-18),p(.77,-.77,height-18)],color,wall);
    path([p(-.77,-.77),p(.77,-.77),p(.77,.77),p(-.77,.77)],color,top);
    for(let i=-3;i<=3;i++) {
      path([p(i/5,-.77),p(i/5,.77)],color);
      path([p(-.77,i/5),p(.77,i/5)],color);
    }
  }
  c.font='22px Menlo, monospace'; c.fillStyle='#f8b095'; c.fillText('ACTION',710,100);
  path([[625,126],[656,94],[697,94]],'#f38c5d');
  c.fillStyle='#d5e0d5'; c.fillText('PEER',723,227); path([[635,240],[665,220],[707,220]],'#b1caba');
  c.fillStyle='#adc0b6'; c.fillText('TAB',710,334); path([[592,335],[664,326],[696,326]],'#94aaa2');
}
