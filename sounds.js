/*
 작은 비눗방울의 날 (Little Bubble Days)
   Author: 사라 (JALILVAND SARA)
   Seoul National University of Science and Technology · UX Media Studio · 2026-2학기
   © 2026 JALILVAND SARA. All rights reserved.
   Libraries / assets:
    - Google MediaPipe Tasks Vision (Hand Landmarker) — Apache License 2.0
    - Google Fonts Gaegu and Gowun Dodum — SIL Open Font License 1.1
    - Background music (assets/bgm.mp3) from Pixabay — Pixabay Content License
*/
/* ============================================================================
   sounds.js — Little Bubble Days V19.5: the complete sound pack.
   Every sound is built from the Web Audio API (oscillators + noise + filters + envelopes).
   No audio files are used. Soft, warm, round: a gentle picture-book bath, never harsh or startling.

   SIGNAL PATH (one AudioContext, started on the camera-permission click):
     each sound -> its own gain (SOUND_VOLUMES) -> master gain (MASTER_VOLUME) -> gentle compressor
     -> small make-up gain -> speakers.
   ========================================================================== */

/* ---------- 1) VOLUMES: tweak here ----------
   MASTER_VOLUME: everything at once (0.7 now; 1.0 would be the old V19.5 level).
   SOUND_VOLUMES: one number per sound. They were measured so every sound feels about equally loud
   (single hits all about -20 dB; soft ticks, screen sounds and loops are a few dB lower on purpose).
   Measured with the compressor on. Change in small steps. */
export const MASTER_VOLUME=0.7; // V19.6: 30% quieter overall (was 1.0)
// V19.7: background music (assets/bgm.mp3, used exactly as it is). 0..1 of the file's own level.
// It has its own gain and does NOT go through MASTER_VOLUME or the effects compressor.
export const MUSIC_VOLUME=0.2;
export const MUSIC_FILE='./assets/bgm.mp3';
export const MUSIC_LOOP_END=95.0;   // the file is silent after ~95.0 s: loop back here, no gap
export const MUSIC_FADE_IN=2;       // seconds
export const SOUND_VOLUMES={
  // --- buttons and screens
  uiHover:     0.66,  // finger starts hovering a button (soft tick)
  uiClick:     0.77,  // a button is selected (mouse or finger dwell)
  chipSelect:  0.44,  // color chip chosen
  pageTurn:    0.67,  // ranking 이전 / 다음
  pause:       0.34,  // 일시정지
  resume:      0.34,  // 계속하기
  screenAppear:0.18,  // message / screen appears (very soft)
  // --- transitions
  transition:  0.18,  // the 3-second bubble transition
  stageCard:   0.58,  // storybook stage card (paper page turn)
  // --- soap
  soapVanish:  0.41,  // soap vanishes
  foamPop:     0.50,  // a tiny, very soft foam bubble pop while the soap moves (sparse, random)
  // --- bubbles
  pop:         1.06,  // normal bubble pop
  popBad:      0.80,  // minus-points pop (duller)
  popSpecial:  0.58,  // star / heart / bunny pop (sparkly)
  splash:      0.48,  // spray of many tiny bubbles
  // --- giant bubble
  giantArm:    0.35,  // pinch detected
  giantGrow:   0.31,  // each grow step (pitch rises)
  giantBurst:  0.36,  // the big burst
  // --- duck
  duckPaddle:  0.17,  // water paddling while the duck moves (loop)
  duckCollect: 0.72,  // duck collects a bubble
  duckFade:    1.90,  // a bubble fades away on the water
  duckSqueak:  0.37,  // occasional rubber-duck squeak
  // --- mirror (no sound while drawing; only the two wipes)
  mirrorUndo:  0.96,  // 되돌리기 wipe
  mirrorClear: 0.51,  // 다 지우기 big wipe
  // --- timer, endings
  tick:        0.77,  // last 3 seconds of a stage
  stageEnd:    0.16,  // gentle happy chime
  celebrate:   0.13   // result screen, small warm celebration
};
export const SOUND_CHAIN={threshold:-16,knee:18,ratio:3,attack:.006,release:.2,makeupDb:3};
// how many of a kind may play at once (more are skipped, the rest get a little quieter)
const GROUP_LIMIT={pop:3,splash:2,ui:3,long:3,big:1,foam:2};
const MAX_TOTAL=10;

/* ---------- 2) small tools ---------- */
const rnd=(a,b)=>a+Math.random()*(b-a);
const noiseBuffers=new WeakMap();
function noiseBuffer(ac){
  let b=noiseBuffers.get(ac);if(b)return b;
  b=ac.createBuffer(1,ac.sampleRate*2,ac.sampleRate);
  const d=b.getChannelData(0);let last=0;
  for(let i=0;i<d.length;i++){const w=Math.random()*2-1;last=last*.55+w*.45;d[i]=last*1.6} // slightly soft noise, not hissy
  noiseBuffers.set(ac,b);return b;
}
function env(param,t,a,peak,d){
  param.setValueAtTime(.0001,t);
  param.exponentialRampToValueAtTime(Math.max(.0002,peak),t+a);
  param.exponentialRampToValueAtTime(.0001,t+a+d);
}
function filter(ac,type,f,q=.7){const n=ac.createBiquadFilter();n.type=type;n.frequency.value=f;n.Q.value=q;return n}
// a soft pitched blip
function tone(ac,out,{t,f,f2=f,dur,peak=1,a=.006,type='sine',lp=0}){
  const o=ac.createOscillator(),g=ac.createGain();o.type=type;
  o.frequency.setValueAtTime(f,t);if(f2!==f)o.frequency.exponentialRampToValueAtTime(f2,t+a+dur);
  env(g.gain,t,a,peak,dur);o.connect(g);
  if(lp){const l=filter(ac,'lowpass',lp,.5);g.connect(l);l.connect(out)}else g.connect(out);
  o.start(t);o.stop(t+a+dur+.04);
}
// a burst of filtered noise (water, air, paper, foam)
function noise(ac,out,{t,dur,f,f2=f,q=.8,peak=1,a=.01,type='bandpass',lp=0}){
  const s=ac.createBufferSource();s.buffer=noiseBuffer(ac);s.loop=true;
  const b=filter(ac,type,f,q);b.frequency.setValueAtTime(f,t);if(f2!==f)b.frequency.exponentialRampToValueAtTime(f2,t+a+dur);
  const g=ac.createGain();env(g.gain,t,a,peak,dur);
  s.connect(b);b.connect(g);
  if(lp){const l=filter(ac,'lowpass',lp,.5);g.connect(l);l.connect(out)}else g.connect(out);
  s.start(t,Math.random()*1.5);s.stop(t+a+dur+.04);
}
// bell-like soft note (chimes)
function bell(ac,out,t,f,peak=1,dur=.7){
  tone(ac,out,{t,f,dur,peak,a:.008,lp:5200});
  tone(ac,out,{t,f:f*2,dur:dur*.5,peak:peak*.18,a:.006,lp:6000});
  tone(ac,out,{t,f:f*3.01,dur:dur*.3,peak:peak*.06,a:.004,type:'triangle',lp:6000});
}
// one small wet bubble pop
function smallPop(ac,out,t,{f=rnd(900,1300),peak=1,len=rnd(.05,.075),lp=3500}={}){
  tone(ac,out,{t,f,f2:f*.28,dur:len,peak,a:.002,lp});
  noise(ac,out,{t,dur:.025,f:rnd(2200,3200),q:1.5,peak:peak*.45,a:.001});
  tone(ac,out,{t:t+.01,f:rnd(300,380),f2:200,dur:.06,peak:peak*.3,a:.004});
  if(Math.random()<.5)tone(ac,out,{t:t+.03,f:rnd(1500,2200),f2:rnd(700,1000),dur:.03,peak:peak*.22,a:.002,lp});
}
function splashCluster(ac,out,t,n,spread,peak=1){
  for(let i=0;i<n;i++){
    const at=t+rnd(0,spread),f=rnd(1100,2200);
    tone(ac,out,{t:at,f,f2:f*.35,dur:rnd(.025,.05),peak:peak*rnd(.3,.7),a:.002,lp:4000});
  }
  noise(ac,out,{t,dur:spread+.15,f:1400,f2:600,q:.7,peak:peak*.5,a:.04,lp:2500});
}

/* ---------- 3) THE SOUNDS (one-shot) ----------
   group: how they share the polite limit.  dur: about how long they ring (seconds).
   gap: minimum seconds between two plays of the same sound.  fn(ac,out,t,options) builds the sound. */
export const DEFS={
  // ---- buttons and screens
  uiHover:{group:'ui',dur:.12,gap:.12,fn(ac,o,t){
    const f=rnd(1050,1200);
    tone(ac,o,{t,f,f2:f*.92,dur:.045,peak:1,a:.004,lp:2500});
    noise(ac,o,{t,dur:.015,f:3000,q:2,peak:.25,a:.002});
  }},
  uiClick:{group:'ui',dur:.25,gap:.05,fn(ac,o,t){
    const f=rnd(500,560);
    tone(ac,o,{t,f,f2:f*.62,dur:.09,peak:1,a:.004,lp:2200});
    tone(ac,o,{t,f:rnd(150,175),f2:130,dur:.09,peak:.7,a:.004});
    noise(ac,o,{t,dur:.02,f:1800,q:.8,peak:.15,a:.002});
  }},
  chipSelect:{group:'ui',dur:.3,gap:.05,fn(ac,o,t){
    const f=rnd(620,660);
    tone(ac,o,{t,f,dur:.09,peak:.9,a:.006,lp:3000});
    tone(ac,o,{t:t+.06,f:f*1.5,dur:.12,peak:.8,a:.006,lp:3200});
  }},
  pageTurn:{group:'ui',dur:.35,gap:.1,fn(ac,o,t){
    noise(ac,o,{t,dur:.18,f:3200,f2:1400,q:.7,peak:1,a:.03,lp:5000});
    noise(ac,o,{t:t+.1,dur:.1,f:2200,f2:900,q:.7,peak:.6,a:.02,lp:4500});
  }},
  pause:{group:'ui',dur:.3,gap:.1,fn(ac,o,t){
    tone(ac,o,{t,f:640,dur:.1,peak:.9,a:.008,lp:2400});
    tone(ac,o,{t:t+.09,f:480,dur:.14,peak:.9,a:.008,lp:2400});
  }},
  resume:{group:'ui',dur:.3,gap:.1,fn(ac,o,t){
    tone(ac,o,{t,f:480,dur:.1,peak:.9,a:.008,lp:2400});
    tone(ac,o,{t:t+.09,f:640,dur:.14,peak:.9,a:.008,lp:2400});
  }},
  screenAppear:{group:'ui',dur:.45,gap:.3,fn(ac,o,t){
    const f=rnd(420,460);
    tone(ac,o,{t,f,f2:f*1.12,dur:.22,peak:.8,a:.05,lp:1500});
    noise(ac,o,{t,dur:.2,f:2500,f2:3500,q:.6,peak:.25,a:.06,lp:4000});
  }},
  // ---- transitions
  transition:{group:'long',dur:3,gap:1,fn(ac,o,t){          // soft airy bubbly whoosh, about 3 s
    noise(ac,o,{t,dur:1.5,f:400,f2:1600,q:.8,peak:1,a:.5,lp:3000});
    noise(ac,o,{t:t+1.3,dur:1.5,f:1600,f2:450,q:.8,peak:.9,a:.2,lp:3000});
    for(let i=0;i<22;i++){
      const f=rnd(380,900);
      tone(ac,o,{t:t+rnd(.1,2.7),f,f2:f*rnd(1.3,1.8),dur:rnd(.06,.12),peak:rnd(.35,.8),a:.01,lp:2500});
    }
  }},
  stageCard:{group:'long',dur:.7,gap:.5,fn(ac,o,t){          // paper page turn
    noise(ac,o,{t,dur:.32,f:2600,f2:900,q:.7,peak:1,a:.05,lp:4500});
    noise(ac,o,{t:t+.22,dur:.22,f:1800,f2:700,q:.7,peak:.6,a:.03,lp:4000});
    tone(ac,o,{t:t+.34,f:130,f2:95,dur:.1,peak:.35,a:.006});
  }},
  // ---- soap
  soapVanish:{group:'long',dur:.45,gap:.3,fn(ac,o,t){        // soft "fwoop"
    tone(ac,o,{t,f:280,f2:720,dur:.22,peak:1,a:.02,lp:1800});
    noise(ac,o,{t,dur:.18,f:900,f2:2200,q:1.2,peak:.6,a:.02,lp:3500});
  }},
  foamPop:{group:'foam',dur:.1,gap:.08,fn(ac,o,t){              // tiny foam bubble: soft, high, very short
    const f=rnd(1700,2700);
    tone(ac,o,{t,f,f2:f*.3,dur:rnd(.02,.04),peak:1,a:.002,lp:3200});
    noise(ac,o,{t,dur:.012,f:rnd(3000,4200),q:1.5,peak:.25,a:.001,lp:5000});
  }},
  // ---- bubbles
  pop:{group:'pop',dur:.15,gap:.03,fn(ac,o,t){smallPop(ac,o,t)}},
  popBad:{group:'pop',dur:.22,gap:.03,fn(ac,o,t){             // duller, lower
    const f=rnd(480,560);
    tone(ac,o,{t,f,f2:f*.4,dur:rnd(.08,.11),peak:1,a:.004,lp:1100});
    noise(ac,o,{t,dur:.05,f:900,q:1,peak:.3,a:.002,lp:1800});
  }},
  popSpecial:{group:'pop',dur:.55,gap:.05,fn(ac,o,t){         // brighter, a little sparkle
    smallPop(ac,o,t,{f:rnd(1100,1500)});
    [1760,2349,2960].forEach((f,i)=>tone(ac,o,{t:t+.03+i*.05,f:f*rnd(.97,1.03),dur:.12,peak:.45-.12*i,a:.004,lp:6000}));
  }},
  splash:{group:'splash',dur:.6,gap:.08,fn(ac,o,t,opt={}){splashCluster(ac,o,t,opt.n||7,opt.spread||.4,1)}},
  // ---- giant bubble
  giantArm:{group:'long',dur:.4,gap:.1,fn(ac,o,t){
    tone(ac,o,{t,f:523,dur:.12,peak:.8,a:.008,lp:2600});
    tone(ac,o,{t:t+.09,f:659,dur:.16,peak:.8,a:.008,lp:2600});
  }},
  giantGrow:{group:'long',dur:.5,gap:.1,fn(ac,o,t,opt={}){   // stretchy rising bloop; pitch rises with each step
    const step=opt.step||1,f=230+step*52;
    tone(ac,o,{t,f,f2:f*rnd(1.65,1.8),dur:.24,peak:1,a:.035,lp:1500});
    tone(ac,o,{t,f:f*2,f2:f*2*1.7,dur:.2,peak:.25,a:.035,lp:2500});
  }},
  giantBurst:{group:'big',dur:1.4,gap:.5,fn(ac,o,t){
    tone(ac,o,{t,f:700,f2:120,dur:.14,peak:1,a:.003,lp:3000});
    tone(ac,o,{t,f:150,f2:70,dur:.22,peak:.9,a:.004});
    noise(ac,o,{t,dur:.5,f:1800,f2:500,q:.6,peak:.7,a:.01,lp:3500});
    splashCluster(ac,o,t+.05,14,.7,.9);
  }},
  // ---- duck
  duckCollect:{group:'pop',dur:.3,gap:.03,fn(ac,o,t){          // cute "blup"
    tone(ac,o,{t,f:460,f2:880,dur:.07,peak:1,a:.004,lp:2500});
    tone(ac,o,{t:t+.07,f:1100,f2:400,dur:.05,peak:.6,a:.002,lp:3000});
    noise(ac,o,{t:t+.07,dur:.02,f:2600,q:1.5,peak:.2,a:.001});
  }},
  duckFade:{group:'pop',dur:.12,gap:.05,fn(ac,o,t){            // tiny soft pop
    const f=rnd(1500,2000);
    tone(ac,o,{t,f,f2:f*.5,dur:.035,peak:.5,a:.003,lp:3500});
    noise(ac,o,{t,dur:.015,f:3000,q:1.5,peak:.2,a:.001});
  }},
  duckSqueak:{group:'long',dur:.45,gap:2,fn(ac,o,t){
    tone(ac,o,{t,f:1250,f2:1850,dur:.09,peak:1,a:.01,type:'triangle',lp:3200});
    tone(ac,o,{t:t+.11,f:1900,f2:1350,dur:.1,peak:.9,a:.01,type:'triangle',lp:3200});
  }},
  // ---- mirror
  mirrorUndo:{group:'long',dur:.4,gap:.2,fn(ac,o,t){
    noise(ac,o,{t,dur:.2,f:2000,f2:1000,q:1.4,peak:1,a:.04,lp:3500});
  }},
  mirrorClear:{group:'long',dur:.9,gap:.3,fn(ac,o,t){
    noise(ac,o,{t,dur:.28,f:1400,f2:2400,q:1.2,peak:1,a:.05,lp:3800});
    noise(ac,o,{t:t+.25,dur:.4,f:2400,f2:900,q:1.2,peak:1,a:.04,lp:3800});
    noise(ac,o,{t,dur:.5,f:500,q:.6,peak:.4,a:.08,lp:900});
  }},
  // ---- timer and endings
  tick:{group:'ui',dur:.1,gap:.4,fn(ac,o,t){
    tone(ac,o,{t,f:560,dur:.05,peak:1,a:.003,lp:2200});
    noise(ac,o,{t,dur:.01,f:1800,q:3,peak:.25,a:.001});
  }},
  stageEnd:{group:'long',dur:1.3,gap:.8,fn(ac,o,t){
    [523.25,659.25,783.99].forEach((f,i)=>bell(ac,o,t+i*.13,f,.9,.7));
  }},
  celebrate:{group:'long',dur:2.6,gap:1.5,fn(ac,o,t){
    [523.25,587.33,659.25,783.99,880,1046.5].forEach((f,i)=>bell(ac,o,t+i*.12,f,.7,.9));
    [523.25,659.25,783.99].forEach(f=>bell(ac,o,t+.85,f,.55,1.3));
    for(let i=0;i<4;i++)smallPop(ac,o,t+rnd(.3,1.4),{peak:.3});
  }}
};

/* ---------- 4) CONTINUOUS SOUND (follows movement, silent when still): only the duck's paddling is left ---------- */
function loopSource(ac){const s=ac.createBufferSource();s.buffer=noiseBuffer(ac);s.loop=true;s.start(0,Math.random()*1.5);return s}
function lfo(ac,freq,depth,param){const o=ac.createOscillator(),g=ac.createGain();o.frequency.value=freq;g.gain.value=depth;o.connect(g);g.connect(param);o.start();return o}
export const LOOP_DEFS={
  // soft water paddling: slow lapping
  duckPaddle(ac,out){
    const bp=filter(ac,'bandpass',600,.7),lp=filter(ac,'lowpass',1200,.5),am=ac.createGain();am.gain.value=.4;
    lfo(ac,2.6,.6,am.gain);loopSource(ac).connect(bp);bp.connect(lp);lp.connect(am);am.connect(out);
    return{set(v,t){bp.frequency.setTargetAtTime(500+v*500,t,.08)}};
  }
};

/* ---------- 5) THE ENGINE ---------- */
let ac=null,master=null,isEnabled=()=>true,muted=false,musicMute=null; // V19.9: muted = the speaker icon is off
const counts={};let total=0;const lastPlayed={};
const loops={};   // name -> {ctl,gain,lastSet}
export function buildChain(audio,volume=MASTER_VOLUME){
  const m=audio.createGain();m.gain.value=volume;
  const c=audio.createDynamicsCompressor();
  c.threshold.value=SOUND_CHAIN.threshold;c.knee.value=SOUND_CHAIN.knee;c.ratio.value=SOUND_CHAIN.ratio;
  c.attack.value=SOUND_CHAIN.attack;c.release.value=SOUND_CHAIN.release;
  const up=audio.createGain();up.gain.value=Math.pow(10,SOUND_CHAIN.makeupDb/20);
  m.connect(c);c.connect(up);up.connect(audio.destination);
  return m;
}
export function init(options={}){if(options.enabled)isEnabled=options.enabled}
// Call from a user gesture (the camera permission click). Safe to call again and again.
export function start(){
  try{
    if(!ac){ac=new (window.AudioContext||window.webkitAudioContext)();master=buildChain(ac);master.gain.value=muted?0:MASTER_VOLUME}
    if(ac.state==='suspended')ac.resume();
  }catch(error){console.info('소리를 시작하지 못했어요.',error)}
  return ac;
}
export function play(name,options){
  const def=DEFS[name];
  if(!def||!ac||muted||(!isEnabled()&&!(options&&options.force)))return false;
  if(ac.state==='suspended')ac.resume();
  const now=performance.now()/1000;
  if(lastPlayed[name]&&now-lastPlayed[name]<def.gap)return false;
  const inGroup=counts[def.group]||0;
  if(inGroup>=GROUP_LIMIT[def.group]||total>=MAX_TOTAL)return false;
  lastPlayed[name]=now;counts[def.group]=inGroup+1;total++;
  const g=ac.createGain();
  g.gain.value=(SOUND_VOLUMES[name]||.5)/(1+.3*inGroup)/(1+.08*total); // stacked sounds are made quieter
  g.connect(master);
  try{def.fn(ac,g,ac.currentTime+.005,options||{})}catch(error){console.info('소리 만들기 실패',name,error)}
  setTimeout(()=>{counts[def.group]=Math.max(0,(counts[def.group]||1)-1);total=Math.max(0,total-1);try{g.disconnect()}catch{}},(def.dur+.1)*1000);
  return true;
}
// intensity 0..1; call it every frame while the movement happens. It fades out by itself when calls stop.
export function loop(name,intensity){
  if(!ac||muted||!isEnabled()||!LOOP_DEFS[name])return;
  if(ac.state==='suspended')ac.resume();
  let l=loops[name];
  if(!l){const g=ac.createGain();g.gain.value=0;g.connect(master);l={gain:g,ctl:LOOP_DEFS[name](ac,g),lastSet:0};loops[name]=l}
  const v=Math.max(0,Math.min(1,intensity)),t=ac.currentTime;
  l.lastSet=performance.now();l.ctl.set(v,t);
  l.gain.gain.setTargetAtTime((SOUND_VOLUMES[name]||.5)*(.25+.75*v),t,.06);
}
setInterval(()=>{ // a loop with no update for a moment goes quiet
  if(!ac)return;const nowMs=performance.now();
  for(const name in loops){const l=loops[name];if(l.lastSet&&(nowMs-l.lastSet>150||!isEnabled()||muted)){l.lastSet=0;l.gain.gain.setTargetAtTime(0,ac.currentTime,.05)}}
},60);
export function silenceAll(){if(!ac)return;for(const name in loops){loops[name].lastSet=0;loops[name].gain.gain.setTargetAtTime(0,ac.currentTime,.03)}}
// V19.7: background music. Start it from the camera permission click. Starts once and then never stops or restarts.
let musicState='idle'; // idle | loading | playing
export async function startMusic(){
  if(musicState!=='idle')return;
  const audio=start();if(!audio)return;
  musicState='loading';
  try{
    const response=await fetch(MUSIC_FILE);
    if(!response.ok)throw new Error('bgm '+response.status);
    const buffer=await audio.decodeAudioData(await response.arrayBuffer());
    const gain=audio.createGain();gain.gain.value=0;
    musicMute=audio.createGain();musicMute.gain.value=muted?0:1; // V19.9: the speaker icon fades this, the music keeps running
    gain.connect(musicMute);musicMute.connect(audio.destination);
    const source=audio.createBufferSource();source.buffer=buffer;
    source.loop=true;source.loopStart=0;source.loopEnd=Math.min(MUSIC_LOOP_END,buffer.duration);
    source.connect(gain);
    const t=audio.currentTime;
    gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(MUSIC_VOLUME,t+MUSIC_FADE_IN);
    source.start(t);
    musicState='playing';
    if(audio.state==='suspended')audio.resume();
  }catch(error){musicState='failed';console.info('배경 음악을 불러오지 못했어요. 음악 없이 계속해요.',error)}
}
// V19.9: speaker icon. Muting fades the music and the effects to silence; nothing restarts or stops.
export function setMuted(value){
  muted=!!value;
  if(!ac)return;
  const t=ac.currentTime;
  if(master)master.gain.setTargetAtTime(muted?0:MASTER_VOLUME,t,.07);
  if(musicMute)musicMute.gain.setTargetAtTime(muted?0:1,t,.12);
  if(muted)silenceAll();
  else if(ac.state==='suspended')ac.resume();
}
export function isMuted(){return muted}
export function isRunning(){return !!ac&&ac.state==='running'}
