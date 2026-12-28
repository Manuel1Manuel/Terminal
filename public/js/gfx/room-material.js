// Gemeinsames Material der Einrichtung: PBR aus eigenen Texturen, vorberechnetes indirektes Licht je Eckpunkt,
// kastenkorrigierte Spiegelungen und analytisch weiches Sonnenlicht durch die Fensteröffnungen.
import * as THREE from 'three';
import { ROOM, WIN } from './room-furniture.js';
import { TEX_SIZE } from './room-textures.js';

export const SUN_DIR = new THREE.Vector3(-1, .6, -.35).normalize();
const f = x => { const s = x.toFixed(5); return s.includes('.') ? s : s + '.'; };

// Sonnenlicht erreicht den Raum nur durch die Scheiben. Die Halbschattenbreite wächst mit dem Abstand (Sonnenscheibe 0,53 Grad).
export const GOBO = /* glsl */`
float rmBand(float v,float a,float b,float w){ return clamp((v-a)/w+.5,0.,1.)*clamp((b-v)/w+.5,0.,1.); }
float rmBar(float v,float c,float hw,float w){ return 1.-rmBand(v,c-hw,c+hw,max(w,1e-4))*min(1.,2.*hw/w); }
float rmSun(vec3 p){
  float t=p.x-(${f(WIN.glass)}); if(t<.02) return .15*step(t,-.01);
  float w=.0094*1.18*t+.0008; vec2 q=vec2(p.y+t*${f(.6)},p.z-t*${f(.35)}); float ti=max(p.x-(${f(ROOM.x0)}),0.); vec2 r=vec2(p.y+ti*${f(.6)},p.z-ti*${f(.35)});
  float s=0.; ${WIN.list.map(([a, b]) => `{ float o=rmBand(q.y,${f(a + WIN.frame)},${f(b - WIN.frame)},w)*rmBand(r.y,${f(a)},${f(b)},w); s+=o*rmBar(q.y,${f((a + b) / 2)},${f(WIN.mull / 2)},w)*rmBar(q.y,${f((a + b) / 2 - (b - a) / 4 - .005)},.010,w)*rmBar(q.y,${f((a + b) / 2 + (b - a) / 4 + .005)},.010,w); }`).join(' ')}
  float y=(rmBand(q.x,${f(WIN.y0 + WIN.frame)},${f(WIN.ty0)},w)*rmBar(q.x,.655,.010,w)+rmBand(q.x,${f(WIN.ty1)},${f(WIN.y1 - WIN.frame)},w))*rmBand(r.x,${f(WIN.y0)},${f(WIN.y1)},w);
  return s*y; }
`;

let patched = false;
// Gilt für alle Materialien der Szene (auch Figuren und Brett): Richtungslicht wird mit dem Fenster-Durchlass multipliziert.
export function patchChunks() {
  if (patched) return; patched = true; const C = THREE.ShaderChunk;
  C.lights_pars_begin = C.lights_pars_begin + '\n#if NUM_DIR_LIGHTS > 0\n' + GOBO + '\n#endif\n';
  const key = 'getDirectionalLightInfo( directionalLight, directLight );';
  if (!C.lights_fragment_begin.includes(key)) throw new Error('Raum: unerwartete Three.js-Version');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(key, key + '\n\t\tdirectLight.color *= rmSunW;')
    .replace('IncidentLight directLight;', 'IncidentLight directLight;\n#if NUM_DIR_LIGHTS > 0\n\tvec3 rmWp = geometryPosition * mat3( viewMatrix ) + cameraPosition;\n\tfloat rmSunW = rmSun( rmWp );\n#endif');
}

export const shared = () => ({
  uBake1: { value: null }, uBake2: { value: null }, uSky: { value: new THREE.Color() }, uSunB: { value: new THREE.Color() }, uFire: { value: new THREE.Color() }, uLampC: { value: new THREE.Color() },
  uAmb: { value: new THREE.Color() }, uTint: { value: new THREE.Color(1, .84, .66) }, uSunMap: { value: null }, uSunMat: { value: new THREE.Matrix4() }, uEnvPos: { value: new THREE.Vector3(0, .32, 0) }, uSunK: { value: 1 }
});

const HERRING = /* glsl */`
  vec2 rmP=vec2(vRmUv.x+vRmUv.y,vRmUv.y-vRmUv.x)*.70711/.088; vec2 rmI=floor(rmP),rmF=fract(rmP); const float N=6.; float rmK=mod(rmI.x-rmI.y,2.*N); vec2 rmL; vec2 rmId; bool rmV=rmK>=N;
  if(!rmV){ rmL=vec2(rmK+rmF.x,rmF.y); rmId=vec2(rmI.x-rmK,rmI.y); } else { float m=2.*N-1.-rmK; rmL=vec2(m+rmF.y,rmF.x); rmId=vec2(rmI.x+.37,rmI.y-m); }
  vec4 rmH=fract(sin(vec4(dot(rmId,vec2(12.9898,78.233)),dot(rmId,vec2(39.346,11.135)),dot(rmId,vec2(73.156,52.235)),dot(rmId,vec2(27.17,91.93))))*vec4(4375.85,2317.39,3758.54,1931.71));
  vec2 rmT=(rmL*.088)/uSize+rmH.xy*vec2(7.,5.); if(rmH.z>.5) rmT.x=-rmT.x; vec2 rmGx=dFdx(vRmUv)/uSize, rmGy=dFdy(vRmUv)/uSize; rmGx=rmV?vec2(rmGx.x+rmGx.y,rmGx.y-rmGx.x).yx:vec2(rmGx.x+rmGx.y,rmGx.y-rmGx.x); rmGy=rmV?vec2(rmGy.x+rmGy.y,rmGy.y-rmGy.x).yx:vec2(rmGy.x+rmGy.y,rmGy.y-rmGy.x);
  vec4 rmA=textureGrad(tAlb,rmT,rmGx*.7,rmGy*.7); vec4 rmN=textureGrad(tNrm,rmT,rmGx*.7,rmGy*.7);
  rmA.rgb*=rmA.rgb; float rmE=min(min(rmL.y,1.-rmL.y),min(rmL.x,N-rmL.x))*.088; float rmFw=fwidth(vRmUv.x)+fwidth(vRmUv.y); float rmG=1.-smoothstep(.0003,.0013+rmFw*.6,rmE); rmG*=min(1.,.0016/(rmFw+.0008));
  rmA.rgb*=mix(vec3(.70,.68,.66),vec3(1.16,1.12,1.06),rmH.w)*mix(vec3(1.),vec3(1.05,.95,.86),rmH.z)*(1.-.72*rmG); 
  vec2 rmB=vec2(0.); float rmBw=.0022; if(rmL.y*.088<rmBw)rmB.y=-1.; if((1.-rmL.y)*.088<rmBw)rmB.y=1.; if(rmL.x*.088<rmBw)rmB.x=-1.; if((N-rmL.x)*.088<rmBw)rmB.x=1.; vec2 rmTl=(rmH.xy-.5)*.007;
  vec2 rmD=(rmN.xy*2.-1.)*uNs+rmB*.10*min(1.,.003/(rmFw+.0005))+rmTl; if(rmV)rmD=rmD.yx; rmD=vec2(rmD.x-rmD.y,rmD.x+rmD.y)*.70711;
  float rmWear=.5+.5*sin(vRmUv.x*2.3+sin(vRmUv.y*1.7)*2.)*sin(vRmUv.y*2.9+1.3); rmA.a=clamp(rmA.a*(.70+.22*rmWear)+rmG*.25,.05,1.);
`;

export function staticMaterial(set, U, o = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: o.rough ?? 1, metalness: o.metal ?? 0, vertexColors: true, side: o.double ? THREE.DoubleSide : THREE.FrontSide, color: o.color ?? 0xffffff });
  m.envMapIntensity = 1;
  const own = { tAlb: { value: set ? set.alb : null }, tNrm: { value: set ? set.nrm : null }, uSize: { value: new THREE.Vector2(...(set ? set.size : [1, 1])).multiplyScalar(o.scale ?? 1) }, uNs: { value: o.normal ?? 1 }, uTrans: { value: o.trans ?? 0 }, uGlow: { value: new THREE.Color(0, 0, 0) }, uRb: { value: o.roughAdd ?? 0 } };
  m.userData.own = own; const flags = [set ? 1 : 0, o.floor ? 1 : 0, o.trans ? 1 : 0, o.shade ? 1 : 0, o.ember ? 1 : 0].join('');
  m.customProgramCacheKey = () => 'raum' + flags;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, own);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
precision highp sampler2D; uniform sampler2D uBake1,uBake2; attribute float bakeId; varying vec2 vRmUv; varying vec4 vB1,vB2; varying vec3 vRmW;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ int i=int(bakeId+.5); int w=textureSize(uBake1,0).x; ivec2 q=ivec2(i%w,i/w); vB1=texelFetch(uBake1,q,0); vB2=texelFetch(uBake2,q,0); vRmUv=uv; vRmW=(modelMatrix*vec4(position,1.)).xyz; }`);
    let fs = s.fragmentShader;
    fs = fs.replace('#include <common>', `#include <common>
uniform sampler2D tAlb,tNrm,uSunMap; uniform vec2 uSize; uniform float uNs,uTrans,uRb,uSunK; uniform vec3 uSky,uSunB,uFire,uLampC,uAmb,uTint,uEnvPos,uGlow; uniform mat4 uSunMat; varying vec2 vRmUv; varying vec4 vB1,vB2; varying vec3 vRmW;
float rmUnpack(vec4 c){ return dot(c,vec4(1.,1./255.,1./65025.,1./16581375.)); }
float rmFar(vec3 p,vec3 n){ vec4 h=uSunMat*vec4(p+n*.012,1.); vec3 c=h.xyz*.5+.5; if(any(lessThan(c.xy,vec2(.004)))||any(greaterThan(c.xy,vec2(.996))))return 1.; float a=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832, s=0.; vec2 tx=vec2(1./float(textureSize(uSunMap,0).x))*4.2;
  for(int i=0;i<16;i++){ float r=sqrt((float(i)+.5)/16.), t=float(i)*2.39996+a; s+=step(c.z-.0016,rmUnpack(textureLod(uSunMap,c.xy+vec2(cos(t),sin(t))*r*tx,0.))); } return s/16.; }`);
    // Texturen
    fs = fs.replace('#include <map_fragment>', o.floor ? HERRING + 'diffuseColor.rgb*=rmA.rgb;' : set ? `vec2 rmT=vRmUv/uSize; vec4 rmA=texture2D(tAlb,rmT); rmA.rgb*=rmA.rgb; vec4 rmN=texture2D(tNrm,rmT); vec2 rmD=(rmN.xy*2.-1.)*uNs; diffuseColor.rgb*=rmA.rgb;` : 'vec4 rmA=vec4(1.); vec4 rmN=vec4(.5,.5,1.,1.); vec2 rmD=vec2(0.);');
    fs = fs.replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(roughness*rmA.a+uRb,.04,1.);');
    fs = fs.replace('#include <normal_fragment_maps>', o.floor ? 'normal=normalize((viewMatrix*vec4(normalize(vec3(rmD.x,1.,-rmD.y)),0.)).xyz);' : set ? `{ vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition); vec2 s0=dFdx(vRmUv),s1=dFdy(vRmUv); vec3 a=cross(q1,normal),b=cross(normal,q0); vec3 T=a*s0.x+b*s1.x,Bt=a*s0.y+b*s1.y; float d=max(dot(T,T),dot(Bt,Bt)); float k=d==0.?0.:inversesqrt(d); normal=normalize(normal+(T*rmD.x+Bt*rmD.y)*k*faceDirection); }` : '');
    // Punktlichter wirken nur auf Figuren; der Raum nutzt das vorberechnete Licht.
    let lb = THREE.ShaderChunk.lights_fragment_begin.replace('( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '( 0 > 1 )');
    lb = lb.replace('float rmSunW = rmSun( rmWp );', 'float rmSunW = rmSun( vRmW ); if( rmSunW > .002 ) rmSunW *= rmFar( vRmW, rmWn );').replace('IncidentLight directLight;', 'vec3 rmWn=normalize(nonPerturbedNormal*mat3(viewMatrix)), rmNn=normalize(normal*mat3(viewMatrix));\nIncidentLight directLight;');
    fs = fs.replace('#include <lights_fragment_begin>', lb);
    fs = fs.replace('#include <lights_fragment_maps>', /* glsl */`
      vec3 rmWl=normalize(vec3(-2.75,1.05,clamp(vRmW.z,-1.3,1.55))-vRmW); float rmDt=clamp((dot(rmNn,rmWl)+.45)/(dot(rmWn,rmWl)+.45),.35,1.9);
      vec3 rmDir=uSky*vB1.r*rmDt+uFire*vB1.b+uLampC*vB1.a, rmInd=(uSky*vB2.r+uSunB*vB2.g+uFire*vB2.b+uLampC*vB2.a)*uTint+uAmb;
      irradiance+=(rmDir+rmInd)*rmN.z;
      #ifdef USE_ENVMAP
      { vec3 V=normalize(cameraPosition-vRmW), R=reflect(-V,rmNn); R=normalize(mix(R,rmNn,pow4(material.roughness))); vec3 lo=vec3(${f(ROOM.x0)},${f(ROOM.fl)},${f(ROOM.z0)}), hi=vec3(${f(ROOM.x1)},${f(ROOM.ce)},${f(ROOM.z1)}); vec3 iv=1./(abs(R)+1e-4)*sign(R+1e-6); vec3 tt=max((lo-vRmW)*iv,(hi-vRmW)*iv); float k=max(min(min(tt.x,tt.y),tt.z),.05); vec3 Q=vRmW+R*k-uEnvPos; Q=normalize(mix(Q,R*length(Q),material.roughness*.5));
        float E=dot(rmDir+rmInd,vec3(.3,.6,.1)), oc=clamp(E/(dot(uSky,vec3(.3,.6,.1))*.085+.02),0.,1.); oc=mix(oc,1.,.12); radiance+=textureLod(envMap,envMapRotation*Q,roughnessToMip(material.roughness)).rgb*envMapIntensity*oc*rmN.z; }
      #endif
      ${o.trans ? 'reflectedLight.directDiffuse+=diffuseColor.rgb*uTrans*(uSky*.42*smoothstep(-.7,.4,vRmW.y)*(.65+.35*rmN.z)+uSunB*.055*smoothstep(-.2,.6,vRmW.y))*(.55+.45*abs(rmWn.z));' : ''}
      ${o.shade ? 'totalEmissiveRadiance+=uGlow*diffuseColor.rgb*(.55+.75*exp(-pow((vRmUv.y-.13)*7.,2.)));' : ''}
      ${o.ember ? 'float rmEn=textureLod(tAlb,rmT*vec2(1.7,2.6)+.3,2.5).g+.5*(textureLod(tAlb,rmT*vec2(4.7,5.6),1.5).g-.25); float rmEm=smoothstep(.235,.13,rmEn)*(.35+.65*smoothstep(1.,.7,rmN.z))*smoothstep(-.47,-.60,vRmW.y)*step(2.8,vRmW.x)*step(abs(vRmW.z),.5)*smoothstep(.36,.12,abs(vRmW.z)); totalEmissiveRadiance+=uGlow*vec3(1.,.42,.16)*rmEm*(.25+rmEm*.75);' : ''}`);
    // Glanzlichter begrenzen: Halbfloat-Ziele (Umgebungsaufnahme, Bloom) dürfen nicht überlaufen
    fs = fs.replace('#include <opaque_fragment>', '#include <opaque_fragment>\nif( any( isnan( gl_FragColor ) ) ) gl_FragColor = vec4( 0., 0., 0., 1. ); gl_FragColor.rgb = clamp( gl_FragColor.rgb, 0., 40. );');
    s.fragmentShader = fs;
  };
  return m;
}
export { TEX_SIZE };
