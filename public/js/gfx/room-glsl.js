// GLSL-Bausteine des Raums: Rauschen und prozedurale Materialfunktionen (Einheiten: Meter, Höhe in Millimetern).

export const NOISE = /* glsl */`
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
float h1(int a){ return float(pcg(uint(a))&0xffffffu)/16777215.0; }
float h2(ivec2 p,int s){ return float(pcg(uint(p.x)+pcg(uint(p.y)+pcg(uint(s))))&0xffffffu)/16777215.0; }
vec2 h22(ivec2 p,int s){ uint a=pcg(uint(p.x)+pcg(uint(p.y)+pcg(uint(s)))); uint b=pcg(a); return vec2(float(a&0xffffffu),float(b&0xffffffu))/16777215.0; }
float vn(vec2 p,int s){ vec2 f=fract(p); ivec2 i=ivec2(floor(p)); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h2(i,s),h2(i+ivec2(1,0),s),f.x),mix(h2(i+ivec2(0,1),s),h2(i+ivec2(1,1),s),f.x),f.y); }
float vn1(float x,int s){ float f=fract(x); int i=int(floor(x)); f=f*f*(3.-2.*f); return mix(h2(ivec2(i,0),s),h2(ivec2(i+1,0),s),f); }
const mat2 R2=mat2(.8,-.6,.6,.8);
float fbm(vec2 p,int s,int o){ float a=.5,r=0.,w=0.; for(int i=0;i<o;i++){ r+=a*vn(p,s+i*17); w+=a; a*=.5; p=R2*p*2.03; } return r/w; }
float fbmA(vec2 p,int s,int o){ float a=.5,r=0.,w=0.; for(int i=0;i<o;i++){ r+=a*vn(p,s+i*17); w+=a; a*=.55; p*=2.07; } return r/w; }
float ridged(vec2 p,int s,int o){ float a=.5,r=0.,w=0.; for(int i=0;i<o;i++){ float n=1.-abs(vn(p,s+i*17)*2.-1.); r+=a*n*n; w+=a; a*=.5; p=R2*p*2.03; } return r/w; }
vec3 voro(vec2 p,int s){ ivec2 i=ivec2(floor(p)); vec2 f=fract(p); float d1=9.,d2=9.,id=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 o=h22(i+ivec2(x,y),s); float d=length(g+o-f); if(d<d1){d2=d1;d1=d;id=o.x;}else if(d<d2)d2=d; }
  return vec3(d1,d2,id); }
float sat(float x){ return clamp(x,0.,1.); }
float box(vec2 p,vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.))+min(max(d.x,d.y),0.); }
`;

export const WOOD = /* glsl */`
uniform vec3 uC1,uC2,uC3; uniform float uRing,uBoard,uRough;
void wood(vec2 p,int seed,out vec3 c,out float ro,out float h){
  float off=(h1(seed)-.5)*.3, dep=mix(.015,.12,h1(seed+1));
  float w=(fbm(vec2(p.x*1.6,p.y*6.),seed+3,3)-.5)*.045+(vn(vec2(p.x*5.,p.y*22.),seed+5)-.5)*.004;
  float y=p.y-off+w; float d=dep+(vn1(p.x*.8,seed+7)-.5)*.09;
  float r=length(vec2(y,d))/uRing; r+=(vn1(r*.23,seed+9)-.5)*2.2;
  float s=fract(r); int id=int(floor(r));
  float late=smoothstep(.25,.93,s)*(1.-smoothstep(.95,1.,s))*mix(.35,1.,h2(ivec2(id,3),seed));
  float fib=fbmA(vec2(p.x*6.,p.y*330.),seed+11,3), fine=vn(vec2(p.x*26.,p.y*1400.),seed+13);
  float pn=vn(vec2(p.x*60.+fib*2.,p.y*1250.),seed+15), pore=smoothstep(.66,.92,pn)*(1.-late*.7);
  float big=fbm(vec2(p.x*2.2,p.y*7.),seed+21,3);
  float fleck=smoothstep(.72,.9,vn(vec2(p.x*38.+p.y*90.,p.y*210.),seed+23))*(1.-late);
  c=mix(uC1,uC2,sat(late*.62+(fib-.5)*.75+(fine-.5)*.22+.18));
  c*=1.+(big-.5)*.55; c=mix(c,uC1*1.12,fleck*.16); c=mix(c,uC3,pore*.62);
  ro=uRough+pore*.22+(fib-.5)*.16+(big-.5)*.12; h=-pore*.07-late*.012+fib*.02;
}
void surf(vec2 m,out vec3 c,out float ro,out float h){
  if(uBoard>0.){
    float b=m.y/uBoard; int i=int(floor(b)); float f=fract(b);
    wood(vec2(m.x+h1(i+91)*3.,(f-.5)*uBoard),i*37+5,c,ro,h);
    c*=mix(.86,1.12,h1(i+55)); float e=min(f,1.-f)*uBoard; float g=1.-smoothstep(.0002,.0011,e);
    c*=1.-.45*g; h-=g*.05; ro+=g*.15;
    float wear=fbm(m*3.1,77,4); ro+=(wear-.5)*.16;
    float scr=smoothstep(.965,.995,vn(vec2(dot(m,vec2(.8,.6))*14.,dot(m,vec2(-.6,.8))*900.),12))*smoothstep(.5,.7,vn(m*6.,13)); ro+=scr*.12;
  } else wood(m,int(floor(m.y/.25))*0+7,c,ro,h);
}`;

export const PLASTER = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  float a=fbm(m*2.2,3,4), b=fbm(m*vec2(9.,14.)+a*2.,9,4), g=vn(m*620.,15), k=vn(m*260.,19);
  float tr=ridged(m*vec2(5.,8.)+a,31,3);
  c=vec3(1.)*(.93+(a-.5)*.14+(b-.5)*.08+(g-.5)*.05);
  c*=mix(vec3(1.),vec3(.97,.95,.9),smoothstep(.5,.8,fbm(m*1.1,43,3)));
  ro=.9+(b-.5)*.1; h=(b-.5)*.55+(g-.5)*.09+(k-.5)*.1+tr*.16;
}`;

export const STONE = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 q=m+vec2(fbm(m*3.,3,4),fbm(m*3.+7.,5,4))*.22;
  float v=pow(ridged(q*2.6,11,5),7.), v2=pow(ridged(q*7.+3.,23,4),9.), cl=fbm(q*4.,29,5), gr=vn(m*800.,31);
  c=mix(vec3(.62,.57,.49),vec3(.74,.70,.62),cl); c=mix(c,vec3(.33,.29,.25),sat(v*.75)); c=mix(c,vec3(.50,.38,.24),sat(v2*.5));
  c*=.96+gr*.08; ro=.34+(cl-.5)*.2+v*.12; h=-v*.03-v2*.02+(gr-.5)*.01+(cl-.5)*.1;
}`;

export const BRICK = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 s=vec2(.23,.071); vec2 q=m/s; int r=int(floor(q.y)); q.x+=.5*float(r&1); ivec2 id=ivec2(floor(q)); vec2 f=(fract(q)-.5)*s;
  float n=fbm(m*45.,3,4), n2=fbm(m*150.,5,3);
  float e=box(f,s*.5-vec2(.0065))-.002+(n-.5)*.006; float b=1.-smoothstep(-.0015,.0015,e);
  float t=h2(id,9); vec3 br=mix(vec3(.23,.095,.055),vec3(.34,.17,.10),t)*(.65+.7*n);
  c=mix(vec3(.24,.21,.18)*(.7+.5*n2),br,b); float so=smoothstep(.25,.75,fbm(m*3.,7,4)); c*=mix(.32,.8,so);
  ro=.93; h=b*(5.+1.5*t)+(n-.5)*2.2+(n2-.5)*.7;
}`;

export const LEATHER = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 q=m+vec2(vn(m*60.,1),vn(m*60.,2))*.004;
  vec3 v=voro(q*430.,3), v2=voro(q*190.+3.,4); float cell=smoothstep(.0,.35,v.y-v.x), cell2=smoothstep(0.,.18,v2.y-v2.x);
  float cr=pow(ridged(q*16.+fbm(q*9.,6,3)*1.5,7,4),6.), big=fbm(m*7.,9,4);
  c=mix(vec3(.105,.030,.018),vec3(.215,.072,.040),big)*(.72+.28*cell)*(.85+.15*cell2); c=mix(c,vec3(.30,.13,.075),cr*.22);
  ro=.43+(1.-cell)*.2+(big-.5)*.22; h=cell*.09+cell2*.05-cr*.22+big*.4;
}`;

export const LINEN = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 w=vec2(vn(m*vec2(30.,8.),1),vn(m*vec2(8.,30.),2))*.0006; vec2 q=(m+w)/.0011; ivec2 i=ivec2(floor(q)); vec2 f=fract(q)-.5;
  float ov=float((i.x+i.y)&1); float a=cos(f.x*2.7)*(.72+.28*cos(f.y*3.14)), b=cos(f.y*2.7)*(.72+.28*cos(f.x*3.14));
  float tx=h2(ivec2(i.x,int(floor(m.y*18.))),3), ty=h2(ivec2(int(floor(m.x*18.)),i.y),4);
  float th=mix(a*mix(.75,1.15,tx),b*mix(.75,1.15,ty),ov); float shade=mix(tx,ty,ov); float big=fbm(m*9.,7,4);
  c=vec3(.93,.90,.84)*(.74+.26*th)*(.88+.2*shade)*(.93+.14*big); ro=.92; h=th*.22;
}`;

export const BARK = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  float a=ridged(vec2(m.x*14.,m.y*70.)+fbm(m*20.,2,3)*1.4,3,5), b=fbm(m*120.,5,4), ch=smoothstep(.42,.62,fbm(m*9.,8,4));
  c=mix(vec3(.17,.115,.07),vec3(.05,.035,.025),a)*(.6+.8*b); c=mix(c,vec3(.018)+.10*pow(b,3.),ch); ro=.95; h=-a*3.+b*1.2-ch*.8;
}`;

export const RUG = /* glsl */`
vec3 MR=vec3(.150,.027,.021), NV=vec3(.030,.040,.075), IV=vec3(.40,.33,.225), GO=vec3(.36,.225,.085), TE=vec3(.085,.135,.12), BR=vec3(.115,.055,.035);
float pet(vec2 p,float n,float r,float k){ float a=atan(p.y,p.x); return length(p)-r*(1.-k+k*abs(cos(a*n*.5))); }
void ros(inout vec3 c,vec2 p,float r,vec3 a,vec3 b,vec3 d){
  float o=pet(p,8.,r,.28); c=mix(c,BR,step(o,.0)); c=mix(c,a,step(o,-.10*r)); c=mix(c,b,step(pet(p,8.,r*.66,.35),0.)); c=mix(c,d,step(length(p),r*.30)); c=mix(c,IV,step(length(p),r*.13)); }
void leaf(inout vec3 c,vec2 p,float r,vec3 a){ p.x=abs(p.x); float d=length(p-vec2(-r*.62,0.))-r; c=mix(c,a,step(d,0.)); c=mix(c,BR,step(abs(p.x),.0016)*step(d,-.003)); }
void vine(inout vec3 c,vec2 p,float per,float amp,vec3 col){ float y=sin(p.x/per*6.2832)*amp; c=mix(c,col,step(abs(p.y-y),.0042)); }
void border(inout vec3 c,vec2 q,float w,float per,vec3 bg,vec3 a,vec3 b,vec3 d){
  c=bg; vine(c,q,per*2.,w*.26,GO); float i=floor(q.x/per); vec2 f=vec2((fract(q.x/per)-.5)*per,q.y); bool od=mod(i,2.)>.5;
  if(w>.1){ if(od)ros(c,f,w*.36,a,b,d); else ros(c,f,w*.29,IV,a,d);
    vec2 g=vec2((fract(q.x/per+.5)-.5)*per,q.y); vec2 l=vec2(g.x*.8+g.y*.6,g.y*.8-g.x*.6); leaf(c,l,w*.17,TE); l=vec2(g.x*.8-g.y*.6,g.y*.8+g.x*.6); leaf(c,vec2(l.x,l.y-w*.3),w*.1,GO); leaf(c,vec2(l.x,l.y+w*.3),w*.1,IV); }
  else ros(c,f,w*.33,a,b,d); }
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 H=vec2(1.1,1.5); vec2 kn=vec2(.0030,.0034); vec2 p=m-H; p+=vec2(vn(m*7.,1)-.5,vn(m*7.,2)-.5)*.007;
  vec2 kq=floor(p/kn); p=(kq+.5)*kn; vec2 a=abs(p); vec2 e=H-a; float ed=min(e.x,e.y);
  bool side=e.x<e.y; vec2 q=side?vec2(p.y,e.x):vec2(p.x,e.y);
  if(ed<.035)c=NV; else if(ed<.043)c=IV; else if(ed<.095)border(c,vec2(q.x,q.y-.069),.052,.0635,IV*.88,MR,NV,GO);
  else if(ed<.103)c=BR; else if(ed<.293)border(c,vec2(q.x,q.y-.198),.19,.1585,NV,MR,GO,NV);
  else if(ed<.301)c=IV; else if(ed<.353)border(c,vec2(q.x,q.y-.327),.052,.0635,MR*.9,IV,NV,GO); else if(ed<.361)c=NV;
  else { c=MR; vec2 F=H-.361; 
    vec2 g=a; vec2 cell=vec2(.185,.19); vec2 gi=floor(g/cell+.5); vec2 gf=g-gi*cell; bool od=mod(gi.x+gi.y,2.)>.5;
    vec2 l1=vec2(gf.x+gf.y,gf.y-gf.x)*.7071; c=mix(c,TE*1.1,step(abs(abs(gf.x)+abs(gf.y)*.97-.0925),.0032));
    if(od)ros(c,gf,.040,IV,NV,GO); else ros(c,gf,.031,GO,MR*.6,IV);
    vec2 lf=abs(gf)-vec2(.047,.048); vec2 lr=vec2(lf.x+lf.y,lf.y-lf.x)*.7071; leaf(c,lr,.017,TE*1.3);
    vec2 cr=F-a; float cd=length(cr*vec2(1.,.82)); float ca=atan(cr.y,cr.x); float cs=.40+.028*cos(ca*16.);
    if(cd<cs){ c=IV*.9; if(cd<cs-.012){ c=NV; vec2 cp=vec2(cd,ca); float n=6.; vec2 u=vec2((fract(ca*n/1.5708)-.5)*1.5708/n*cd,cd-.29); ros(c,u,.036,MR,IV,GO); vec2 u2=vec2((fract(ca*3./1.5708)-.5)*1.5708/3.*cd,cd-.17); ros(c,u2,.043,GO,MR,NV); if(cd<.1)c=MR; ros(c,cr-vec2(.045),.04,IV,NV,GO);} }
    float md=length(p*vec2(1.,.74)); float ma=atan(p.y*.74,p.x); float ms=.46+.034*cos(ma*16.);
    if(md<ms){ c=IV*.92; if(md<ms-.013){ c=NV; float n=16.; float s=6.28318/n; vec2 u=vec2((fract(ma/s+.5)-.5)*s*md,md-.365); ros(c,u,.042,MR,IV,GO); u=vec2((fract(ma/s)-.5)*s*md,md-.395); leaf(c,u,.02,TE*1.5);
      if(md<.30+.018*cos(ma*8.))c=IV*.9; if(md<.288+.018*cos(ma*8.)){ c=MR*.85; float s2=6.28318/8.; u=vec2((fract(ma/s2)-.5)*s2*md,md-.20); ros(c,u,.046,IV,TE,GO); u=vec2((fract(ma/s2+.5)-.5)*s2*md,md-.225); leaf(c,u,.024,GO);} if(md<.125)c=GO*.9; if(md<.117)c=NV; ros(c,p*vec2(1.,.74),.085,MR,IV,NV);} }
  }
  float ab=vn1(p.y*9.,31)*.5+vn1(p.y*41.,33)*.3+.2*h2(ivec2(int(kq.y),0),35); c*=.80+.42*ab;
  c*=.80+.40*h2(ivec2(kq),37); float wear=smoothstep(.45,.8,fbm(m*2.7,41,4)); c=mix(c,c*.75+vec3(.05,.042,.033),wear*.45);
  c=mix(vec3(dot(c,vec3(.3,.6,.1))),c,.9);
  vec2 kf=fract((m)/kn)-.5; float pil=vn(m*900.,43); ro=.97; h=(.5-dot(kf,kf)*1.6)*.9+(pil-.5)*1.1+(fbm(m*11.,45,3)-.5)*3.;
}`;

// Buchrücken: 8 x 4 Zellen; Zelle 31 = Papierschnitt.
export const BOOKS = /* glsl */`
void surf(vec2 m,out vec3 c,out float ro,out float h){
  vec2 g=m*vec2(8.,4.); ivec2 id=ivec2(floor(g)); int k=id.x+id.y*8; vec2 f=fract(g); 
  if(k>=31){ float l=vn(vec2(f.x*150.,f.y*3.),3), l2=vn(vec2(f.x*420.,f.y*5.),5); c=vec3(.60,.50,.35)*(.62+.35*l+.2*l2); ro=.95; h=l*1.6; return; }
  float t=h1(k*7+1), t2=h1(k*7+2), t3=h1(k*7+3), t4=h1(k*7+4);
  vec3 b= t<.2?vec3(.150,.030,.026): t<.36?vec3(.030,.045,.085): t<.52?vec3(.035,.070,.045): t<.72?vec3(.205,.105,.048): t<.82?vec3(.035,.030,.028): t<.92?vec3(.36,.29,.19): vec3(.10,.055,.07);
  b*=.75+.55*t2; bool lea=t3<.62; vec2 q=vec2((f.x-.5)*.035,f.y*.23);
  float n=fbm(q*160.,k+3,4), n2=fbm(q*vec2(900.,900.),k+5,2);
  if(lea){ vec3 v=voro(q*700.,k); c=b*(.75+.5*n)*(.8+.3*smoothstep(0.,.3,v.y-v.x)); ro=.42+.25*n; h=n*.35+v.x*.12; }
  else { vec2 w=q/.0007; float th=abs(sin(w.x*3.1416))*abs(sin(w.y*3.1416)); c=b*(.82+.25*th)*(.85+.3*n); ro=.85; h=th*.12+n*.1; }
  float gold=0.;
  if(lea){ for(int i=0;i<5;i++){ float y=.09+.165*float(i)+.0*t; float d=abs(f.y-y); float r=1.-smoothstep(.0,.014,d); h+=r*2.4; c*=1.+r*.12; gold=max(gold,1.-smoothstep(.0014,.0026,abs(d-.019))); } }
  else { gold=max(gold,1.-smoothstep(.002,.003,abs(f.y-.07))); gold=max(gold,1.-smoothstep(.002,.003,abs(f.y-.93))); gold=max(gold,(1.-smoothstep(.001,.002,abs(f.y-.08)))*step(.5,t4)); }
  float ty0=lea?.60:.52, ty1=lea?.73:.86; 
  if(f.y>ty0&&f.y<ty1&&abs(f.x-.5)<.36){ 
    bool lab=lea&&t4<.6; if(lab){ c=mix(vec3(.10,.02,.018),vec3(.02),t2)*(.7+.6*n); }
    if(lea){ float row=(f.y-ty0)/(ty1-ty0)*4.; int r=int(row); float rf=fract(row); float x=(f.x-.5)/.36; float wd=.45+.5*h2(ivec2(r,k),61); float ch=(x+1.)*7.; float gl=step(.22,h2(ivec2(int(ch*2.),r),k+62))*step(.12,fract(ch))*step(fract(ch),.86); gold=max(gold,step(.28,rf)*step(rf,.74)*step(abs(x),wd)*gl); }
    else { float col=(f.x-.5)/.36*.5+.5; int r=int(col*2.6); float rf=fract(col*2.6); float x=(f.y-ty0)/(ty1-ty0); float wd=.55+.45*h2(ivec2(r,k),63); float ch=x*18.; float gl=step(.2,h2(ivec2(int(ch*2.),r),k+64))*step(.14,fract(ch))*step(fract(ch),.84); gold=max(gold,step(.22,rf)*step(rf,.78)*step(x,wd)*gl*step(r==0?.0:.45,1.-t2+float(r==1)*.4)); }
  }
  float orn=length(vec2((f.x-.5)*.9,(f.y-(lea?.338:.25))*6.)); if(t4>.35)gold=max(gold,step(abs(orn-.15),.02)+step(orn,.06));
  gold*=smoothstep(.25,.55,vn(q*1500.,k+71)+.25); bool pale=t>=.82&&t<.92; c=mix(c,pale?vec3(.06,.04,.03):vec3(.52,.36,.13),gold*.85); ro=mix(ro,.33,gold*.8);
  float edge=smoothstep(.36,.5,abs(f.x-.5)); c=mix(c,c*1.35+.02,edge*.5*n); c*=1.-.35*smoothstep(.04,.0,min(f.y,1.-f.y)); c*=.85+.25*fbm(vec2(f)*vec2(2.,5.),k+81,3);
}`;

// Vier Gemälde (2 x 2)
export const PICS = /* glsl */`
float rdg(float x,int s,float a,float f){ return a*(fbm(vec2(x*f,float(s)),s,5)*2.-1.); }
vec3 pic(vec2 u,int k){
  vec2 w=vec2(fbm(u*22.,k*9+1,3),fbm(u*22.+5.,k*9+2,3))-.5; vec2 br=vec2(fbm(vec2(u.x*26.,u.y*110.),k+40,2),fbm(vec2(u.x*70.,u.y*24.),k+41,2))-.5; u+=w*.018+br*.016; vec3 c; float x=u.x,y=u.y;
  if(k==0){ // Bergsee am Abend
    float hz=.36; float ry=y<hz?2.*hz-y:y; float rip=y<hz?(vn(vec2(x*9.,y*130.),3)-.5)*.05:0.; ry+=rip;
    float s=(ry-hz)/(1.-hz); c=mix(vec3(.78,.50,.28),vec3(.20,.27,.36),smoothstep(.0,.85,s)); float cl=fbm(vec2(x*2.6,ry*7.),5,5); c=mix(c,mix(vec3(.80,.48,.30),vec3(.36,.33,.38),s),smoothstep(.48,.72,cl)*.8);
    float m=hz+.27+rdg(x,11,.20,2.2)-abs(x-.62)*.22; if(ry<m){ float sh=ridged(vec2(x*9.+ry*7.,ry*9.),13,4); c=mix(vec3(.16,.17,.23),vec3(.52,.38,.33),smoothstep(.35,.7,sh)); c=mix(c,vec3(.72,.60,.55),smoothstep(.13,.02,m-ry)*sh); c=mix(vec3(.45,.36,.34),c,.72);}
    m=hz+.09+rdg(x,17,.07,4.); if(ry<m)c=mix(vec3(.07,.085,.07),vec3(.15,.13,.08),fbm(vec2(x*40.,ry*40.),19,3)); if(y<hz)c=c*vec3(.72,.76,.82);
    float sh=.12+.10*pow(x,1.5)+rdg(x,23,.05,3.); if(y<sh)c=mix(vec3(.045,.05,.028),vec3(.20,.16,.06),pow(fbm(vec2(x*50.,y*28.),25,3),1.6)*1.3);
  } else if(k==1){ // Küste
    c=mix(vec3(.60,.62,.60),vec3(.22,.32,.42),smoothstep(.45,1.,y)); float cl=fbm(vec2(x*3.+y,y*5.),31,5); c=mix(c,vec3(.75,.71,.64),smoothstep(.45,.7,cl)); c=mix(c,vec3(.33,.36,.41),smoothstep(.62,.8,fbm(vec2(x*3.+.3,y*5.+.25),31,5))*.6);
    if(y<.44){ float t=.44-y; c=mix(vec3(.24,.34,.38),vec3(.07,.15,.17),smoothstep(0.,.3,t)); float wv=vn(vec2(x*7.+sin(y*40.),pow(t,.6)*46.),33); c=mix(c,vec3(.68,.70,.66),smoothstep(.70,.88,wv)*smoothstep(.02,.2,t)); }
    float cf=.30+.34*smoothstep(.55,1.,x)+rdg(x,37,.05,6.); if(x>.5&&y<cf&&y>.14){ float s=ridged(vec2(x*8.,y*17.),39,4); c=mix(vec3(.16,.12,.09),vec3(.50,.42,.31),s); c=mix(c,vec3(.17,.20,.08),smoothstep(.06,.0,cf-y)); }
    float be=.15+.05*sin(x*4.)+rdg(x,43,.02,5.); if(y<be){ c=mix(vec3(.45,.35,.22),vec3(.60,.50,.35),fbm(vec2(x*8.,y*60.),45,3)); c=mix(c,vec3(.74,.73,.68),smoothstep(.012,.0,be-y)); }
  } else if(k==2){ // Herbstallee
    c=mix(vec3(.66,.60,.44),vec3(.36,.42,.44),y); float fo=fbm(u*vec2(11.,9.),51,5)+.32*abs(x-.5)*2.+.14*(y-.5); vec3 lf=mix(vec3(.13,.07,.02),vec3(.55,.28,.06),fbm(u*30.,53,3)); lf=mix(lf,vec3(.42,.12,.04),smoothstep(.5,.7,fbm(u*6.,55,3))); if(y>.24)c=mix(c,lf,smoothstep(.52,.62,fo));
    for(int i=0;i<8;i++){ float s=i%2==0?-1.:1.; float d=float(i/2); float tx=.5+s*(.44-.10*d)+.02*sin(y*9.+float(i)); float wd=.030/(1.+d*.8); if(abs(x-tx)<wd*(1.+.3*(1.-y))&&y>.12+.045*d)c=mix(vec3(.06,.045,.035),vec3(.23,.17,.12),smoothstep(-wd,wd,-(x-tx))*fbm(vec2(x*90.,y*18.),57,3)*1.5); }
    if(y<.27){ float pw=.05+.42*(1.-y/.27); c=mix(vec3(.30,.15,.04),vec3(.50,.27,.07),fbm(vec2(x*40.,y*70.),59,3)); if(abs(x-.5)<pw)c=mix(c,vec3(.48,.40,.30)*(.6+.6*fbm(vec2(x*9.,y*50.),61,3)),.75); }
  } else { // Abstrakt
    c=vec3(.56,.50,.39)*(.82+.3*fbm(u*5.,71,4)); float a=fbm(u*2.3,73,3);
    if(x+.35*a<.52)c=mix(c,vec3(.10,.15,.18),.92); if(y+.5*a<.60&&x>.30)c=mix(c,vec3(.42,.17,.075),.88); if(length(u-vec2(.62,.68))<.14+.02*a)c=vec3(.62,.42,.14); if(abs(y-.36-.12*x)<.012)c=vec3(.045); if(abs(x-.33+.1*y)<.008)c=vec3(.6,.56,.46); c*=.75+.5*fbm(u*vec2(60.,8.),75,3);
  }
  return c*(.80+.4*fbm(u*vec2(80.,55.),k+91,3)); }
void surf(vec2 m,out vec3 c,out float ro,out float h){ vec2 g=m*2.; ivec2 i=ivec2(floor(g)); int k=i.x+i.y*2; vec2 u=fract(g); c=pow(max(pic(u,k),0.),vec3(1.15))*.85; ro=.42; float b=fbm(u*vec2(90.,130.),k+95,4); h=b*.9+dot(c,vec3(.5))*.7; }`;

// Außenwelt als Zylinderpanorama; az, el in Radiant. Rückgabe: lineare Leuchtdichte.
export const OUTSIDE = /* glsl */`
uniform int uS; uniform vec3 uSunDir;
float seg(vec2 p,float l,float w0,float w1){ float t=sat(p.y/l); return length(p-vec2(0.,t*l))-mix(w0,w1,t); }
float branches(vec2 p,int sd){ float d=9.,l=.30,w=.026,sc=1.; vec2 q0=p; p+=(vec2(vn(q0*4.5,sd),vn(q0*4.5+9.,sd+1))-.5)*.17*smoothstep(.05,.5,q0.y)+(vec2(vn(q0*15.,sd+2),vn(q0*15.+9.,sd+3))-.5)*.035*smoothstep(.0,.3,q0.y);
  for(int i=0;i<9;i++){ d=min(d,seg(p,l,w,w*.66)); p.y-=l*(i==0?.92:.72+.25*h1(sd+i)); float s=p.x<0.?-1.:1.; if(i>0||true)p.x=abs(p.x); float a=.38+.34*h1(sd+i*3+int(s)); float c=cos(a),n=sin(a); p=vec2(c*p.x-n*p.y,n*p.x+c*p.y); l*=.80; w*=.66; } return d; }
vec3 skyc(vec3 d){ float e=max(d.y,0.); vec3 hz,ze; float cov;
  if(uS==1){hz=vec3(.95,1.04,1.12);ze=vec3(.20,.42,.85);cov=.50;} else if(uS==2){hz=vec3(.92,1.02,1.10);ze=vec3(.13,.34,.80);cov=.40;} else if(uS==3){hz=vec3(1.18,.98,.78);ze=vec3(.26,.40,.66);cov=.52;} else {hz=vec3(.94,.97,1.02);ze=vec3(.62,.70,.82);cov=.80;}
  vec3 c=mix(hz,ze,pow(sat(e*1.5),.55)); float g=max(dot(d,uSunDir),0.); vec3 sc=uS==3?vec3(1.3,.85,.5):uS==4?vec3(.8,.78,.74):vec3(1.2,1.05,.82);
  vec2 q=d.xz/(d.y+.10)*.85; q+=vec2(fbm(q*1.3,1,3),fbm(q*1.3+4.,2,3))*.6; float n=fbm(q,5+uS*13,6), n2=fbm(q+vec2(.10,-.04),5+uS*13,6); float cl=smoothstep(1.-cov-.10,1.-cov+.22,n)*smoothstep(.0,.10,e);
  vec3 cc=mix(vec3(.62,.66,.73),vec3(1.45,1.40,1.32),sat(.55+(n-n2)*5.)); if(uS==3)cc*=vec3(1.08,.95,.84); if(uS==4)cc=mix(vec3(.78,.81,.86),vec3(1.02),sat(.5+(n-n2)*4.)); c=mix(c,cc,cl*.9);
  c+=sc*(pow(g,8.)*.35+pow(g,90.)*1.1+pow(g,900.)*7.); return c; }
vec3 land(float az,float el){
  float D=57.2958; float a=az*D, e=el*D; vec3 dir=vec3(-cos(az)*cos(el),sin(el),sin(az)*cos(el)); vec3 sky=skyc(dir); vec3 c=sky; float sunA=atan(uSunDir.z,-uSunDir.x)*D;
  vec3 haze=skyc(normalize(vec3(dir.x,.05,dir.z)))*vec3(.88,.94,1.); vec3 lit=uS==4?vec3(.62,.64,.70):uS==3?vec3(1.25,.98,.72):vec3(1.15,1.05,.88), shd=vec3(.24,.32,.44);
  // ferne Berge
  float m=6.4+5.5*(fbm(vec2(a*.045,1.),11,6)-.42)*2.+1.6*(ridged(vec2(a*.16,2.),13,5)-.5)*2.;
  if(e<m){ vec2 q=vec2(a*.17,e*.26+a*.02); float r=ridged(q,17,6),r2=ridged(q+vec2(.05,.03),17,6); float li=sat(.45+(r-r2)*5.); vec3 rock=mix(vec3(.20,.21,.24),vec3(.36,.34,.33),fbm(q*4.,19,4)); float sn=uS==4?-3.:uS==1?5.6:uS==3?7.6:9.2; float s=smoothstep(sn-.6,sn+1.2,e+(r-.5)*4.); rock=mix(rock,vec3(.82,.86,.92),s); float gr=smoothstep(4.6,2.6,e+(r-.5)*2.); rock=mix(rock,uS==4?vec3(.55,.58,.62):vec3(.12,.17,.10),gr*.8); c=mix(haze,rock*mix(shd,lit,li)*1.3,.46); }
  for(int i=0;i<5;i++){ float fi=float(i); float base=3.6-1.35*fi-.35*fi*fi*.5; float f=.05+.022*fi; float rl=base+(2.6-fi*.18)*(fbm(vec2(a*f+fi*9.,fi),23+i,4)-.5)*2.; float dn=1.9/(1.+fi*fi*.55); // Kronen je Grad
    float cw=.24+.20*fi*(1.+fi*.45); float tx=a/cw; float top=0.; float forest=smoothstep(.40,.52,vn(vec2(a*.10+fi*5.,fi*3.),29+i));
    for(int j=-1;j<=1;j++){ float ti=floor(tx)+float(j); float hh=h2(ivec2(int(ti),i),31); float xx=(tx-ti-.5-(hh-.5)*.7); bool con=h2(ivec2(int(ti),i),33)<.55; float hgt=cw*(con?1.75:1.15)*(.6+.7*hh); float t=con?hgt*(1.-abs(xx)*2.1*(1.+.35*sin(xx*9.+hh*20.))):hgt*sqrt(max(0.,1.-xx*xx*2.6)); top=max(top,t); } top*=forest*(.72+.5*vn(vec2(a/cw*7.,fi),37));
    if(e<rl+top){ float dp=rl+top-e; vec2 q=vec2(a/cw,(e)/cw*1.5); vec3 v=voro(q*1.15,41+i*3); float n=fbm(q*3.2,43+i,4); float cr=sat(1.-v.x*1.15); float li=sat(.30+.7*cr*n*1.7+(uSunDir.y)*.1); 
      float isF=smoothstep(.40,.50,vn(vec2(a*.10+fi*5.,fi*3.),29+i)*.8+.25*vn(vec2(a*.22,e*.7),47+i)+.02*step(dp,top)); vec3 tr,me; float hv=v.z;
      if(uS==1){tr=mix(vec3(.055,.10,.030),vec3(.17,.23,.065),hv);tr=mix(tr,vec3(.50,.36,.36),step(.90,hv)*.8);me=vec3(.15,.235,.055);} else if(uS==2){tr=mix(vec3(.030,.066,.022),vec3(.085,.135,.040),hv);me=mix(vec3(.17,.20,.062),vec3(.30,.255,.10),vn(vec2(a*.35,e*3.+fi),49));} else if(uS==3){tr=mix(vec3(.30,.125,.028),vec3(.37,.245,.055),hv);tr=mix(tr,vec3(.040,.066,.032),step(.62,h1(int(hv*999.))));me=vec3(.245,.205,.085);} else {tr=mix(vec3(.070,.078,.075),vec3(.13,.12,.11),hv);tr=mix(tr,vec3(.74,.78,.84),smoothstep(.42,.70,cr*.6+n*.55));me=vec3(.80,.84,.90);}
      me*=.75+.5*fbm(vec2(a*1.6,e*7.),51+i,4); vec3 k=mix(me*mix(shd,lit,.78),tr*mix(shd*.75,lit*1.15,li),isF); k*=1.-.30*smoothstep(.0,3.,dp)*isF; float fog=exp(-fi*.62)*.74*(uS==4?1.12:1.); c=mix(k*1.25,haze*.86,sat(fog*(1.-.25*sat(dp*.3)))); } }
  // Wiese im Vordergrund
  float ge=-3.6+.7*(vn1(a*.06,61)-.5)*2.; if(e<ge){ float dist=6.5/tan(radians(max(-e+.4,.5))); vec2 g=vec2(az*dist,dist); float n=fbm(g*vec2(.55,.28),63,5), bl=fbm(vec2(a*9.,e*5.*(1.+1.2/(1.+dist*.05))),65,4); vec3 k;
    if(uS==1)k=mix(vec3(.105,.185,.035),vec3(.20,.29,.075),n); else if(uS==2)k=mix(vec3(.10,.145,.036),vec3(.25,.235,.08),n); else if(uS==3)k=mix(vec3(.16,.135,.046),vec3(.30,.20,.07),n); else k=mix(vec3(.70,.75,.83),vec3(.90,.92,.95),n);
    k*=uS==4?.92+.15*bl:.55+.9*bl; if(uS<3){ float fl=step(.965,vn(vec2(a*5.5,e*13.),67)); k=mix(k,uS==1?vec3(.75,.70,.50):vec3(.55,.25,.17),fl*.7);} if(uS==3)k=mix(k,vec3(.42,.19,.04),step(.62,vn(vec2(a*4.,e*11.),68))*.65); float cs=smoothstep(.35,.62,fbm(g*.05,69,3)); c=mix(k*mix(shd*1.5,lit,mix(.35,1.,cs))*1.2,haze*.8,exp(-dist*.0)*.28*smoothstep(20.,120.,dist)); }
  // Einzelbäume
  for(int i=0;i<5;i++){ float ta=i==0?-47.:i==1?19.:i==2?41.:i==3?-66.:66.; float s=i==0?24.:i==1?17.:i==2?21.:i==3?20.:25.; float b=i==1?-5.2:-6.4; vec2 p=vec2(a-ta,e-b)/s; if(abs(p.x)<.62&&p.y>-.02&&p.y<1.15){ 
      float d=branches(p,101+i*7); vec3 bk=vec3(.085,.068,.055)*mix(.6,1.6,fbm(p*vec2(90.,20.),71,3)); if(uS==4)bk=mix(bk,vec3(.8),.35*vn(p*70.,72)); float gs=length((p-vec2(.10,.0))*vec2(1.9,11.)); if(p.y<.12) c*=mix(1.,.62,smoothstep(1.,.15,gs)*(uS==4?.45:1.)*step(e,ge)); c=mix(c,bk,(1.-smoothstep(.0,.0030,d))*smoothstep(-.004,.022,p.y+.018*vn(p*vec2(160.,40.),70)-.012));
      vec2 cp=(p-vec2(0.,.66))/vec2(.47,.40); float cd=length(cp)+(fbm(p*5.5,73+i,4)-.5)*.5; float dens=(uS==2?.33:uS==1?.41:uS==3?.42:0.); if(dens>0.){ float lf=fbm(p*vec2(74.,80.),75+i,4), cl2=fbm(p*9.,79+i,4); float al=smoothstep(.0,.05,lf*.45+cl2*.55-mix(dens,.72,smoothstep(.72,1.30,cd))); float li=sat(.5+(cl2-fbm(p*9.+vec2(.35*sign(sunA-ta),.45),79+i,4))*3.4+(lf-.5)*1.5+p.y*.25-.12); vec3 l0,l1; if(uS==1){l0=vec3(.075,.13,.026);l1=vec3(.36,.45,.11);if(i==1||i==0){l0=vec3(.42,.27,.29);l1=vec3(.98,.80,.80);}}else if(uS==2){l0=vec3(.022,.052,.014);l1=vec3(.17,.255,.055);}else{l0=vec3(.17,.065,.014);l1=vec3(.66,.33,.055);} c=mix(c,mix(l0,l1,li)*1.05,al); } } }
  return c; }
`;
