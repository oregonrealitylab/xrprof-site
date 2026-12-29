/* Deep Contact: Surface Survey. A first-person dive in Pacific Northwest water.
   Drawn the same way as the models on the Deep Contact page: a small software renderer fills a
   low-resolution picture with a depth buffer, then reduces it to black and white with the site's
   dither. Everything here (terrain, animals, boat) is built from simple shapes in code. */
(function(){
'use strict';
var $=function(id){return document.getElementById(id);};
var still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
var PI=Math.PI, B4=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5], INK=0xffeef5f2, WATER=0xff0d0f0c;
var clamp=function(v,a,b){return v<a?a:v>b?b:v;};
var lerp=function(a,b,t){return a+(b-a)*t;};
var smooth=function(a,b,x){var t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
function rng(seed){var s=seed>>>0;return function(){s=(s+0x6D2B79F5)>>>0;var t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};}
function hash2(x,y){var n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);}
function vnoise(x,y){var xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
  return lerp(lerp(hash2(xi,yi),hash2(xi+1,yi),u),lerp(hash2(xi,yi+1),hash2(xi+1,yi+1),u),v);}
function fbm(x,y){return vnoise(x,y)*.6+vnoise(x*2.1+7,y*2.1+3)*.28+vnoise(x*4.3+1,y*4.3+9)*.12;}

/* ================= Shapes ================= */
function Mesh(){this.v=[];this.t=[];this.k=[];}
Mesh.prototype.pt=function(x,y,z){this.v.push(x,y,z);return this.v.length/3-1;};
Mesh.prototype.tri=function(a,b,c,k){this.t.push(a,b,c);this.k.push(k);};
function ell(m,cx,cy,cz,rx,ry,rz,k,nu,nv){
  nu=nu||8;nv=nv||5;var top=m.pt(cx,cy+ry,cz),bot=m.pt(cx,cy-ry,cz),base=m.v.length/3,i,j;
  for(j=1;j<nv;j++)for(i=0;i<nu;i++){var p=j/nv*PI,t=i/nu*2*PI;m.pt(cx+Math.sin(p)*Math.cos(t)*rx,cy+Math.cos(p)*ry,cz+Math.sin(p)*Math.sin(t)*rz);}
  function at(jj,ii){return base+(jj-1)*nu+(ii%nu);}
  for(i=0;i<nu;i++){m.tri(top,at(1,i),at(1,i+1),k);m.tri(bot,at(nv-1,i+1),at(nv-1,i),k);
    for(j=1;j<nv-1;j++){m.tri(at(j,i),at(j+1,i),at(j+1,i+1),k);m.tri(at(j,i),at(j+1,i+1),at(j,i+1),k);}}
}
function tube(m,x0,y0,z0,x1,y1,z1,r0,r1,n,k){            /* a tapered pipe between two points */
  var ax=x1-x0,ay=y1-y0,az=z1-z0,al=Math.hypot(ax,ay,az)||1;ax/=al;ay/=al;az/=al;
  var ux=az,uy=0,uz=-ax,ul=Math.hypot(ux,uz);if(ul<1e-4){ux=1;uz=0;ul=1;}ux/=ul;uz/=ul;
  var wx=ay*uz-az*uy,wy=az*ux-ax*uz,wz=ax*uy-ay*ux,b=m.v.length/3,i;
  for(i=0;i<n;i++){var t=i/n*2*PI,c=Math.cos(t),s=Math.sin(t);
    m.pt(x0+(ux*c+wx*s)*r0,y0+(uy*c+wy*s)*r0,z0+(uz*c+wz*s)*r0);m.pt(x1+(ux*c+wx*s)*r1,y1+(uy*c+wy*s)*r1,z1+(uz*c+wz*s)*r1);}
  for(i=0;i<n;i++){var a=b+i*2,d=b+((i+1)%n)*2;m.tri(a,d,d+1,k*(.8+.2*Math.cos(i/n*2*PI)));m.tri(a,d+1,a+1,k*(.8+.2*Math.cos(i/n*2*PI)));}
}
function fan(m,pts,k){var i,ix=[];for(i=0;i<pts.length;i++)ix.push(m.pt(pts[i][0],pts[i][1],pts[i][2]));for(i=1;i<ix.length-1;i++)m.tri(ix[0],ix[i],ix[i+1],k);}

/* A fish, nose toward +x. L length; hh, hw half height and width as a share of L. */
function fish(L,o){
  var m=new Mesh(),k=o.k||.7,hh=L*(o.hh||.13),hw=L*(o.hw||.07),tl=o.tail||1.1,tlo=o.tailLo||tl;
  ell(m,L*.1,0,0,L*.4,hh,hw,k,8,5);
  if(o.head)ell(m,L*.36,o.headY?hh*o.headY:0,0,L*.16*o.head,hh*o.head,hw*1.15*o.head,k,7,4);
  fan(m,[[-L*.22,0,0],[-L*.3,hh*.35,0],[-L*.5,hh*tl,0],[-L*.43,0,0],[-L*.5,-hh*tlo,0],[-L*.3,-hh*.35,0]],k*.82);
  if(o.dorsal!==0){var dx=o.dorsalX==null?.12:o.dorsalX,dh=o.dorsal||.6;fan(m,[[L*(dx+.16),hh*.85,0],[L*(dx+.02),hh*(1+dh),0],[L*(dx-.16),hh*(1+dh*.7),0],[L*(dx-.3),hh*.6,0]],k*.88);}
  var pf=o.pec==null?.5:o.pec;[1,-1].forEach(function(s){fan(m,[[L*.24,-hh*.25,hw*.8*s],[L*.1,-hh*.7,(hw+L*.16*pf)*s],[L*.04,-hh*.15,hw*.85*s]],k*.85);});
  [1,-1].forEach(function(s){ell(m,L*(o.head?.42:.4),hh*.25,hw*.62*s*(o.head||1),L*.018,L*.018,L*.012,.05,5,3);});   /* eyes */
  return m;
}
function star(n,R,k,h){var m=new Mesh(),c=m.pt(0,h||R*.22,0),i;
  for(i=0;i<n;i++){var a=i/n*2*PI,w=PI/n*.95,tip=m.pt(Math.cos(a)*R,.01,Math.sin(a)*R),l=m.pt(Math.cos(a-w)*R*.32,.012,Math.sin(a-w)*R*.32),r=m.pt(Math.cos(a+w)*R*.32,.012,Math.sin(a+w)*R*.32);
    m.tri(c,l,tip,k);m.tri(c,tip,r,k*.72);}return m;}
function urchin(r){var m=new Mesh(),rr=rng(5),i;ell(m,0,r*.8,0,r,r*.8,r,.42,7,4);
  for(i=0;i<18;i++){var a=rr()*2*PI,e=rr()*1.3,dx=Math.cos(a)*Math.sin(e+.3),dz=Math.sin(a)*Math.sin(e+.3),dy=Math.cos(e+.3);
    fan(m,[[dx*r*.8-dz*r*.12,r*.8+dy*r*.7,dz*r*.8+dx*r*.12],[dx*r*2.3,r*.8+dy*r*2.1,dz*r*2.3],[dx*r*.8+dz*r*.12,r*.8+dy*r*.7,dz*r*.8-dx*r*.12]],.85);}return m;}
function anemone(r,h,k,nt,tl){var m=new Mesh(),i;nt=nt*2;tl=tl*1.5;tube(m,0,0,0,0,h,0,r*.85,r,8,k*.7);fan(m,[0,1,2,3,4,5,6,7].map(function(i){var a=i/8*2*PI;return[Math.cos(a)*r,h,Math.sin(a)*r];}),k*.5);
  for(i=0;i<nt;i++){var a=i/nt*2*PI,w=PI/nt*.8,ro=r*(.45+.55*(i%2));
    fan(m,[[Math.cos(a-w)*ro,h,Math.sin(a-w)*ro],[Math.cos(a)*(ro+tl*.8),h+tl*(.5+.3*(i%3)/2),Math.sin(a)*(ro+tl*.8)],[Math.cos(a+w)*ro,h,Math.sin(a+w)*ro]],k);}return m;}
function plumose(h){var m=new Mesh();tube(m,0,0,0,0,h,0,.1,.075,8,.86);ell(m,0,h+.06,0,.2,.13,.2,1,8,4);ell(m,.09,h+.13,.04,.13,.1,.13,1,6,3);ell(m,-.08,h+.12,-.06,.12,.09,.12,1,6,3);return m;}
function seapen(h){var m=new Mesh(),i;tube(m,0,0,0,0,h,0,.035,.02,5,.8);
  for(i=0;i<9;i++){var y=h*(.3+.07*i),w=h*.3*Math.sin((i+1)/10*PI)+.03;[1,-1].forEach(function(s){fan(m,[[0,y,0],[w*s,y+h*.06,.03],[w*s*.95,y+h*.1,-.03],[0,y+h*.055,0]],.78+.02*i);});}return m;}
function cupcoral(){var m=new Mesh(),rr=rng(11),i,j;for(i=0;i<8;i++){var x=(rr()-.5)*.36,z=(rr()-.5)*.36,r=.03+rr()*.015;tube(m,x,0,z,x,.045,z,r*.8,r,6,.8);
  for(j=0;j<6;j++){var a=j/6*2*PI;fan(m,[[x+Math.cos(a-.4)*r,.045,z+Math.sin(a-.4)*r],[x+Math.cos(a)*r*2.1,.085,z+Math.sin(a)*r*2.1],[x+Math.cos(a+.4)*r,.045,z+Math.sin(a+.4)*r]],1);}}return m;}
function softcoral(){var m=new Mesh(),rr=rng(21),i;tube(m,0,0,0,0,.12,0,.06,.05,6,.6);for(i=0;i<7;i++){var a=rr()*2*PI,d=.03+rr()*.1,y=.12+rr()*.14;ell(m,Math.cos(a)*d,y,Math.sin(a)*d,.06+rr()*.03,.07+rr()*.03,.06+rr()*.03,.72+rr()*.2,6,3);}return m;}
function sponge(){var m=new Mesh(),rr=rng(31),i;ell(m,0,.12,0,.42,.16,.36,.8,7,3);
  for(i=0;i<5;i++){var a=rr()*2*PI,d=rr()*.3,x=Math.cos(a)*d,z=Math.sin(a)*d,hh=.45+rr()*.6,lx=(rr()-.5)*.3,lz=(rr()-.5)*.3,r1=.14+rr()*.12;
    tube(m,x,.1,z,x+lx,.1+hh,z+lz,.07,r1,7,1);tube(m,x+lx,.1+hh,z+lz,x+lx*.9,.1+hh*.7,z+lz*.9,r1*.92,.03,7,.25);}return m;}
function chiton(){var m=new Mesh();ell(m,0,.045,0,.17,.05,.1,.38,8,3);return m;}
function octopus(){var m=new Mesh(),i;ell(m,-.2,.24,0,.24,.19,.19,.62,8,5);ell(m,.04,.15,0,.13,.11,.13,.66,7,4);
  [1,-1].forEach(function(s){ell(m,.1,.23,.08*s,.03,.035,.025,.05,5,3);});
  for(i=0;i<8;i++){var a=(i/8-.5)*PI*1.5,c=Math.cos(a),s=Math.sin(a),l=.55+.12*(i%3);
    tube(m,.08*c,.1,.1*s,.08+c*l*.45,.07,s*l*.45,.06,.045,5,.6);tube(m,.08+c*l*.45,.07,s*l*.45,.08+c*l*.8,.03,s*l*.8+(i%2?.08:-.08),.045,.025,5,.7);
    tube(m,.08+c*l*.8,.03,s*l*.8+(i%2?.08:-.08),.08+c*l,.09,s*l+(i%2?.18:-.18),.025,.008,4,.8);}return m;}
function crab(w,k,knobs){var m=new Mesh(),i;ell(m,0,w*.35,0,w*.36,w*.2,w*.52,k,8,4);
  [1,-1].forEach(function(s){tube(m,w*.2,w*.3,w*.4*s,w*.52,w*.32,w*.3*s,w*.07,w*.09,5,k*.9);ell(m,w*.6,w*.32,w*.22*s,w*.13,w*.08,w*.09,k*1.1,5,3);
    for(i=0;i<4;i++){var z=w*(.5+.26)*s,x=w*(.18-.14*i);tube(m,x,w*.32,w*.45*s,x-.02,w*.42,z,w*.035,w*.03,4,k*.8);tube(m,x-.02,w*.42,z,x-.04,0,z+w*.16*s,w*.03,w*.012,4,k*.9);}});
  if(knobs){var rr=rng(41);for(i=0;i<9;i++)ell(m,(rr()-.5)*w*.5,w*.5,(rr()-.5)*w*.8,w*.07,w*.07,w*.07,k*1.15,5,3);}return m;}
function nudi(){var m=new Mesh(),i;ell(m,0,.02,0,.07,.02,.022,.55,7,3);
  for(i=0;i<12;i++){var x=.04-.008*i,s=i%2?1:-1;fan(m,[[x+.006,.03,.012*s],[x-.004,.075,.03*s],[x-.008,.03,.012*s]],1);}
  [1,-1].forEach(function(s){fan(m,[[.06,.03,.008*s],[.085,.07,.02*s],[.066,.03,.014*s]],1);});return m;}
function jelly(){var m=new Mesh(),i,j;ell(m,0,0,0,.42,.26,.42,.75,10,5);
  for(i=0;i<12;i++){var a=i/12*2*PI,x=Math.cos(a)*.26,z=Math.sin(a)*.26,w=.03;
    for(j=0;j<5;j++){var y0=-.1-j*.55,y1=y0-.55;fan(m,[[x-w,y0,z],[x+w,y0,z],[x+w*.6,y1,z],[x-w*.6,y1,z]],.6-.07*j);}}
  for(i=0;i<5;i++){var a2=i/5*2*PI;ell(m,Math.cos(a2)*.1,-.32,Math.sin(a2)*.1,.1,.24,.1,.9,5,3);}return m;}
function kelp(h,seed){var m=new Mesh(),rr=rng(seed),i,n=Math.max(3,Math.round(h/1.6)),x=0,z=0;
  tube(m,0,0,0,0,.25,0,.12,.04,5,.5);
  for(i=0;i<n;i++){var y0=.25+(h-.25)*i/n,y1=.25+(h-.25)*(i+1)/n,nx=x+(rr()-.5)*.12,nz=z+(rr()-.5)*.12;tube(m,x,y0,z,nx,y1,nz,.06+.02*i/n,.06+.02*(i+1)/n,4,.75);x=nx;z=nz;}
  ell(m,x,h+.1,z,.16,.24,.16,.9,6,4);
  for(i=0;i<9;i++){var a0=rr()*2*PI,l0=2.4+rr()*2.2,c0=Math.cos(a0),s0=Math.sin(a0),w0=.16,q,px0=x,py0=h+.22,pz0=z;
    for(q=1;q<=5;q++){var u=q/5,ox=x+c0*l0*.45*Math.sin(u*1.4),oz=z+s0*l0*.45*Math.sin(u*1.4),oy=h+.22+.25*Math.sin(u*3)-l0*.75*u*u,tw=(q%2?1:-1)*w0;
      fan(m,[[px0-s0*w0,py0,pz0+c0*w0],[px0+s0*w0,py0,pz0-c0*w0],[ox+s0*w0,oy+tw,oz-c0*w0],[ox-s0*w0,oy-tw,oz+c0*w0]],.72+.06*(q%3));px0=ox;py0=oy;pz0=oz;}}
  for(i=0;i<0;i++){var a=(rr()-.5)*1.2,l=2.2+rr()*2,c=Math.cos(a),s=Math.sin(a),w=.2,dz=(rr()-.5)*.5;
    fan(m,[[x,h+.2,z-w],[x,h+.2,z+w],[x+c*l*.5,h+.12-i*.03,z+s*l*.5+w+dz],[x+c*l*.5,h+.12-i*.03,z+s*l*.5-w+dz]],.8+.05*(i%3));
    fan(m,[[x+c*l*.5,h+.12-i*.03,z+s*l*.5-w+dz],[x+c*l*.5,h+.12-i*.03,z+s*l*.5+w+dz],[x+c*l,h-.3-rr()*.5,z+s*l+dz*2]],.7+.05*(i%3));}return m;}
function basket(){var m=new Mesh(),i,j;ell(m,0,.07,0,.09,.05,.09,.8,7,3);
  for(i=0;i<5;i++){var a=i/5*2*PI,c=Math.cos(a),s=Math.sin(a);tube(m,c*.07,.07,s*.07,c*.24,.13,s*.24,.03,.02,4,.85);
    for(j=-1;j<=1;j+=2){var b=a+j*.45,c2=Math.cos(b),s2=Math.sin(b);tube(m,c*.24,.13,s*.24,c2*.42,.26,s2*.42,.02,.012,4,.9);
      [-.3,.3].forEach(function(e){var b3=b+e;fan(m,[[c2*.42-.008,.26,s2*.42],[c2*.42+.008,.26,s2*.42],[Math.cos(b3)*.56,.46,Math.sin(b3)*.56]],1);});}}return m;}
function boulder(seed){var m=new Mesh(),rr=rng(seed),i;ell(m,0,0,0,1,1,1,.5,9,6);
  for(i=0;i<m.v.length;i+=3){var s=.8+.4*hash2(m.v[i]*3+seed,m.v[i+2]*3+m.v[i+1]*2);m.v[i]*=s;m.v[i+1]*=s*.75;m.v[i+2]*=s;}
  for(i=0;i<m.k.length;i++)m.k[i]=.3+.16*rr();return m;}

/* ================= The animals ================= */
/* depth: metres where it is placed. alt: metres above the bottom (swimmers). range: how close you must be to identify it. */
var SPECIES=[
 {id:'bullkelp',name:'Bull kelp',latin:'Nereocystis luetkeana',group:'Alga',mesh:null,wave:'sway',beh:'still',range:9,
  fact:'An alga, not a plant. Each stalk grows in a single season from a spore to a canopy tens of metres up, held aloft by one gas-filled float.'},
 {id:'blackrock',name:'Black rockfish',latin:'Sebastes melanops',group:'Fish',mk:function(){return fish(.42,{k:.45,hh:.16,hw:.075,dorsal:.7});},wave:'fish',beh:'school',alt:[3,7],speed:.5,range:6,
  fact:'Schools in midwater among the kelp instead of sitting on the bottom like most rockfish. Can live around 50 years.'},
 {id:'greenling',name:'Kelp greenling',latin:'Hexagrammos decagrammus',group:'Fish',mk:function(){return fish(.4,{k:.6,hh:.11,hw:.06,dorsal:.45,dorsalX:.05});},wave:'fish',beh:'swim',alt:[.4,1.2],speed:.35,range:5,
  fact:'Males and females are coloured so differently that they look like two separate species.'},
 {id:'lingcod',name:'Lingcod',latin:'Ophiodon elongatus',group:'Fish',mk:function(){return fish(1,{k:.48,hh:.085,hw:.065,head:1.25,dorsal:.5,dorsalX:0,pec:.9});},wave:'fish',beh:'rest',alt:[.12,.12],speed:.2,range:7,
  fact:'Neither a ling nor a cod: it is a greenling. Males guard the egg mass for weeks in winter and will charge at divers who come too close.'},
 {id:'cabezon',name:'Cabezon',latin:'Scorpaenichthys marmoratus',group:'Fish',mk:function(){return fish(.6,{k:.44,hh:.13,hw:.12,head:1.45,dorsal:.5,pec:1.3});},wave:'fish',beh:'rest',alt:[.1,.1],speed:.1,range:5,
  fact:'The name is Spanish for "big-headed". The largest sculpin on this coast, it sits still and trusts its mottled skin to hide it.'},
 {id:'ochre',scale:1.3,name:'Ochre sea star',latin:'Pisaster ochraceus',group:'Invertebrate',mk:function(){return star(5,.2,.82,.06);},beh:'still',range:4,
  fact:'The original "keystone species": the idea was born on the Washington coast, where removing this star let mussels take over the rocks.'},
 {id:'urchin',scale:1.6,name:'Purple sea urchin',latin:'Strongylocentrotus purpuratus',group:'Invertebrate',mk:function(){return urchin(.07);},beh:'still',range:3.5,
  fact:'A grazer of kelp. Where its predators disappear, urchins can mow a kelp forest down to bare rock, called an urchin barren.'},
 {id:'greenanem',scale:1.5,name:'Giant green anemone',latin:'Anthopleura xanthogrammica',group:'Invertebrate',mk:function(){return anemone(.14,.1,.8,16,.09);},wave:'sway',beh:'still',range:4,
  fact:'Part of its green comes from algae living inside its tissue, which share the sugars they make from sunlight.'},
 {id:'chiton',scale:1.4,name:'Gumboot chiton',latin:'Cryptochiton stelleri',group:'Invertebrate',mk:chiton,beh:'still',range:3.5,
  fact:'The largest chiton in the world, the size of a shoe. Its eight shell plates are hidden under leathery skin.'},
 {id:'seal',name:'Harbor seal',latin:'Phoca vitulina',group:'Mammal',mk:function(){return fish(1.5,{k:.55,hh:.17,hw:.15,head:.8,headY:.15,dorsal:0,tail:.55,pec:1});},wave:'fish',beh:'pass',alt:[3,6],speed:1.5,range:9,rare:.7,
  fact:'Curious about divers and far more graceful under water than on a beach. Can hold its breath for more than 20 minutes.'},
 {id:'gpo',name:'Giant Pacific octopus',latin:'Enteroctopus dofleini',group:'Invertebrate',mk:octopus,beh:'still',range:4,den:true,
  fact:'The largest octopus species. Three hearts, blue blood, and a life of only three to five years. By day it keeps to a den: look for a pile of crab shells outside.'},
 {id:'wolfeel',name:'Wolf eel',latin:'Anarrhichthys ocellatus',group:'Fish',mk:function(){return fish(1.7,{k:.6,hh:.05,hw:.04,head:2.3,dorsal:.5,dorsalX:-.02,tail:.6,pec:.6});},wave:'fish',beh:'still',range:4,den:true,
  fact:'Not an eel but a wolffish. Pairs can share one den for years, and its heavy jaws crush urchins and crabs.'},
 {id:'plumose',name:'Giant plumose anemone',latin:'Metridium farcimen',group:'Invertebrate',mk:function(){return plumose(.55);},wave:'sway',beh:'still',range:6,
  fact:'Can stand up to a metre tall. The feathery crown is thousands of fine tentacles combing plankton from the current.'},
 {id:'seapen',name:'Orange sea pen',latin:'Ptilosarcus gurneyi',group:'Coral',mk:function(){return seapen(.45);},wave:'sway',beh:'still',range:4.5,
  fact:'A soft coral relative: one colony of many polyps shaped like a quill pen. It glows when touched and can pull itself down into the sand.'},
 {id:'copper',name:'Copper rockfish',latin:'Sebastes caurinus',group:'Fish',mk:function(){return fish(.4,{k:.66,hh:.165,hw:.08,dorsal:.85});},wave:'fish',beh:'swim',alt:[.4,1.4],speed:.2,range:5,
  fact:'Stays close to one home reef for most of a life that can last 50 years, which makes it slow to recover from fishing.'},
 {id:'sunflower',name:'Sunflower sea star',latin:'Pycnopodia helianthoides',group:'Invertebrate',mk:function(){return star(20,.45,.86,.08);},beh:'crawl',speed:.05,range:5,rare:.5,
  fact:'Up to 24 arms and a metre across. A wasting disease that began in 2013 killed about 90 percent of them, and the species is now listed as critically endangered.'},
 {id:'lionsmane',name:'Lion\'s mane jellyfish',latin:'Cyanea capillata',group:'Invertebrate',mk:jelly,wave:'pulse',beh:'drift',alt:[4,8],speed:.12,range:7,
  fact:'The largest jellyfish species. Its tentacles trail for metres and still sting when broken off, so divers give it room.'},
 {id:'dungeness',scale:1.4,name:'Dungeness crab',latin:'Metacarcinus magister',group:'Invertebrate',mk:function(){return crab(.22,.6);},beh:'crawl',speed:.12,range:4,
  fact:'Named for Dungeness, Washington. It buries itself in sand with only its eyes showing.'},
 {id:'nudibranch',name:'Opalescent nudibranch',latin:'Hermissenda crassicornis',group:'Invertebrate',mk:nudi,beh:'still',range:2.4,scale:2.2,
  fact:'A sea slug the length of a finger. It eats stinging hydroids and stores their stinging cells in the tips on its own back.'},
 {id:'ratfish',name:'Spotted ratfish',latin:'Hydrolagus colliei',group:'Fish',mk:function(){return fish(.7,{k:.74,hh:.09,hw:.07,head:1.5,dorsal:.9,dorsalX:.14,tail:.25,pec:1.9});},wave:'fish',beh:'swim',alt:[.5,1.5],speed:.3,range:5.5,
  fact:'A chimaera, a distant cousin of sharks, that "flies" on its large pectoral fins. One of the most abundant fish in Puget Sound.'},
 {id:'cupcoral',scale:1.6,name:'Orange cup coral',latin:'Balanophyllia elegans',group:'Coral',mk:cupcoral,beh:'still',range:3,
  fact:'A true stony coral living in cold water. Each cup is a single polyp about a centimetre wide, not a colony.'},
 {id:'cloudsponge',name:'Cloud sponge',latin:'Aphrocallistes vastus',group:'Invertebrate',mk:sponge,beh:'still',range:7,
  fact:'A glass sponge with a skeleton of silica. Reefs built by glass sponges were thought to have died out at least 40 million years ago, until living ones were found off British Columbia in 1987.'},
 {id:'softcoral',scale:1.5,name:'Sea strawberry',latin:'Gersemia rubiformis',group:'Coral',mk:softcoral,wave:'sway',beh:'still',range:3.5,
  fact:'A soft coral with no hard skeleton. The colony pulls its polyps in and shrinks to a knobbly lump when disturbed.'},
 {id:'sixgill',name:'Bluntnose sixgill shark',latin:'Hexanchus griseus',group:'Fish',mk:function(){return fish(3.4,{k:.52,hh:.075,hw:.06,head:1.15,dorsal:.35,dorsalX:-.2,tail:1.9,tailLo:.5,pec:.8});},wave:'fish',beh:'pass',alt:[1.5,3],speed:.55,range:10,rare:.5,
  fact:'Six gill slits where most sharks have five. It spends the day in deep water and is among the largest sharks a diver can meet here.'},
 {id:'basket',scale:1.4,name:'Basket star',latin:'Gorgonocephalus eucnemis',group:'Invertebrate',mk:basket,wave:'sway',beh:'still',range:4,
  fact:'Five arms that branch again and again into a net, which it unfurls into the current to catch plankton.'},
 {id:'yelloweye',name:'Yelloweye rockfish',latin:'Sebastes ruberrimus',group:'Fish',mk:function(){return fish(.6,{k:.8,hh:.17,hw:.085,dorsal:.8});},wave:'fish',beh:'swim',alt:[.4,1.2],speed:.15,range:6,
  fact:'One of the longest-lived fish on the coast: individuals older than 100 years have been recorded. A fish caught today may have hatched before radio.'},
 {id:'kingcrab',scale:1.2,name:'Puget Sound king crab',latin:'Echidnocerus cibarius',group:'Invertebrate',mk:function(){return crab(.28,.72,true);},beh:'still',range:4,
  fact:'Folds its legs tight against its knobbly shell so that it looks like part of the rock. Juveniles are bright orange.'}
];
var SP={};SPECIES.forEach(function(s,i){s.ix=i;SP[s.id]=s;});
var HUE={bullkelp:[150,135,45],blackrock:[95,100,115],greenling:[175,125,75],lingcod:[135,140,100],cabezon:[165,100,75],ochre:[235,130,45],urchin:[150,80,205],greenanem:[70,215,135],chiton:[175,80,55],seal:[170,170,178],
 gpo:[220,90,65],wolfeel:[135,145,160],plumose:[250,250,245],seapen:[255,140,40],copper:[215,135,75],sunflower:[245,130,70],lionsmane:[235,135,60],dungeness:[190,120,135],nudibranch:[255,185,90],ratfish:[190,180,155],cupcoral:[255,135,40],
 cloudsponge:[250,245,215],softcoral:[250,95,120],sixgill:[135,140,135],basket:[245,210,170],yelloweye:[255,120,40],kingcrab:[245,105,40]};

/* ================= Dive sites ================= */
var SITES={
 kelp:{name:'Orford Reef',where:'Kelp forest, southern Oregon coast',temp:10,vis:9,kd:17,tint:[42,118,98],floor:[168,158,120],range:'6 to 18 m',level:'Easiest',seed:11,
  say:'A bright, shallow forest of bull kelp over rocky reef. Plenty of light and plenty of fish.',
  depth:function(x,z){return clamp(11+z*.06+5*(fbm(x*.035+3,z*.035)-.5)-4.2*smooth(.55,.85,vnoise(x*.12,z*.12+5))-2*smooth(.6,.9,vnoise(x*.3+8,z*.3)),5.5,19);},
  life:{bullkelp:[46,5,16],blackrock:[10,7,16],greenling:[4,6,16],lingcod:[2,10,19],cabezon:[2,8,17],ochre:[9,5,14],urchin:[16,6,18],greenanem:[9,5,13],chiton:[4,6,16],seal:[1,6,14]},rocks:34},
 wall:{name:'Sund Rock',where:'Rocky wall, Hood Canal, Washington',temp:9,vis:7,kd:11,tint:[34,98,70],floor:[140,138,118],range:'8 to 28 m',level:'Intermediate',seed:23,
  say:'A stepped rock wall dropping to a sand flat. Dim green water, and dens worth checking with a light.',
  depth:function(x,z){var s=smooth(-14,20,z+7*(fbm(x*.045,z*.045+9)-.5)),q=s*4,f=q-Math.floor(q);s=(Math.floor(q)+smooth(.45,1,f))/4;return clamp(8+19.5*s+1.2*(fbm(x*.1+2,z*.1)-.5),6,28.5);},
  life:{gpo:[1,12,24],wolfeel:[1,14,25],plumose:[14,9,26],seapen:[10,25.5,29],copper:[6,9,25],sunflower:[1,10,26],lionsmane:[2,8,20],dungeness:[4,24,29],nudibranch:[5,9,22],ratfish:[3,24,29],cupcoral:[7,9,24],lingcod:[1,12,26]},rocks:40},
 reef:{name:'Halkett Bay',where:'Glass sponge reef, Howe Sound, British Columbia',temp:8,vis:11,kd:12.5,tint:[26,84,96],floor:[128,132,128],range:'20 to 38 m',level:'Advanced',seed:37,
  say:'Deep, cold and dark. Mounds of living glass sponge that exist almost nowhere else. Bottom time is short: bring a light.',
  depth:function(x,z){return clamp(28+z*.13-3.2*smooth(.5,.8,fbm(x*.05+4,z*.05+1))+1.5*(fbm(x*.13,z*.13+6)-.5),19.5,38.5);},
  life:{cloudsponge:[16,22,37],softcoral:[10,21,36],cupcoral:[5,21,34],sixgill:[1,28,38],basket:[5,22,36],yelloweye:[4,24,37],kingcrab:[3,22,36],plumose:[7,21,36],ratfish:[2,28,38],lingcod:[1,22,34]},rocks:26}
};
var GEAR={
 suit:{wet:{name:'7 mm wetsuit',say:'Simple and free-swimming, but it compresses with depth and you chill sooner.',warm:34,speed:1.35,squeeze:1},
       dry:{name:'Drysuit',say:'Keeps you warm for a long dive. Bulkier, so you swim a little slower.',warm:80,speed:1.15,squeeze:0}},
 tank:{s63:{name:'Aluminium 63',say:'Small and light. A short dive.',litres:9,bar:207},
       s80:{name:'Aluminium 80',say:'The standard rental tank.',litres:11.1,bar:207},
       s100:{name:'Steel 100',say:'More gas for longer or deeper dives.',litres:12.9,bar:237}},
 light:{none:{name:'No light',say:'Fine in shallow, bright water. You will miss anything in a den.',cone:0,reach:0},
        spot:{name:'Primary torch',say:'A narrow beam that reaches far.',cone:.24,reach:11},
        wide:{name:'Wide video light',say:'A broad, soft pool of light at close range.',cone:.52,reach:5.5}}
};
var TIMEX=6;   /* dive time runs this many times faster than real time */
var NDL=[[9,300],[10,219],[12,147],[14,98],[16,72],[18,56],[20,45],[22,37],[25,29],[30,20],[35,14],[40,9]];
function ndl(d){if(d<9)return 1e9;for(var i=1;i<NDL.length;i++)if(d<=NDL[i][0])return lerp(NDL[i-1][1],NDL[i][1],(d-NDL[i-1][0])/(NDL[i][0]-NDL[i-1][0]));return 9;}

/* ================= Renderer ================= */
var R=null,FOV=1.12,NEAR=.12;
function target(w,h){var n=w*h,r={W:w,H:h,n:n,F:(h/2)/Math.tan(FOV/2),zb:new Float32Array(n),cA:new Float32Array(n),cT:new Float32Array(n),fg:new Float32Array(n),id:new Uint16Array(n),cone:new Float32Array(n),coneR:-1};return r;}
var cam={x:0,y:0,z:0,yaw:0,pitch:0},cyw=1,syw=0,cp=1,sp=0,sunC=[0,1,0];
var env={vis:9,kd:17,torch:0,att:.02,under:true,dim:1};
function setCam(){cyw=Math.cos(cam.yaw);syw=Math.sin(cam.yaw);cp=Math.cos(cam.pitch);sp=Math.sin(cam.pitch);
  var sx=.52,sy=.68,sz=.52,rx=sx*cyw-sz*syw,fz=sx*syw+sz*cyw;sunC[0]=rx;sunC[1]=sy*cp-fz*sp;sunC[2]=fz*cp+sy*sp;}
function clear(){R.zb.fill(0);R.cA.fill(0);R.cT.fill(0);R.fg.fill(0);R.id.fill(0);}
var CV=new Float32Array(9000);   /* camera-space vertices of the mesh being drawn */
function fill(ax,ay,az,bx,by,bz,gx,gy,gz,vA,vT,fog,id){
  var W=R.W,H=R.H,F=R.F,ia=1/az,ib=1/bz,ig=1/gz;
  ax=W/2+ax*ia*F;ay=H/2-ay*ia*F;bx=W/2+bx*ib*F;by=H/2-by*ib*F;gx=W/2+gx*ig*F;gy=H/2-gy*ig*F;
  var area=(bx-ax)*(gy-ay)-(by-ay)*(gx-ax);if(!area)return;
  var x0=Math.max(0,Math.floor(Math.min(ax,bx,gx))),x1=Math.min(W-1,Math.ceil(Math.max(ax,bx,gx))),y0=Math.max(0,Math.floor(Math.min(ay,by,gy))),y1=Math.min(H-1,Math.ceil(Math.max(ay,by,gy)));
  if(x1<x0||y1<y0)return;
  var inv=1/area,x,y,zb=R.zb,cA=R.cA,cT=R.cT,fg=R.fg,idb=R.id;
  for(y=y0;y<=y1;y++){var qy=y+.5,row=y*W;
    for(x=x0;x<=x1;x++){var qx=x+.5,w0=((bx-qx)*(gy-qy)-(by-qy)*(gx-qx))*inv,w1=((gx-qx)*(ay-qy)-(gy-qy)*(ax-qx))*inv,w2=1-w0-w1;
      if(w0<0||w1<0||w2<0)continue;
      var iz=w0*ia+w1*ib+w2*ig,j=row+x;if(iz>zb[j]){zb[j]=iz;cA[j]=vA;cT[j]=vT;fg[j]=fog;idb[j]=id;}
    }}
}
var CL=new Float32Array(12);
function triCam(ax,ay,az,bx,by,bz,gx,gy,gz,k,id,two,dim,wy){
  var na=az<NEAR,nb=bz<NEAR,ng=gz<NEAR;if(na&&nb&&ng)return;
  var ux=bx-ax,uy=by-ay,uz=bz-az,vx=gx-ax,vy=gy-ay,vz=gz-az,nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  var mx=(ax+bx+gx)/3,my=(ay+by+gy)/3,mz=(az+bz+gz)/3,facing=-(nx*mx+ny*my+nz*mz);
  if(facing<=0){if(!two)return;nx=-nx;ny=-ny;nz=-nz;facing=-facing;}
  var nl=Math.sqrt(nx*nx+ny*ny+nz*nz)||1,dist=Math.sqrt(mx*mx+my*my+mz*mz)||.01;
  var fog=Math.exp(-dist/env.vis),sd=Math.max(0,(nx*sunC[0]+ny*sunC[1]+nz*sunC[2])/nl);
  var amb=env.under?Math.exp(Math.min(0,wy)/env.kd):1;
  var vA=k*amb*(.25+.95*sd*sd)*dim*fog,vT=env.torch?k*env.torch*(.25+.75*facing/(nl*dist))/(1+env.att*dist*dist)*fog:0;
  if(!(na||nb||ng))return fill(ax,ay,az,bx,by,bz,gx,gy,gz,vA,vT,fog,id);
  /* clip against the near plane */
  var X=[ax,bx,gx],Y=[ay,by,gy],Z=[az,bz,gz],n=0,i;
  for(i=0;i<3;i++){var j=(i+1)%3,ii=Z[i]>=NEAR,jj=Z[j]>=NEAR;
    if(ii){CL[n*3]=X[i];CL[n*3+1]=Y[i];CL[n*3+2]=Z[i];n++;}
    if(ii!==jj){var t=(NEAR-Z[i])/(Z[j]-Z[i]);CL[n*3]=X[i]+(X[j]-X[i])*t;CL[n*3+1]=Y[i]+(Y[j]-Y[i])*t;CL[n*3+2]=NEAR;n++;}}
  if(n>=3)fill(CL[0],CL[1],CL[2],CL[3],CL[4],CL[5],CL[6],CL[7],CL[8],vA,vT,fog,id);
  if(n===4)fill(CL[0],CL[1],CL[2],CL[6],CL[7],CL[8],CL[9],CL[10],CL[11],vA,vT,fog,id);
}
/* P: world-space vertices; T: triangle indices; K: brightness per triangle */
function drawMesh(P,nv,T,K,id,two,dim){
  var i,o;if(nv*3>CV.length)CV=new Float32Array(nv*3+300);
  for(i=0,o=0;i<nv;i++,o+=3){var dx=P[o]-cam.x,dy=P[o+1]-cam.y,dz=P[o+2]-cam.z,rx=dx*cyw-dz*syw,fz=dx*syw+dz*cyw;CV[o]=rx;CV[o+1]=dy*cp-fz*sp;CV[o+2]=fz*cp+dy*sp;}
  for(i=0;i<K.length;i++){var a=T[i*3]*3,b=T[i*3+1]*3,c=T[i*3+2]*3;
    triCam(CV[a],CV[a+1],CV[a+2],CV[b],CV[b+1],CV[b+2],CV[c],CV[c+1],CV[c+2],K[i],id,two,dim,P[a+1]);}
}
function coneFor(r){if(R.coneR===r)return;R.coneR=r;var W=R.W,H=R.H,x,y;
  for(y=0;y<H;y++)for(x=0;x<W;x++){var d=Math.hypot(x-W/2+.5,y-H/2+.5)/(H*Math.max(.01,r));R.cone[y*W+x]=r?(d<.55?1:d<1.25?1-smooth(.55,1.25,d):0):0;}}
/* ---------- Picture styles ----------
   The renderer keeps, for every pixel, how much daylight and torchlight it gets and which object it
   belongs to. A style decides how many pixels there are and how those values become a colour. */
var STYLES={
  crt:{name:'Terminal',mode:'mono1',px:44000},
  tone:{name:'Four-tone',mode:'mono4',px:120000},
  gray:{name:'Smooth monochrome',mode:'gray',px:210000},
  retro:{name:'Retro colour',mode:'pal',px:120000},
  full:{name:'Full colour',mode:'full',px:260000},
  sepia:{name:'Old film',mode:'pal',px:120000,film:1,keep:0},
  sepiat:{name:'Hand-tinted film',mode:'pal',px:120000,film:1,keep:.3}
};
/* Old film: sepia stock with grain, flicker, dust, scratches and dark corners. The damage changes 12 times a second, like frames going past. */
var film={n:-1,flick:1,scr:[],dust:[]};
function filmTick(t,W,H){var n=still?0:Math.floor(t*12);if(n===film.n)return;film.n=n;var r=rng(n*7919+13),i;
  film.flick=still?1:.93+r()*.11;film.scr=film.scr.filter(function(s){return --s[1]>0;});
  if(r()<.09&&film.scr.length<2)film.scr.push([Math.floor(r()*W),2+Math.floor(r()*7),r()<.7?1:-1,r()*6]);
  film.dust=[];var nd=r()<.5?0:1+Math.floor(r()*3);for(i=0;i<nd;i++)film.dust.push([r()*W,r()*H,1+r()*2.4,r()<.75?-1:1]);
  if(still){film.scr=[[Math.floor(W*.71),9,1,2]];film.dust=[[W*.2,H*.3,2,-1],[W*.83,H*.62,1.5,-1]];}}

var STYLE=STYLES.sepiat,PAL4=[0xff0d0f0c,0xff535852,0xff9fa6a0,0xffeef5f2];
var COL=new Float32Array(600*3),CA=new Float32Array(600*3),WAT=[40,110,95];
function setCol(id,c){COL[id*3]=c[0];COL[id*3+1]=c[1];COL[id*3+2]=c[2];}
/* Colour drains out of things with depth (red first); a torch brings it back. */
function tint(depthCam,n){var s0=env.under?clamp(depthCam/26,0,.7):0,m=Math.max(WAT[0],WAT[1],WAT[2]),i;
  for(i=0;i<n;i++){var s=i>=10?s0*.6:s0,r=COL[i*3],g=COL[i*3+1],b=COL[i*3+2],l=.3*r+.59*g+.11*b;CA[i*3]=r*(1-s)+l*WAT[0]/m*s;CA[i*3+1]=g*(1-s)+l*WAT[1]/m*s;CA[i*3+2]=b*(1-s)+l*WAT[2]/m*s;}}
function compose(px,t,depthCam,flash){
  var W=R.W,H=R.H,F=R.F,cA=R.cA,cT=R.cT,fg=R.fg,idb=R.id,cone=R.cone,x,y,j,mode=STYLE.mode,mono=mode==='mono1'||mode==='mono4'||mode==='gray';
  var ambCam=env.under?Math.exp(-depthCam/env.kd):1,shallow=env.under?clamp(1-depthCam/14,0,1):0,rs=240/W,thick=W>400;
  if(!mono)tint(depthCam,Math.min(600,nextId+1));
  var fm=STYLE.film?1:0,keep=STYLE.keep||0,fseed=0,cx2=W/2,cy2=H/2,vr=1/(cx2*cx2+cy2*cy2);if(fm){filmTick(t,W,H);fseed=Math.imul(film.n+1,1274126177);
    if(!R.wear){R.wear=new Float32Array(R.n);for(y=0;y<H;y++)for(x=0;x<W;x++){var dx2=x-cx2,dy2=y-cy2,vd=(dx2*dx2+dy2*dy2)*vr;R.wear[y*W+x]=(1.06-.62*vd*vd-.18*vd)*(.88+.24*vnoise(x*rs*.018+3,y*rs*.03));}}}
  var wear=R.wear;
  var wr=WAT[0]*2,wg=WAT[1]*2,wb=WAT[2]*2;
  for(y=0;y<H;y++){
    var e=cam.pitch+Math.atan((H/2-y-.5)/F),se=Math.sin(e),bg;
    if(env.under)bg=ambCam*(se>0?.07+.75*se*se*se:.07*(1+se)*(1+se));else bg=se>0?1.15-1.1*Math.sqrt(se):.04;
    if(!mono&&env.under)bg=ambCam*(se>0?.16+.8*se*se:.16*(1+se));
    for(x=0;x<W;x++){j=y*W+x;var f=fg[j],la=cA[j],lt=cT[j]*cone[j],bgv=bg*(1-f),edge=0;
      if(env.under&&se>.05&&shallow>0&&f<.5)bgv+=shallow*ambCam*.5*se*(mode==='mono1'?Math.max(0,Math.sin(x*rs*.21+Math.sin(y*rs*.13+t*1.1)*2.2+t*1.7)):1.3*smooth(.5,.78,vnoise(x*rs*.045+t*.22,y*rs*.09-t*.08)))*(1-f);
      if(x<W-1&&y<H-1&&(idb[j]!==idb[j+1]||idb[j]!==idb[j+W]||(thick&&x>0&&y>0&&(idb[j]!==idb[j-1]||idb[j]!==idb[j-W])))){
        var fo=Math.max(f,fg[j+1],fg[j+W]),li=env.under?Math.min(1,ambCam*1.6+(env.torch?cone[j]*1.3:0)):1,live=idb[j]>=10||idb[j+1]>=10||idb[j+W]>=10;
        edge=live?(fo>.2&&li>.12?1.2:fo*li*2.2):fo*fo*li*1.05;}
      var th=(B4[(y&3)*4+(x&3)]+.5)/16,fl=flash?flash*hash2(x+t*60,y-t*40):0;
      if(mono){var v=Math.max(la+lt+bgv,edge)+fl;
        if(mode==='mono1')px[j]=v>th?INK:WATER;
        else if(mode==='mono4'){v=Math.pow(clamp(v,0,1),.55)*3;var q=Math.floor(v);if(q<3&&v-q>th)q++;px[j]=PAL4[q];}
        else{v=Math.pow(clamp(v,0,1),.52);px[j]=0xff000000|((12+226*v)<<16)|((15+230*v)<<8)|(13+229*v);}
      }else{var ls=la+lt,gm=ls>1e-4?Math.pow(Math.min(1,ls),.52)/ls:0;la*=gm;lt*=gm;bgv=Math.pow(Math.min(1,bgv),.62);var o=idb[j]*3,g2=1.25,r=(la*CA[o]+lt*COL[o])*g2+bgv*wr,g=(la*CA[o+1]+lt*COL[o+1])*g2+bgv*wg,b=(la*CA[o+2]+lt*COL[o+2])*g2+bgv*wb;
        if(!env.under){r=la*COL[o]*1.15+bgv*190;g=la*COL[o+1]*1.15+bgv*215;b=la*COL[o+2]*1.15+bgv*235;}
        if(edge){var eb=mode==='full'?edge*55:edge*110;r+=eb;g+=eb;b+=eb;}
        if(fl){r+=fl*255;g+=fl*255;b+=fl*255;}
        r=r>255?255:r;g=g>255?255:g;b=b>255?255:b;
        if(fm){var l=(.3*r+.59*g+.11*b),hn=Math.imul(x,374761393)+Math.imul(y,668265263)+fseed|0;hn=Math.imul(hn^(hn>>>13),1274126177);var gr=((hn^(hn>>>16))&255)/255-.5;
          l=(l*wear[j]+10)*film.flick+gr*(34+l*.1);
          l=l<0?0:l>255?255:l;var u=l/255,sr=18+u*(u<.5?250:236)+(u>.5?7:0),sg=11+u*u*38+u*184,sb=6+u*u*70+u*112;sr=sr>250?250:sr;
          if(keep){var kk=keep*(l/(.3*r+.59*g+.11*b+1));kk=kk>1?1:kk;r=sr*(1-keep)+r*kk;g=sg*(1-keep)+g*kk;b=sb*(1-keep)+b*kk;}else{r=sr;g=sg;b=sb;}}
        if(mode==='pal'){var k5=5/255,tq=th-.5;r=clamp(Math.round(r*k5+tq),0,5)*51;g=clamp(Math.round(g*k5+tq),0,5)*51;b=clamp(Math.round(b*k5+tq),0,5)*51;}
        px[j]=0xff000000|(b<<16)|(g<<8)|r;}
    }}
  if(fm){var si,di;                               /* scratches and dust sit on top of the picture */
    for(si=0;si<film.scr.length;si++){var sc=film.scr[si];for(y=0;y<H;y++){if(hash2(y,sc[3])<.18)continue;x=sc[0]+Math.round(Math.sin(y*.045+sc[3])*1.3);if(x>=0&&x<W)px[y*W+x]=sc[2]>0?0xffaadcf0:0xff0a1420;}}
    for(di=0;di<film.dust.length;di++){var du=film.dust[di],rr2=Math.ceil(du[2]),ax,ay;for(ay=-rr2;ay<=rr2;ay++)for(ax=-rr2;ax<=rr2;ax++){x=Math.round(du[0])+ax;y=Math.round(du[1])+ay;if(ax*ax+ay*ay<=du[2]*du[2]&&x>=0&&y>=0&&x<W&&y<H)px[y*W+x]=du[3]>0?0xffaadcf0:0xff0a1420;}}}
}

/* ================= World ================= */
var CS=2.5,GN=60,HALF=GN*CS/2,G=null,GK=null,site=null,objs=[],rocks=[],snow=[],boatMesh=null,lineP=null,nextId=10;
function gh(x,z){                              /* height of the sea floor (negative: metres below the surface) */
  var fx=clamp((x+HALF)/CS,0,GN-.001),fz=clamp((z+HALF)/CS,0,GN-.001),ix=Math.floor(fx),iz=Math.floor(fz),u=fx-ix,v=fz-iz,i=iz*(GN+1)+ix;
  return u+v<1?G[i]+(G[i+1]-G[i])*u+(G[i+GN+1]-G[i])*v:G[i+GN+2]+(G[i+GN+1]-G[i+GN+2])*(1-u)+(G[i+1]-G[i+GN+2])*(1-v);
}
function inst(mesh,x,y,z,yaw,s){var o={mesh:mesh,x:x,y:y,z:z,yaw:yaw,s:s||1,nv:mesh.v.length/3,T:mesh.t,K:mesh.k,P:new Float32Array(mesh.v.length),rad:0,t0:Math.random()*40};
  for(var i=0,m=0;i<mesh.v.length;i+=3)m=Math.max(m,Math.hypot(mesh.v[i],mesh.v[i+1],mesh.v[i+2]));o.rad=m*o.s;return o;}
function pose(o,t){                            /* local shape -> world, with the animal's own movement */
  var V=o.mesh.v,P=o.P,s=o.s,c=Math.cos(o.yaw),sn=Math.sin(o.yaw),w=o.wave,i,tt=t+o.t0;
  for(i=0;i<V.length;i+=3){var lx=V[i],ly=V[i+1],lz=V[i+2];
    if(w==='fish'){var q=clamp((o.len*.5-lx)/o.len,0,1);lz+=Math.sin(tt*o.wf-lx*5.5/o.len)*o.wa*o.len*q*q;}
    else if(w==='sway'){var b=Math.sin(tt*.9+ly*.5)*o.wa*Math.pow(Math.max(0,ly)/o.h,1.4);lx+=b;lz+=Math.cos(tt*.7)*.4*b;}
    else if(w==='pulse'){if(ly>-.12){var pu=1+.1*Math.sin(tt*2.2);lx*=pu;lz*=pu;ly*=1-.12*Math.sin(tt*2.2);}else{lx+=Math.sin(tt*1.4+ly*1.3)*.1*Math.pow(-ly,.8);lz+=Math.cos(tt*1.1+ly*1.1)*.08*Math.pow(-ly,.8);}}
    lx*=s;ly*=s;lz*=s;P[i]=o.x+lx*sn+lz*c;P[i+1]=o.y+ly;P[i+2]=o.z+lx*c-lz*sn;}
}
function build(key){
  site=SITES[key];var rr=rng(site.seed),i,j,x,z;
  G=new Float32Array((GN+1)*(GN+1));GK=new Float32Array(GN*GN*2);
  for(j=0;j<=GN;j++)for(i=0;i<=GN;i++)G[j*(GN+1)+i]=-site.depth(i*CS-HALF,j*CS-HALF);
  for(j=0;j<GN;j++)for(i=0;i<GN;i++){var n=fbm(i*.35+site.seed,j*.35),sl=Math.abs(G[j*(GN+1)+i]-G[(j+1)*(GN+1)+i+1]);
    var k=sl>1.2?.2+.1*n:.3+.14*n;GK[(j*GN+i)*2]=k;GK[(j*GN+i)*2+1]=k*(.9+.14*hash2(i,j));}
  objs=[];rocks=[];nextId=10;WAT=site.tint;setCol(0,[215,235,225]);setCol(1,site.floor);setCol(2,[118,116,108]);setCol(3,[70,70,78]);setCol(4,[245,245,245]);
  function spot(dmin,dmax,far){for(var q=0;q<60;q++){var a=rr()*2*PI,d=(far?10:4)+rr()*(far?36:42);x=Math.cos(a)*d;z=Math.sin(a)*d;var dp=-gh(x,z);if(dp>=dmin&&dp<=dmax)return true;}return false;}
  for(i=0;i<site.rocks*2;i++){if(!spot(0,99))continue;var s=i<site.rocks?.6+rr()*1.4:.2+rr()*.3,o=inst(boulder(i*7+site.seed),x,gh(x,z)+s*.15,z,rr()*6,s);pose(o,0);rocks.push(o);}
  Object.keys(site.life).forEach(function(id){
    var L=site.life[id],S=SP[id],n=L[0],q;if(S.rare&&rr()>S.rare)n=0;
    var school=null;
    for(q=0;q<n;q++){
      var ok,best=null;if(S.den&&rocks.length){rocks.forEach(function(r){var dp=-r.y;if(r.s>1.1&&dp>=L[1]&&dp<=L[2]+2&&!r.used&&(!best||r.s>best.s))best=r;});
          if(best){best.used=1;var a=rr()*6.28;x=best.x+Math.cos(a)*best.s*.95;z=best.z+Math.sin(a)*best.s*.95;ok=true;}else ok=spot(L[1],L[2]);}
      else if(S.beh==='school'&&school){x=school.x+(rr()-.5)*5;z=school.z+(rr()-.5)*5;ok=true;}
      else ok=spot(L[1],L[2],S.beh==='pass');
      if(!ok)continue;
      var mesh=id==='bullkelp'?kelp(Math.max(3,-gh(x,z)-.6-rr()*1.5),q*13+5):(S.mesh||(S.mesh=S.mk()));
      var sc=(S.scale||1)*(.85+rr()*.3),alt=S.alt?lerp(S.alt[0],S.alt[1],rr()):0;
      var o2=inst(mesh,x,gh(x,z)+alt,z,rr()*6.28,sc);
      o2.sp=S;o2.id=nextId++;setCol(o2.id,HUE[id]);o2.wave=S.wave||null;o2.beh=S.beh;o2.den=!!S.den;o2.alt=alt;o2.hx=x;o2.hz=z;o2.speed=(S.speed||0)*(.8+rr()*.4);o2.ph=rr()*6.28;
      o2.orbit=S.beh==='pass'?20+rr()*10:S.beh==='school'?5+rr()*3:S.beh==='crawl'?2.5+rr()*2:S.beh==='drift'?6:2.5+rr()*4;
      if(S.wave==='fish'){o2.len=0;for(var e=0;e<mesh.v.length;e+=3)o2.len=Math.max(o2.len,mesh.v[e]*2);o2.wf=S.beh==='rest'||S.den?1.6:4+rr()*2;o2.wa=S.beh==='rest'||S.den?.02:.07;}
      if(S.wave==='sway'){o2.h=0;for(var e2=1;e2<mesh.v.length;e2+=3)o2.h=Math.max(o2.h,mesh.v[e2]);o2.wa=id==='bullkelp'?.9:o2.h*.16;}
      if(S.beh==='school'&&!school)school={x:x,z:z};
      if(S.beh==='school'){o2.hx=school.x;o2.hz=school.z;}
      if(S.den&&best){o2.yaw=Math.atan2(x-best.x,z-best.z);}
      pose(o2,0);objs.push(o2);
    }
  });
  /* the boat's hull overhead and its anchor line */
  var bm=new Mesh();ell(bm,0,-.25,0,1.6,.55,4.2,.3,8,4);boatMesh=inst(bm,0,0,-2,0,1);pose(boatMesh,0);
  var lm=new Mesh(),bot=gh(1.5,3);tube(lm,0,-.3,1.8,1.5,bot+.1,3,.03,.03,4,1);ell(lm,1.5,bot+.25,3,.3,.22,.3,.6,6,3);lineP=inst(lm,0,0,0,0,1);lineP.P.set(lm.v);
  snow=[];for(i=0;i<90;i++)snow.push([(rr()-.5)*16,(rr()-.5)*10,(rr()-.5)*16,rr()*6.28]);
}
function step(o,t,dt){
  var b=o.beh,a;
  if(b==='swim'||b==='school'||b==='pass'||b==='crawl'||b==='drift'){
    var w=o.speed/o.orbit;a=o.ph+t*w;var nx=o.hx+Math.cos(a)*o.orbit,nz=o.hz+Math.sin(a)*o.orbit*(b==='pass'?.55:.8);
    if(b==='swim'||b==='school'){nx+=Math.sin(t*.23+o.ph*3)*1.2;nz+=Math.cos(t*.19+o.ph*2)*1.2;}
    o.yaw=Math.atan2(nx-o.x,nz-o.z);if(Math.hypot(nx-o.x,nz-o.z)<1e-5)o.yaw=o.ph;o.x=nx;o.z=nz;
    var fl=gh(nx,nz);o.y=b==='crawl'?fl:Math.min(-1.2,fl+o.alt+(b==='crawl'?0:Math.sin(t*.4+o.ph)*.5));
  }
}
var TV=new Float32Array((GN+1)*(GN+1)*3),TS=new Uint8Array((GN+1)*(GN+1));
function drawTerrain(){
  var reach=Math.min(HALF,env.vis*3.2+6),i0=clamp(Math.floor((cam.x-reach+HALF)/CS),0,GN),i1=clamp(Math.ceil((cam.x+reach+HALF)/CS),0,GN),j0=clamp(Math.floor((cam.z-reach+HALF)/CS),0,GN),j1=clamp(Math.ceil((cam.z+reach+HALF)/CS),0,GN),i,j;
  for(j=j0;j<=j1;j++)for(i=i0;i<=i1;i++){var g=j*(GN+1)+i,dx=i*CS-HALF-cam.x,dy=G[g]-cam.y,dz=j*CS-HALF-cam.z,rx=dx*cyw-dz*syw,fz=dx*syw+dz*cyw;TV[g*3]=rx;TV[g*3+1]=dy*cp-fz*sp;TV[g*3+2]=fz*cp+dy*sp;}
  for(j=j0;j<j1;j++)for(i=i0;i<i1;i++){var a=(j*(GN+1)+i),b=a+1,c=a+GN+1,d=c+1;
    if(TV[a*3+2]<NEAR&&TV[b*3+2]<NEAR&&TV[c*3+2]<NEAR&&TV[d*3+2]<NEAR)continue;
    var k=GK[(j*GN+i)*2],k2=GK[(j*GN+i)*2+1];
    triCam(TV[a*3],TV[a*3+1],TV[a*3+2],TV[c*3],TV[c*3+1],TV[c*3+2],TV[b*3],TV[b*3+1],TV[b*3+2],k,1,false,1,G[a]);
    triCam(TV[b*3],TV[b*3+1],TV[b*3+2],TV[c*3],TV[c*3+1],TV[c*3+2],TV[d*3],TV[d*3+1],TV[d*3+2],k2,1,false,1,G[d]);}
}
function near(o,extra){var dx=o.x-cam.x,dy=o.y-cam.y,dz=o.z-cam.z,d=Math.hypot(dx,dy,dz);if(d>env.vis*3.4+o.rad+(extra||0))return false;
  var fz=(dx*syw+dz*cyw)*cp+dy*sp;return fz>-o.rad-1;}
function drawWorld(t,dt){
  var i,o;drawTerrain();
  for(i=0;i<rocks.length;i++){o=rocks[i];if(near(o))drawMesh(o.P,o.nv,o.T,o.K,2,true,1);}
  for(i=0;i<objs.length;i++){o=objs[i];step(o,t,dt);if(!near(o,o.sp.id==='bullkelp'?14:0))continue;if(o.wave||o.beh!=='still')pose(o,t);drawMesh(o.P,o.nv,o.T,o.K,o.id,true,o.den?.12:1.7);}
  if(near(boatMesh,8))drawMesh(boatMesh.P,boatMesh.nv,boatMesh.T,boatMesh.K,3,true,1);
  drawMesh(lineP.P,lineP.nv,lineP.T,lineP.K,4,true,1);
  /* drifting particles: they catch the torch, which is what makes the water feel thick */
  var W=R.W,H=R.H,F=R.F,amb=Math.exp(cam.y/env.kd);
  for(i=0;i<snow.length;i++){var s=snow[i];s[1]-=dt*.05;s[0]+=dt*.04*Math.sin(t*.3+s[3]);
    var dx=s[0]-cam.x,dy=s[1]-cam.y,dz=s[2]-cam.z;
    if(dx>8)s[0]-=16;else if(dx<-8)s[0]+=16;if(dy>5)s[1]-=10;else if(dy<-5)s[1]+=10;if(dz>8)s[2]-=16;else if(dz<-8)s[2]+=16;
    dx=s[0]-cam.x;dy=s[1]-cam.y;dz=s[2]-cam.z;var rx=dx*cyw-dz*syw,fz=dx*syw+dz*cyw,yc=dy*cp-fz*sp,zc=fz*cp+dy*sp;if(zc<.3)continue;
    var sx=Math.floor(W/2+rx/zc*F),sy=Math.floor(H/2-yc/zc*F);if(sx<0||sy<0||sx>=W||sy>=H)continue;var j=sy*W+sx;if(1/zc<R.zb[j])continue;
    var fo=Math.exp(-zc/env.vis);R.cA[j]+=amb*.55*fo;R.cT[j]+=env.torch*1.1/(1+env.att*zc*zc)*fo;}
}

/* ================= The boat ride ================= */
var boat=null;
function buildBoat(){
  var deck=new Mesh(),i;
  fan(deck,[[-1.5,1,-1],[1.5,1,-1],[1.3,1,4.2],[0,1,5.6],[-1.3,1,4.2]],.55);
  for(i=0;i<7;i++){var z=-.8+i*.8,w=i<6?1.45-(i>4?.2:0):0;[1,-1].forEach(function(s){tube(deck,w*s,1,z,w*s,1.75,z,.03,.03,4,.9);});}
  [1,-1].forEach(function(s){tube(deck,1.45*s,1.75,-1,1.45*s,1.75,3.3,.035,.035,4,1);tube(deck,1.45*s,1.75,3.3,0,1.85,5.5,.035,.035,4,1);});
  tube(deck,0,1,5.5,0,1.9,5.5,.04,.04,4,.9);
  ell(deck,-.9,1.35,1.2,.2,.38,.2,.35,6,4);ell(deck,-.4,1.35,1.2,.2,.38,.2,.35,6,4);            /* tanks on deck */
  var hills=new Mesh(),rr=rng(3);for(i=0;i<9;i++){var x=-260+i*62+rr()*20,h=12+rr()*26;ell(hills,x,0,430+rr()*40,60+rr()*30,h,30,.02,7,3);}
  boat={deck:inst(deck,0,0,0,0,1),hills:inst(hills,0,0,0,0,1),sea:new Float32Array(31*31*3)};
  boat.hills.P.set(hills.v);
}
function drawBoat(t,z){
  var D=boat.deck,i,j,bob=still?0:Math.sin(t*1.3)*.08;D.z=z;D.y=bob;pose(D,t);
  var S=boat.sea,N=30,c=5,ox=Math.round(cam.x/c)*c,oz=Math.round(z/c)*c;
  for(j=0;j<=N;j++)for(i=0;i<=N;i++){var x=ox+(i-N/2)*c,zz=oz+(j-6)*c,o=(j*(N+1)+i)*3,dx=x-cam.x,dy=(Math.sin(x*.21+t*1.1)*.18+Math.sin(zz*.16-t*.9)*.22+Math.sin((x+zz)*.5+t*2)*.05)-cam.y,dz=zz-cam.z,rx=dx*cyw-dz*syw,fz=dx*syw+dz*cyw;
    S[o]=rx;S[o+1]=dy*cp-fz*sp;S[o+2]=fz*cp+dy*sp;}
  for(j=0;j<N;j++)for(i=0;i<N;i++){var a=(j*(N+1)+i)*3,b=a+3,d=a+(N+1)*3,e=d+3,k=.07+.2*hash2(i+ox,j+oz);
    triCam(S[a],S[a+1],S[a+2],S[d],S[d+1],S[d+2],S[b],S[b+1],S[b+2],k,1,true,1,0);triCam(S[b],S[b+1],S[b+2],S[d],S[d+1],S[d+2],S[e],S[e+1],S[e+2],k*1.5,1,true,1,0);}
  var Hh=boat.hills;drawMesh(Hh.P,Hh.nv,Hh.T,Hh.K,5,true,1);
  drawMesh(D.P,D.nv,D.T,D.K,6,true,1);
}

/* ================= Logbook (kept in this browser only) ================= */
var KEY='dc-dive-log-v1',book={sp:{},dives:[]};
try{var raw=JSON.parse(localStorage.getItem(KEY));if(raw&&raw.sp&&raw.dives)book=raw;}catch(e){}
function saveBook(){try{localStorage.setItem(KEY,JSON.stringify(book));}catch(e){}}
function logged(){return SPECIES.filter(function(s){return book.sp[s.id];}).length;}
var thumbs={};
function thumb(S){                                             /* a small portrait of one animal, drawn with the same renderer */
  if(thumbs[S.id])return thumbs[S.id];
  var keepR=R,keepCam={x:cam.x,y:cam.y,z:cam.z,yaw:cam.yaw,pitch:cam.pitch},keepEnv={vis:env.vis,kd:env.kd,torch:env.torch,under:env.under};
  var cv=document.createElement('canvas');cv.width=96;cv.height=72;R=target(96,72);
  var mesh=S.id==='bullkelp'?kelp(5,5):(S.mesh||(S.mesh=S.mk())),o=inst(mesh,0,0,0,S.wave==='fish'?-1.1:.6,1),i,cy=0,lo=1e9,hi=-1e9;
  o.wave=null;pose(o,0);for(i=1;i<o.P.length;i+=3){lo=Math.min(lo,o.P[i]);hi=Math.max(hi,o.P[i]);}cy=(lo+hi)/2;
  var d=o.rad*1.12+.05;cam.x=0;cam.y=cy+d*.42;cam.z=-d;cam.yaw=0;cam.pitch=-.4;setCam();env.vis=1e4;env.under=false;env.torch=0;
  clear();drawMesh(o.P,o.nv,o.T,o.K,9,true,1);
  var g=cv.getContext('2d'),im=g.createImageData(96,72),px=new Uint32Array(im.data.buffer),j;
  for(j=0;j<R.n;j++){var x=j%96,y=(j/96)|0,v=R.id[j]?R.cA[j]*1.25+.1:0;if(R.id[j]&&x<95&&y<71&&(!R.id[j+1]||!R.id[j+96]))v=1;if(!R.id[j]&&x<95&&y<71&&(R.id[j+1]||R.id[j+96]))v=1;px[j]=v>(B4[(y&3)*4+(x&3)]+.5)/16?INK:WATER;}
  g.putImageData(im,0,0);
  R=keepR;cam.x=keepCam.x;cam.y=keepCam.y;cam.z=keepCam.z;cam.yaw=keepCam.yaw;cam.pitch=keepCam.pitch;env.vis=keepEnv.vis;env.kd=keepEnv.kd;env.torch=keepEnv.torch;env.under=keepEnv.under;setCam();
  return(thumbs[S.id]=cv.toDataURL());
}
function where(S){return Object.keys(SITES).filter(function(k){return SITES[k].life[S.id];}).map(function(k){return SITES[k].name;}).join(', ');}
function renderBook(el,fresh){
  el.textContent='';
  SPECIES.forEach(function(S){
    var got=book.sp[S.id],li=document.createElement('li');li.className='sp'+(got?' got':'')+(fresh&&fresh[S.id]?' new':'');
    if(got){var im=document.createElement('img');im.src=thumb(S);im.width=96;im.height=72;im.alt='';li.appendChild(im);
      var d=document.createElement('div');d.innerHTML='<h3></h3><p class="lat"></p><p class="fact"></p><p class="meta"></p>';
      d.querySelector('h3').textContent=S.name+(fresh&&fresh[S.id]?' (new)':'');d.querySelector('.lat').textContent=S.latin+' \u00b7 '+S.group;d.querySelector('.fact').textContent=S.fact;
      d.querySelector('.meta').textContent='First logged at '+got.site+', '+got.depth+' m, '+got.day+'. Seen '+got.n+(got.n===1?' time.':' times.');li.appendChild(d);}
    else{var q=document.createElement('div');q.className='unk';q.setAttribute('aria-hidden','true');q.textContent='?';li.appendChild(q);
      var d2=document.createElement('div');d2.innerHTML='<h3>Unidentified</h3><p class="meta"></p>';d2.querySelector('.meta').textContent=S.group+'. Reported at: '+where(S)+'.';li.appendChild(d2);}
    el.appendChild(li);
  });
}

/* ================= Game ================= */
var cv=$('view'),g=cv.getContext('2d'),im=null,px=null,view=null;
var state='menu',choice={suit:'wet',tank:'s80',light:'spot',site:'kelp'},D=null,keys={},look={dx:0,dy:0},stick={x:0,y:0,on:false},vert=0,paused=false,last=0,T=0,ride=null;
function fit(){var r=$('sim').getBoundingClientRect(),asp=clamp(r.width/Math.max(1,r.height),.5,2.4),w=Math.round(Math.sqrt(STYLE.px*asp)),h=Math.round(w/asp);
  if(view&&view.W===w&&view.H===h)return;view=target(w,h);cv.width=w;cv.height=h;im=g.createImageData(w,h);px=new Uint32Array(im.data.buffer);}
window.addEventListener('resize',function(){if(state==='boat'||state==='dive')fit();});
function show(id){['p-brief','p-gear','p-site','p-debrief','p-book'].forEach(function(p){$(p).hidden=p!==id;});$('sim').hidden=true;document.documentElement.classList.remove('diving');
  var h=$(id).querySelector('h1,h2');if(h){h.setAttribute('tabindex','-1');h.focus({preventScroll:true});}window.scrollTo(0,0);}
function say(text,ms,loud){var m=$('h-msg');m.textContent=text;m.className='hud msg'+(loud?' loud':'');clearTimeout(say.t);if(ms)say.t=setTimeout(function(){if(m.textContent===text)m.textContent='';},ms);}
function two(n){return(n<10?'0':'')+n;}
var ARROWS=['\u2191','\u2197','\u2192','\u2198','\u2193','\u2199','\u2190','\u2196'],COMP=['N','NE','E','SE','S','SW','W','NW'];

function startRide(){
  var S=SITES[choice.site];build(choice.site);if(!boat)buildBoat();
  state='boat';$('sim').hidden=false;document.documentElement.classList.add('diving');['p-brief','p-gear','p-site','p-debrief','p-book'].forEach(function(p){$(p).hidden=true;});
  setCol(1,[60,120,140]);setCol(5,[45,70,55]);setCol(6,[225,215,190]);
  fit();R=view;ride={t:0,z:-170,done:false};cam.x=0;cam.y=2.55;cam.z=-170;cam.yaw=0;cam.pitch=-.06;
  env.under=false;env.vis=900;env.torch=0;$('hud').hidden=true;$('ride').hidden=false;$('stride').hidden=true;$('touch').hidden=true;$('pause').hidden=true;
  $('ride-say').textContent='Running out to '+S.name+'. '+S.where+'.';
  last=0;requestAnimationFrame(frame);
}
function startDive(){
  var S=SITES[choice.site],su=GEAR.suit[choice.suit],tk=GEAR.tank[choice.tank],li=GEAR.light[choice.light];
  D={site:choice.site,air:tk.litres*tk.bar,litres:tk.litres,bar0:tk.bar,warm:1,warmMin:su.warm*(S.temp/10),squeeze:su.squeeze,speed:su.speed,light:li,lightOn:li.cone>0&&S.kd<14,
     t:0,max:0,load:0,vx:0,vy:0,vz:0,prof:[],found:{},scan:null,scanT:0,stop:0,stopDone:false,fast:0,deco:false,warned:{},end:null,splash:1,lastY:-1.6,rate:0,sayT:0};
  setCol(1,S.floor);state='dive';cam.x=0;cam.y=-1.6;cam.z=4;cam.yaw=0;cam.pitch=-.35;env.under=true;env.vis=S.vis;env.kd=S.kd;
  $('ride').hidden=true;$('hud').hidden=false;$('touch').hidden=!touchy;$('h-light').hidden=!li.cone;$('surface').hidden=true;
  say(touchy?'Left thumb swims, right thumb looks. Hold an animal in the diamond to log it.':'Click the view to look with the mouse. W A S D swim, Space up, C down. Hold an animal in the diamond to log it.',9000);
  hudCount();
}
function hudCount(){$('h-count').textContent='LOGGED '+logged()+' / '+SPECIES.length;}
function endDive(reason){
  if(!D||D.end)return;D.end=reason;if(document.pointerLockElement)document.exitPointerLock();
  var S=SITES[D.site],fresh={},names=Object.keys(D.found),mins=D.t/60,barLeft=Math.max(0,Math.round(D.air/D.litres));
  names.forEach(function(id){if(D.found[id].fresh)fresh[id]=1;});
  book.dives.unshift({day:new Date().toISOString().slice(0,10),site:S.name,max:Math.round(D.max*10)/10,min:Math.round(mins),n:names.length});book.dives=book.dives.slice(0,30);saveBook();
  state='debrief';show('p-debrief');
  $('d-title').textContent=reason==='air'?'Out of air':reason==='cold'?'Dive called: too cold':'Back on deck';
  var notes=[];
  if(reason==='air')notes.push('You ran your tank dry. Your buddy shared air and brought you up. Turn the dive with a third of your gas left, and start up no later than 50 bar.');
  if(reason==='cold')notes.push('You were too cold to continue, so your buddy ended the dive. Cold makes you breathe harder and think slower. In this water a drysuit buys a lot of time.');
  if(D.deco)notes.push('You stayed past your no-stop time. On a real dive that means mandatory decompression stops. Watch the NO-STOP figure, especially at depth.');
  if(D.fast>4)notes.push('Your ascent was too fast for about '+Math.round(D.fast*TIMEX/6)/10+' minutes of it. Come up no faster than 9 metres a minute: slower than your smallest bubbles.');
  if(reason==='up'&&D.max>10&&!D.stopDone)notes.push('You skipped the safety stop. After any dive deeper than 10 m, pause for three minutes at about 5 m.');
  if(reason==='up'&&D.max>10&&D.stopDone&&D.fast<=4&&!D.deco)notes.push('A clean profile: slow ascent, safety stop made, back with gas to spare.');
  if(reason==='abort')notes.push('You ended the dive from depth. On a real dive there is no such button: every dive ends with a slow swim up the line.');
  if(!names.length)notes.push('Nothing logged this time. Swim slowly, stay near the bottom, and hold an animal steady in the diamond until the bar fills.');
  if(!notes.length)notes.push('Back aboard with air to spare. A shallow dive like this one needs no safety stop, though making one anyway is a good habit.');
  $('d-note').textContent=notes.join(' ');
  $('d-stats').innerHTML='';[['Site',S.name],['Max depth',(Math.round(D.max*10)/10)+' m'],['Dive time',Math.floor(mins)+' min'],['Air left',barLeft+' bar'],['Logged this dive',names.length+(Object.keys(fresh).length?' ('+Object.keys(fresh).length+' new)':'')],['Logbook',logged()+' of '+SPECIES.length]]
    .forEach(function(r){var dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=r[0];dd.textContent=r[1];$('d-stats').appendChild(dt);$('d-stats').appendChild(dd);});
  var ul=$('d-found');ul.textContent='';names.forEach(function(id){var li=document.createElement('li');li.textContent=SP[id].name+(fresh[id]?' (new)':'')+', '+D.found[id].depth+' m';ul.appendChild(li);});
  if(!names.length){var li0=document.createElement('li');li0.textContent='None';ul.appendChild(li0);}
  drawProfile();
}
function drawProfile(){
  var c=$('d-prof'),W=c.width,H=c.height,q=c.getContext('2d'),d=q.createImageData(W,H),p=new Uint32Array(d.data.buffer),P=D.prof,i,x,y,maxD=Math.max(10,Math.ceil(D.max/5)*5+2);
  for(x=0;x<W;x++){var k=P.length>1?x/(W-1)*(P.length-1):0,a=P[Math.floor(k)]||0,b=P[Math.min(P.length-1,Math.floor(k)+1)]||0,dep=lerp(a,b,k-Math.floor(k)),yy=Math.round(dep/maxD*(H-4))+1;
    for(y=0;y<H;y++){var v=y<yy?(y<1?1:.12):y<=yy+1?1:.42;if(y%Math.round(5/maxD*(H-4))===1&&x%4<2)v=Math.max(v,.9);p[y*W+x]=v>(B4[(y&3)*4+(x&3)]+.5)/16?INK:WATER;}}
  q.putImageData(d,0,0);c.setAttribute('aria-label','Dive profile: down to '+(Math.round(D.max*10)/10)+' metres over '+Math.floor(D.t/60)+' minutes.');
}

function update(dt){
  var S=SITES[D.site],su=D.speed,f=0,s=0,v=vert,cold=D.warm<.25;
  if(keys.KeyW)f+=1;if(keys.KeyS)f-=1;if(keys.KeyD)s+=1;if(keys.KeyA)s-=1;if(keys.Space)v+=1;if(keys.KeyC||keys.ShiftLeft||keys.ShiftRight||keys.ControlLeft)v-=1;
  if(stick.on){f-=stick.y;s+=stick.x;}
  var kl=(keys.ArrowLeft?-1:0)+(keys.ArrowRight?1:0),ku=(keys.ArrowUp?1:0)+(keys.ArrowDown?-1:0);
  cam.yaw+=look.dx+kl*dt*1.5;cam.pitch=clamp(cam.pitch-look.dy+ku*dt*1.2,-1.45,1.45);look.dx=look.dy=0;
  var m=Math.hypot(f,s);if(m>1){f/=m;s/=m;}v=clamp(v,-1,1);
  setCam();
  var tx=(syw*cp*f+cyw*s)*su,ty=(sp*f)*su+v*1.15,tz=(cyw*cp*f-syw*s)*su,e=Math.min(1,dt*2.6);
  D.vx+=(tx-D.vx)*e;D.vy+=(ty-D.vy)*e;D.vz+=(tz-D.vz)*e;
  cam.x+=D.vx*dt;cam.y+=D.vy*dt;cam.z+=D.vz*dt;
  var far=Math.hypot(cam.x,cam.z);if(far>52){var pull=(far-52)*.6*dt/far;cam.x-=cam.x*pull;cam.z-=cam.z*pull;if(!D.warned.far||T-D.warned.far>12){D.warned.far=T;say('Strong current out here. Turn back toward the boat.',4000);}}
  var floor=gh(cam.x,cam.z)+.45;if(cam.y<floor){cam.y=floor;if(D.vy<0)D.vy=0;}if(cam.y>-.25){cam.y=-.25;if(D.vy>0)D.vy=0;}
  for(var i=0;i<rocks.length;i++){var r=rocks[i],dx=cam.x-r.x,dy=(cam.y-r.y)/.75,dz=cam.z-r.z,d=Math.hypot(dx,dy,dz),rr=r.s*1.05+.3;if(d<rr&&d>.001){var p=(rr-d)/d;cam.x+=dx*p;cam.y+=dy*p*.75;cam.z+=dz*p;}}
  var depth=-cam.y,dtm=dt*TIMEX/60,speed=Math.hypot(D.vx,D.vy,D.vz);
  D.t+=dt*TIMEX;D.max=Math.max(D.max,depth);
  /* gas: more with depth, effort and cold */
  D.air-=18*(1+depth/10)*(1+.9*Math.min(1,speed/1.3))*(cold?1.25:1)*dtm;
  /* warmth */
  D.warm-=dtm/D.warmMin*(1+D.squeeze*depth/30);
  /* nitrogen: a simple stand-in for a dive computer */
  if(depth>=9)D.load+=dtm/ndl(depth);else if(depth<6)D.load=Math.max(0,D.load-dtm/50);
  if(D.load>=1&&!D.deco){D.deco=true;say('No-stop time exceeded. Start your ascent.',6000,true);}
  /* ascent rate, metres per dive-minute */
  D.rate=lerp(D.rate,(cam.y-D.lastY)/Math.max(1e-4,dtm),Math.min(1,dt*3));D.lastY=cam.y;
  if(D.rate>10&&depth>1.5)D.fast+=dt;
  /* safety stop */
  if(D.max>10&&depth>=3&&depth<=6.5&&!D.stopDone){D.stop+=dt*TIMEX;if(D.stop>=180){D.stopDone=true;say('Safety stop complete. Surface when ready.',5000);}}
  if(D.t-(D.pt||-99)>=20){D.pt=D.t;D.prof.push(depth);}
  var bar=D.air/D.litres;
  if(bar<70&&!D.warned.a70){D.warned.a70=1;say('70 bar. Turn the dive and head for the line.',6000,true);}
  if(bar<50&&!D.warned.a50){D.warned.a50=1;say('50 bar. Ascend now.',7000,true);}
  if(D.warm<.25&&!D.warned.c){D.warned.c=1;say('You are getting cold. You will breathe harder from here.',6000,true);}
  if(depth>S.kd*1.6&&!D.lightOn&&D.light.cone&&!D.warned.l){D.warned.l=1;say('It is dark down here. Switch your light on (F).',6000);}
  if(D.air<=0)return endDive('air');if(D.warm<=0)return endDive('cold');
  $('surface').hidden=!(depth<1.2&&D.t>40);
  if(D.splash>0)D.splash=Math.max(0,D.splash-dt*1.4);
}
function scanStep(dt){
  var W=R.W,H=R.H,cx=W>>1,cy=H>>1,x,y,cnt={},best=0,bid=0,lit=0,fg=0,n=0;
  for(y=cy-5;y<=cy+5;y++)for(x=cx-5;x<=cx+5;x++){var j=y*W+x,id=R.id[j];if(id>=10){cnt[id]=(cnt[id]||0)+1;if(cnt[id]>best){best=cnt[id];bid=id;}}}
  var o=null,i;if(bid&&best>=3)for(i=0;i<objs.length;i++)if(objs[i].id===bid){o=objs[i];break;}
  var sc=$('h-scan'),bar=$('h-scanbar');
  if(!o){D.scan=null;D.scanT=0;sc.hidden=true;return;}
  for(y=cy-5;y<=cy+5;y++)for(x=cx-5;x<=cx+5;x++){var j2=y*W+x;if(R.id[j2]===bid){lit+=R.cA[j2]+R.cT[j2]*R.cone[j2];fg+=R.fg[j2];n++;}}
  lit/=n;fg/=n;var dist=Math.hypot(o.x-cam.x,o.y+o.rad*.3-cam.y,o.z-cam.z)-o.rad*.5,known=book.sp[o.sp.id]||D.found[o.sp.id];
  sc.hidden=false;
  if(D.found[o.sp.id]){$('h-scanname').textContent=o.sp.name+' \u00b7 logged';bar.style.width='100%';D.scan=null;return;}
  if(dist>o.sp.range||fg<.22){$('h-scanname').textContent=(known?o.sp.name:'Unidentified')+' \u00b7 move closer';bar.style.width='0%';D.scan=null;D.scanT=0;return;}
  var avail=Math.exp(cam.y/env.kd)*(o.den?.1:1)+(D.lightOn?env.torch/(1+env.att*dist*dist):0);
  if(avail<.16){$('h-scanname').textContent=(known?o.sp.name:'Unidentified')+' \u00b7 too dark'+(D.light.cone?(D.lightOn?', get nearer':', light on'):', needs a light');bar.style.width='0%';D.scan=null;D.scanT=0;return;}
  if(D.scan!==o.sp.id){D.scan=o.sp.id;D.scanT=0;}
  D.scanT+=dt;$('h-scanname').textContent=(known?o.sp.name:'Identifying')+' \u00b7 hold steady';bar.style.width=Math.min(100,D.scanT/1.5*100)+'%';
  if(D.scanT>=1.5){
    var first=!book.sp[o.sp.id],dep=Math.round(-cam.y);D.found[o.sp.id]={depth:dep,fresh:first};
    if(first)book.sp[o.sp.id]={site:SITES[D.site].name,depth:dep,day:new Date().toISOString().slice(0,10),n:1};else book.sp[o.sp.id].n++;
    saveBook();hudCount();D.scan=null;D.scanT=0;card(o.sp,first);
  }
}
function card(S,first){var c=$('h-card');c.hidden=false;$('c-new').textContent=first?'New species logged':'Logged again';$('c-name').textContent=S.name;$('c-lat').textContent=S.latin;$('c-fact').textContent=S.fact;
  clearTimeout(card.t);card.t=setTimeout(function(){c.hidden=true;},first?9000:4000);}
function hud(){
  var depth=-cam.y,bar=Math.max(0,D.air/D.litres),left=(1-D.load)*ndl(depth),mins=Math.floor(D.t/60);
  $('h-depth').textContent=depth.toFixed(1)+' m';$('h-max').textContent='MAX '+D.max.toFixed(1);
  $('h-time').textContent=two(mins)+':'+two(Math.floor(D.t%60));
  $('h-ns').textContent=D.deco?'NO-STOP 0':left>99?'NO-STOP 99+':'NO-STOP '+Math.max(0,Math.floor(left));$('h-ns').classList.toggle('bad',D.deco||left<5);
  $('h-air').textContent=Math.round(bar)+' BAR';$('h-airbar').style.width=clamp(bar/D.bar0*100,0,100)+'%';$('h-airbox').classList.toggle('bad',bar<50);
  $('h-warmbar').style.width=clamp(D.warm*100,0,100)+'%';$('h-warmbox').classList.toggle('bad',D.warm<.25);
  var hd=((cam.yaw*180/PI)%360+360)%360,toBoat=Math.atan2(-cam.x,-cam.z),rel=((toBoat-cam.yaw)*180/PI%360+360)%360,dist=Math.hypot(cam.x,cam.z);
  $('h-comp').textContent=COMP[Math.round(hd/45)%8]+' '+two(Math.round(hd)%360)+'\u00b0 \u00b7 BOAT '+(dist<2.5?'\u25cf':ARROWS[Math.round(rel/45)%8])+' '+Math.round(dist)+' m';
  var st=$('h-stop');if(D.max>10&&depth>=3&&depth<=6.5&&!D.stopDone){st.hidden=false;var rem=Math.max(0,180-D.stop);st.textContent='SAFETY STOP '+Math.floor(rem/60)+':'+two(Math.floor(rem%60));}else st.hidden=true;
  $('h-rate').hidden=!(D.rate>10&&depth>1.5);
  $('h-light').setAttribute('aria-pressed',D.lightOn);
}
function frame(now){
  if(state!=='boat'&&state!=='dive')return;requestAnimationFrame(frame);
  var dt=last?Math.min(.1,(now-last)/1000):.016;last=now;if(paused||document.hidden)return;T+=dt;R=view;
  if(state==='boat'){
    ride.t+=dt;var k=smooth(0,9,ride.t);ride.z=lerp(-170,-6,k);
    if(ride.jump!=null){ride.jump+=dt;var q=ride.jump/1.1;cam.z=ride.z+q*5;cam.y=2.55+Math.sin(Math.min(1,q)*PI)*.5-q*q*4.3;cam.pitch=-.06-q*.5;if(cam.y<=.1){startDive();return;}}
    else{cam.z=ride.z;cam.y=2.55+(still?0:Math.sin(T*1.3)*.08);cam.yaw+=look.dx;cam.pitch=clamp(cam.pitch-look.dy+(still?0:Math.sin(T*1.3+1)*.0012),-.6,.5);look.dx=look.dy=0;}
    if(k>=1&&!ride.done){ride.done=true;$('ride-say').textContent='On station at '+SITES[choice.site].name+'. Gear checked, air on. When you are ready, step off the stern.';$('stride').hidden=false;$('stride').focus();}
    setCam();clear();drawBoat(T,ride.z);compose(px,T,0,0);g.putImageData(im,0,0);return;
  }
  update(dt);if(state!=='dive')return;
  env.torch=D.lightOn?1.5:0;env.att=D.light.reach?1.6/(D.light.reach*D.light.reach):1;coneFor(D.lightOn?D.light.cone:0);
  var jx=0,jy=0;if(D.warm<.25&&!still){jx=(Math.random()-.5)*.012;jy=(Math.random()-.5)*.012;cam.yaw+=jx;cam.pitch+=jy;}
  setCam();clear();drawWorld(T,dt);scanStep(dt);compose(px,T,-cam.y,D.splash);g.putImageData(im,0,0);cam.yaw-=jx;cam.pitch-=jy;hud();
}

/* ================= Controls ================= */
var touchy=!!(window.matchMedia&&matchMedia('(pointer: coarse)').matches);
window.addEventListener('touchstart',function(){touchy=true;},{passive:true});
function pause(on){if(state!=='dive')return;paused=on;$('pause').hidden=!on;if(on){$('resume').focus();}else{last=0;}}
window.addEventListener('keydown',function(e){
  if(state!=='dive'&&state!=='boat')return;
  if(e.code==='Escape'){if(state==='dive')pause(!paused);return;}
  if(paused)return;
  if(e.target.closest&&e.target.closest('button')&&(e.code==='Space'||e.code==='Enter'))return;
  keys[e.code]=true;
  if(state==='dive'){if(e.code==='KeyF')toggleLight();if(e.code==='KeyL'||e.code==='KeyP')pause(true);if(e.code==='Enter'&&!$('surface').hidden)endDive('up');}
  if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].indexOf(e.code)>=0)e.preventDefault();
});
window.addEventListener('keyup',function(e){keys[e.code]=false;});
window.addEventListener('blur',function(){keys={};});
function toggleLight(){if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();if(!D||!D.light.cone)return;D.lightOn=!D.lightOn;say(D.lightOn?'Light on.':'Light off.',1500);}
cv.addEventListener('click',function(){if((state==='dive'||state==='boat')&&!touchy&&cv.requestPointerLock&&!document.pointerLockElement){try{var p=cv.requestPointerLock();if(p&&p.catch)p.catch(function(){});}catch(e){}}});
document.addEventListener('mousemove',function(e){if(document.pointerLockElement===cv&&!paused){look.dx+=e.movementX*.0024;look.dy+=e.movementY*.0024;}});
document.addEventListener('pointerlockchange',function(){if(!document.pointerLockElement&&state==='dive'&&!paused&&D&&!D.end)pause(true);});
/* touch, or dragging with a mouse when the pointer cannot be captured */
var ptr={};
cv.addEventListener('pointerdown',function(e){
  if(e.pointerType==='touch'){touchy=true;if(state==='dive')$('touch').hidden=false;}
  if(e.pointerType==='mouse'&&document.pointerLockElement===cv)return;
  var r=cv.getBoundingClientRect(),left=e.pointerType==='touch'&&state==='dive'&&e.clientX<r.left+r.width*.42;
  ptr[e.pointerId]={x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,move:left};
  if(left){stick.on=true;stick.x=stick.y=0;var k=$('knob');k.hidden=false;k.style.left=(e.clientX-r.left)+'px';k.style.top=(e.clientY-r.top)+'px';k.firstChild.style.transform='';}
  try{cv.setPointerCapture(e.pointerId);}catch(x){}e.preventDefault();
});
cv.addEventListener('pointermove',function(e){var p=ptr[e.pointerId];if(!p)return;
  if(p.move){var dx=clamp((e.clientX-p.sx)/46,-1,1),dy=clamp((e.clientY-p.sy)/46,-1,1);stick.x=dx;stick.y=dy;$('knob').firstChild.style.transform='translate('+dx*26+'px,'+dy*26+'px)';}
  else{look.dx+=(e.clientX-p.x)*.0052;look.dy+=(e.clientY-p.y)*.0052;}
  p.x=e.clientX;p.y=e.clientY;});
function up(e){var p=ptr[e.pointerId];if(!p)return;if(p.move){stick.on=false;stick.x=stick.y=0;$('knob').hidden=true;}delete ptr[e.pointerId];}
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
function hold(id,val){var b=$(id),on=function(e){vert=val;e.preventDefault();},off=function(){if(vert===val)vert=0;};
  b.addEventListener('pointerdown',on);b.addEventListener('pointerup',off);b.addEventListener('pointercancel',off);b.addEventListener('pointerleave',off);b.addEventListener('contextmenu',function(e){e.preventDefault();});}
hold('t-up',1);hold('t-down',-1);
$('h-light').addEventListener('click',toggleLight);
$('h-pause').addEventListener('click',function(){pause(true);});
$('resume').addEventListener('click',function(){pause(false);});
$('abort').addEventListener('click',function(){paused=false;$('pause').hidden=true;endDive(-cam.y<1.5?'up':'abort');});
$('surface').addEventListener('click',function(){endDive('up');});
$('stride').addEventListener('click',function(){if(ride&&ride.done&&ride.jump==null){ride.jump=0;$('stride').hidden=true;$('ride-say').textContent='';}});
$('skip-ride').addEventListener('click',function(){if(ride&&!ride.done)ride.t=9;});

/* ================= Menus ================= */
function radios(el,group,opts,extra){
  el.textContent='';Object.keys(opts).forEach(function(k){
    var o=opts[k],lab=document.createElement('label');lab.className='opt';
    lab.innerHTML='<input type="radio" name="'+group+'"><span class="oname"></span><span class="osay"></span><span class="ometa"></span>';
    var inp=lab.querySelector('input');inp.value=k;inp.checked=choice[group]===k;inp.addEventListener('change',function(){choice[group]=k;plan();});
    lab.querySelector('.oname').textContent=o.name;lab.querySelector('.osay').textContent=o.say;lab.querySelector('.ometa').textContent=extra?extra(o,k):'';el.appendChild(lab);});
}
function plan(){                                     /* a rough forecast, so the gear choice means something before you get wet */
  var S=SITES[choice.site],tk=GEAR.tank[choice.tank],su=GEAR.suit[choice.suit],li=GEAR.light[choice.light],d=(parseFloat(S.range)+parseFloat(S.range.split('to')[1]))/2;
  var gas=tk.litres*(tk.bar-50)/(18*(1+d/10)*1.45),warm=su.warm*(S.temp/10)/(1+su.squeeze*d/30),ns=ndl(d),lim=Math.min(gas,warm,ns),why=lim===gas?'gas':lim===warm?'cold':'no-stop time';
  $('plan').textContent='Forecast for '+S.name+' at about '+Math.round(d)+' m: roughly '+Math.round(lim)+' minutes, limited by '+why+'.'+(S.kd<14&&!li.cone?' This site is dark: without a light you will identify very little.':'');
}
radios($('g-suit'),'suit',GEAR.suit);radios($('g-tank'),'tank',GEAR.tank,function(o){return Math.round(o.litres*o.bar)+' litres of air at '+o.bar+' bar';});radios($('g-light'),'light',GEAR.light);
Object.keys(SITES).forEach(function(k){SITES[k].say=SITES[k].where+'. '+SITES[k].say;});
radios($('g-site'),'site',SITES,function(o){return o.level+' \u00b7 '+o.range+' \u00b7 '+o.temp+'\u00b0C \u00b7 visibility '+o.vis+' m \u00b7 '+Object.keys(o.life).length+' species reported';});
plan();
function brief(){$('b-count').textContent=logged()?'Your logbook holds '+logged()+' of '+SPECIES.length+' species.':'Your logbook is empty. '+SPECIES.length+' species are waiting.';}
brief();
$('to-gear').addEventListener('click',function(){show('p-gear');});
$('to-site').addEventListener('click',function(){show('p-site');plan();});
$('back-gear').addEventListener('click',function(){show('p-gear');});
$('go').addEventListener('click',startRide);
$('again').addEventListener('click',function(){show('p-gear');});
var bookFrom='p-brief';
function openBook(from,fresh){bookFrom=from;$('bk-count').textContent=logged()+' of '+SPECIES.length+' species identified';renderBook($('bk-list'),fresh);show('p-book');
  var dv=$('bk-dives');dv.textContent='';book.dives.slice(0,8).forEach(function(d){var li=document.createElement('li');li.textContent=d.day+' \u00b7 '+d.site+' \u00b7 '+d.max+' m \u00b7 '+d.min+' min \u00b7 '+d.n+' logged';dv.appendChild(li);});
  $('bk-dives-h').hidden=!book.dives.length;}
$('open-book').addEventListener('click',function(){openBook('p-brief');});
$('d-book').addEventListener('click',function(){var fresh={};if(D)Object.keys(D.found).forEach(function(id){if(D.found[id].fresh)fresh[id]=1;});openBook('p-debrief',fresh);});
$('bk-back').addEventListener('click',function(){show(bookFrom);brief();});
$('bk-clear').addEventListener('click',function(){if(confirm('Erase your logbook on this device? This cannot be undone.')){book={sp:{},dives:[]};saveBook();openBook(bookFrom);brief();}});
try{var qs=new URLSearchParams(location.search).get('style');if(qs&&STYLES[qs])STYLE=STYLES[qs];}catch(e){}
window.__dive={styles:STYLES,setStyle:function(k){if(STYLES[k]){STYLE=STYLES[k];view=null;if(state==='boat'||state==='dive')fit();}},bench:function(n){var t0=performance.now(),i;R=view;for(i=0;i<n;i++){setCam();clear();drawWorld(T,0);compose(px,T,-cam.y,0);}return(performance.now()-t0)/n;},state:function(){return state;},D:function(){return D;},cam:cam,objs:function(){return objs;},book:function(){return book;},gh:function(x,z){return gh(x,z);},choice:choice,SPECIES:SPECIES,end:endDive};
})();
