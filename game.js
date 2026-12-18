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
/* Little Bubble Days V19 — index-only 250ms dwell selection and independent pinch gameplay.
   V19: age levels (LEVELS), age in rankings, rubber-duck stage, steamy-mirror ending.
   NAVIGATION DETECTOR: 250ms index fingertip hover for ALL buttons and menus (except
   initial physical camera consent); name/age may additionally use mouse+keyboard.
   GAMEPLAY DETECTOR: thumb + index pinch for popping bubbles and growing giant bubble.
   One webcam, separate HandLandmarker models, separate gesture states and rates.
   All original image, palette, and scoring assets are kept unchanged.
*/
import * as Sound from './sounds.js?v=2033'; // V19.5: the whole synthesized sound pack lives in sounds.js
const $ = id => document.getElementById(id);
const world = $('world'), video = $('webcam'), canvas = $('gameCanvas'), ctx = canvas.getContext('2d');
const colors = ['#79c3e3', '#f49aaa', '#d0b1ed', '#a5d99c'];
const panels = ['permissionScreen','navigationScreen','storyScreen','profileScreen','memoryScreen','colorScreen','messageScreen','stageCard','mirrorScreen','resultScreen'];

/* ---------- AGE LEVELS — tweak the numbers here ----------
   A = age 1–4, B = age 5–7, C = age 8–10 (C is the original, hardest game).
   bubbleSize   : multiplier on bubble radius (never below 1)
   fallSpeed    : multiplier on falling speed
   pinchReach   : multiplier on how far from a bubble a pinch still hits
   reverseRatios: Stage 2 mix of special / own-color (forbidden) / other bubbles
   duckBubbleSize, duckDrift, duckLife : rubber-duck bubbles: size, bobbing amount, and how long they stay (younger = longer)
   shortText    : true = 1–2 short lines in message screens (level A only)
   The giant bubble always needs 5 grows for every age. */
const LEVELS={
  A:{maxAge:4, bubbleSize:1.25,fallSpeed:.80,pinchReach:1.30,reverseRatios:{special:.30,forbidden:.25,other:.45},duckBubbleSize:1.25,duckDrift:.60,duckLife:1.25,shortText:true},
  B:{maxAge:7, bubbleSize:1.12,fallSpeed:.90,pinchReach:1.15,reverseRatios:{special:.27,forbidden:.30,other:.43},duckBubbleSize:1.12,duckDrift:.80,duckLife:1.10,shortText:false},
  C:{maxAge:10,bubbleSize:1.00,fallSpeed:1.0,pinchReach:1.00,reverseRatios:{special:.25,forbidden:.35,other:.40},duckBubbleSize:1.00,duckDrift:1.0,duckLife:1.00,shortText:false}
};
// Rubber-duck stage base numbers (level C values; levels scale them above).
// V19.2: bubbles appear ON the water, rise in, bob in place and pop away by themselves.
// lifeMin/lifeMax = seconds a bubble stays; fadeIn/fadeOut in seconds; bobY/driftX = small movement in px.
const DUCK_STAGE={seconds:20,points:5,radiusMin:24,radiusMax:38,spawnEvery:.3,maxBubbles:22,startBubbles:14,
  lifeMin:4,lifeMax:6,fadeIn:.4,fadeOut:.6,bobY:7,driftX:10};
const MIRROR_SECONDS=40;
// Mirror stage only: the pinch counts as released above this finger gap (other stages keep 0.91),
// and a point that jumps farther than this share of the mirror width in one frame is ignored.
const MIRROR_RELEASE_GAP=.80;
const MIRROR_JUMP_FRACTION=.15;
const PLAY_PHASES=['my','reverse','duck','giant'];
const PLAY_UI_IDS=['pauseBtn','playBtn','restartBtn','backStageBtn','nextStageBtn','homeResetBtn','soundIconBtn']; // buttons the index finger may select during a stage
const random = (a,b) => a + Math.random()*(b-a);
const clamp = (n,a,b) => Math.min(b,Math.max(a,n));
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
let W=innerWidth,H=innerHeight,ratio=1,lastFrame=0;
let stream=null,visionLib=null,delayed=0;
const HISTORY_KEY='little-bubble-days-v11-best-scores';
let virtualClick=false; // index-finger dwell or physical mouse triggers UI; pinch is reserved for game objects
let gameVisualSeconds=0;
// V19.9: the mouse works together with the hand in every stage. Nothing here turns hand tracking off.
const mouse={x:0,y:0,seen:false,down:false,movedAt:0,pressAt:0,releaseAt:0,presses:0};

Sound.init({enabled:()=>state.sound});
const state = {
  phase:'permission', camera:false,loadingCamera:false,paused:false,preGameNavigation:true,name:'',age:7,
  selectedColor:colors[0],score:0,total:0,scores:{my:0,reverse:0,duck:0},correct:0,remaining:20,
  duck:{x:0,y:0,face:1,bob:0},waterBubbles:[],waterSpawn:0,mirrorTime:MIRROR_SECONDS,mirrorPicture:null,
  soap:{x:0,y:0,active:0},
  balls:[],particles:[],spawnTime:0,lastPop:0,hoverBall:null,
  hand:{visible:false,x:0,y:0,target:{x:0,y:0},cover:{x:0,y:0},rawCenter:null,shape:null,seenAt:0,
        gap:2,pinch:false,pinchCandidate:false,pinchCount:0,v:false,
        thumb:{x:0,y:0},index:{x:0,y:0},thumbTarget:null,indexTarget:null,
        tipSeenAt:0},
  giantStep:0,giantArmed:false,giantLast:0,giantTime:30,demo:null,guideUntil:0,randomColor:false,
  startedAnyStage:false,rewinding:false,mode:'hand', // V20: 'hand' (camera) or 'mouse' (no camera at all); chosen on the first screen

  speed:55,sensitivity:70,pastelTint:14,bubbleDensity:100,sound:true
};

/* Sensor 1 owns the only on-screen UI pointer; it NEVER generates game pops.
   Sensor 2 owns thumb-index gameplay events and NEVER presses UI buttons. */
// Dwell selection: one click after 250ms on a stable button, then require
// a deliberate finger move (35px) before another click can be generated.
const NAV_DWELL_MS=250;
const NAV_REARM_MOVE_PX=35;
const navSensor={visible:false,rawCenter:null,seenAt:0,index:{x:0,y:0},indexTarget:null,
  holdTarget:null,holdSince:0,holdProgress:0,
  clickAnchor:null};
const sensors={
  navigation:{name:'navigation',instance:null,promise:null,delegate:'GPU',rebuilding:false,errors:0,lastDetect:0,lastVideoTime:-1},
  gameplay:{name:'gameplay',instance:null,promise:null,delegate:'GPU',rebuilding:false,errors:0,lastDetect:0,lastVideoTime:-1}
};

// Avoid a detected pinch leaking across stages, messages or the tutorial.
let inputLockUntil=0;
function lockInput(ms=220){
  inputLockUntil=performance.now()+ms;
  handInput.pinchAt=0;handInput.releaseAt=0;mouse.pressAt=0;mouse.releaseAt=0;
  navSensor.holdTarget=null;navSensor.holdSince=0;navSensor.holdProgress=0;
  // Keep clickAnchor through a screen transition: staying over the same spot
  // must not auto-click the next screen's button by accident.
}
function only(id){for(const name of panels)$(name).hidden = name!==id;lockInput();if(id&&!['stageCard','mirrorScreen','resultScreen'].includes(id))Sound.play('screenAppear')}
function phase(name){state.phase=name;scene();lockInput();}
function scene(){
  // duck reuses the Stage 2 background layer (same Bubble Bath-2.png), mirror/result reuse the bath one.
  const mapping={soap:'soap','soap-vanish':'soap',my:'my',reverse:'reverse',duck:'reverse',giant:'giant',burst:'giant',mirror:'giant',result:'giant'};
  world.dataset.scene=mapping[state.phase==='stagecard'?state.cardKind:state.phase]||'illustration';
  $('homeResetBtn').hidden=!state.startedAnyStage;
}
function fit(){
  W=world.clientWidth||innerWidth;H=world.clientHeight||innerHeight;
  ratio=Math.min(2,devicePixelRatio||1);
  canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);ctx.setTransform(ratio,0,0,ratio,0,0)
}
new ResizeObserver(fit).observe(world);fit();
function delay(ms,fn){const t=++delayed;setTimeout(()=>{if(t===delayed)fn();},ms)}
function currentLevel(){const a=state.age;return a<=LEVELS.A.maxAge?LEVELS.A:a<=LEVELS.B.maxAge?LEVELS.B:LEVELS.C}
// Level A gets the short version of a message; B and C keep the full text.
function say(full,short){return currentLevel().shortText?short:full}

// V19.5: which sound each button makes (everything else gets the soft round click)
const CLICK_SOUND={pauseBtn:'pause',playBtn:'resume',rankPrev:'pageTurn',rankNext:'pageTurn',mirrorUndo:'mirrorUndo',mirrorClear:'mirrorClear'};
document.addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button||button.disabled)return;
  if(button.id==='soundIconBtn')return; // the speaker icon has its own handler
  Sound.start(); // a real click: start / wake the audio engine
  Sound.startMusic(); // V19.9: any first click starts the music too, so the icon always shows the real state
  const chip=button.classList.contains('color-chip')||button.classList.contains('extra-color');
  Sound.play(CLICK_SOUND[button.id]||(chip?'chipSelect':'uiClick'),{force:button.id==='soundToggle'&&!state.sound});
  button.classList.remove('clicked');void button.offsetWidth;button.classList.add('clicked');
  setTimeout(()=>button.classList.remove('clicked'),190);
},true);
/* V19.9: speaker icon. The icon always shows the real state: ON only while the audio runs and is not muted. */
const soundIconBtn=$('soundIconBtn');
function syncSoundIcon(){
  const on=Sound.isRunning()&&!Sound.isMuted(),value=on?'on':'off';
  if(soundIconBtn.dataset.state===value)return;
  soundIconBtn.dataset.state=value;soundIconBtn.setAttribute('aria-pressed',String(on));
  soundIconBtn.setAttribute('aria-label',on?'소리 끄기':'소리 켜기');
}
soundIconBtn.addEventListener('click',()=>{
  if(!Sound.isRunning()){Sound.setMuted(false);Sound.start();Sound.startMusic()} // first time: start the audio and the music
  else Sound.setMuted(!Sound.isMuted());
  syncSoundIcon();setTimeout(syncSoundIcon,120);setTimeout(syncSoundIcon,400);
  if(!Sound.isMuted())Sound.play('uiClick');
});
setInterval(syncSoundIcon,250);syncSoundIcon();
/* V19.4: boiling outlines. One tiny timer swaps which of the four filters the outlines use (~every 160 ms). */
let boilStep=0;
function boilTick(){
  const root=document.documentElement;
  if(!root.classList.contains('boiling'))root.classList.add('boiling');
  if(!document.hidden){boilStep=(boilStep+1+Math.floor(Math.random()*3))%4;root.dataset.boil=String(boilStep)}
  setTimeout(boilTick,150+Math.random()*30);
}
boilTick();
let toastTimer;
function toast(text){clearTimeout(toastTimer);const el=$('toast');el.textContent=text;el.classList.add('show');toastTimer=setTimeout(()=>el.classList.remove('show'),1700)}
function fitSentences(){
  for(const el of document.querySelectorAll('.layer:not([hidden]) .sentence')){
    el.style.fontSize='';
    const parent=el.closest('.paper-box');if(!parent)continue;
    const boxStyle=getComputedStyle(parent);
    const max=parent.clientWidth-parseFloat(boxStyle.paddingLeft)-parseFloat(boxStyle.paddingRight)-4;
    let n=parseFloat(getComputedStyle(el).fontSize);
    const range=document.createRange();range.selectNodeContents(el);
    while(range.getBoundingClientRect().width>max && n>11){
      n-=.5;el.style.fontSize=n+'px';
    }
  }
}
function refreshLayout(){requestAnimationFrame(()=>requestAnimationFrame(fitSentences))}
// The messages can display the PINCH-only instruction or the giant-bubble example.
function showMessage(title,lines,label,next,demo=null,extra=null){
  phase('message');$('messageTitle').textContent=title;
  $('messageBody').replaceChildren();
  if(extra)$('messageBody').append(extra());
  for(const line of (Array.isArray(lines)?lines:[lines])){
    const p=document.createElement('p');p.className='sentence';p.textContent=line;$('messageBody').append(p);
  }
  state.demo=demo;$('gestureDemo').hidden=!demo;
  const continueButton = $('messageContinue');
  continueButton.textContent = label;
  continueButton.onclick = typeof next === 'function' ? next : null;
  continueButton.disabled = typeof next !== 'function';
  only('messageScreen');refreshLayout();
}
function setPlayVisible(show){$('playScreen').hidden=!show;if(!show)hideHUD()}
// V19.9: a hint is a main line plus a very short mouse line under it
function setHint(main,mouseLine){
  const el=$('gameHint');el.replaceChildren(document.createTextNode(main));
  if(mouseLine){const s=document.createElement('small');s.textContent=mouseLine;el.append(s)}
}
function hideHUD(){for(const id of ['scoreHud','timerHud','gameHint','activeControls','runHistory'])$(id).hidden=true;state.paused=false;$('pausedOverlay').hidden=true}
function stageHUD(name){$('stageName').textContent=name;$('scoreValue').textContent=String(state.score);$('timeValue').textContent=String(Math.ceil(state.remaining));$('scoreHud').hidden=false;$('timerHud').hidden=false}

/* ---------- PERSISTENT BEST SCORES (browser localStorage) ---------- */
const MAX_RECORDS=10;
// A record is one person: name (any case) + age together. Same name, other age = another person.
function recordKey(name,age){return String(name||'').trim().toLocaleLowerCase()+'|'+(Number.isInteger(age)&&age>=1?age:'')}
// Merge duplicates (keep the higher score), sort best first, keep only the best 10.
function normalizeRecords(list){
  const byKey=new Map();
  for(const r of list){
    const key=recordKey(r.name,r.age),have=byKey.get(key);
    if(!have||r.score>have.score)byKey.set(key,{name:String(r.name).trim(),score:r.score,age:r.age});
  }
  return [...byKey.values()].sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,MAX_RECORDS);
}
function allRecords(){
  try{
    const data=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]');
    return Array.isArray(data)?normalizeRecords(data.filter(r=>r&&typeof r.name==='string'&&Number.isFinite(r.score)&&Number.isInteger(r.age)&&r.age>=1)):[];
  }catch{return []}
}
function saveRecord(){
  if(!state.name.trim())return;
  const records=allRecords();
  records.push({name:state.name.trim(),score:state.total,age:state.age}); // same name + age updates its row (the higher score stays)
  try{localStorage.setItem(HISTORY_KEY,JSON.stringify(normalizeRecords(records)))}catch(error){console.warn('기록을 저장하지 못했어요.',error)}
  showRecords();
}
// First load: tidy up old records (V19.8: records without an age are deleted; duplicates merged; best 10 kept).
try{const raw=localStorage.getItem(HISTORY_KEY);if(raw){const tidy=JSON.stringify(allRecords());if(tidy!==raw)localStorage.setItem(HISTORY_KEY,tidy)}}catch{}
// "7살 사라" — records saved before V19 have no age and show only the name.
function recordLabel(entry){return Number.isInteger(entry.age)&&entry.age>=1?`${entry.age}살 ${entry.name}`:entry.name}
function showRecords(){
  const list=$('recordEntries');list.replaceChildren();
  const records=allRecords().sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
  if(!records.length){
    const empty=document.createElement('p');empty.className='record-empty';empty.textContent='아직 기록이 없어요';list.append(empty);
  }
  for(const [rank,entry] of records.slice(0,6).entries()){
    const line=document.createElement('div');line.className='record-entry';
    const name=document.createElement('span');name.textContent=recordLabel(entry);name.title=recordLabel(entry);
    if(rank<3){const medal=document.createElement('span');medal.className='record-star '+['gold','silver','bronze'][rank];medal.textContent='★';medal.setAttribute('aria-label',`${rank+1}위`);line.append(medal);}
    const score=document.createElement('strong');score.textContent=String(entry.score);
    line.append(name,score);list.append(line);
  }
  if(records.length>6){const more=document.createElement('small');more.textContent=`외 ${records.length-6}명`;list.append(more)}
}

/* ---------- PAUSE / PLAY / RESTART (from first active game onwards) ---------- */
function syncPlayControls(){
  $('backStageBtn').disabled=state.phase==='my';
  $('pauseBtn').disabled=state.paused;
  $('playBtn').disabled=!state.paused;
  $('pausedOverlay').hidden=!state.paused;
}
function pauseGame(){
  if(!PLAY_PHASES.includes(state.phase)||state.paused||state.rewinding)return;
  state.paused=true;if(state.phase==='giant'){state.giantArmed=false;giantHint()}syncPlayControls();lockInput(180);
}
function playGame(){
  if(!state.paused||state.rewinding)return;
  state.paused=false;syncPlayControls();lockInput(600);
}
function restartStage(){
  if(!PLAY_PHASES.includes(state.phase)||state.rewinding)return;
  const current=state.phase;
  state.paused=false;
  state.particles=[];state.balls=[];
  lockInput(650);
  enterStage(current,{tutorial:false}); // the stage card first, then the stage starts again
}
$('pauseBtn').addEventListener('click',pauseGame);
$('playBtn').addEventListener('click',playGame);
$('restartBtn').addEventListener('click',restartStage);
// Shared three-second bubble/blur transition: previous stage and all exit/restart buttons.
// The visual is identical for every transition. UI and gameplay inputs are locked.
function populateBackTransition(){
  const layer=$('backTransitionBubbles');layer.replaceChildren();
  for(let i=0;i<46;i++){
    const b=document.createElement('span');b.className='rewind-bubble';
    const x=random(4,96),y=random(15,93),size=random(25,112);
    b.style.left=x+'%';b.style.top=y+'%';
    b.style.width=size+'px';b.style.height=size+'px';
    b.style.setProperty('--bubble-dx',random(-170,170)+'px');
    b.style.setProperty('--bubble-dy',random(-210,-25)+'px');
    b.style.animationDelay=random(0,.95).toFixed(2)+'s';
    b.style.animationDuration=random(1.5,2.4).toFixed(2)+'s';
    layer.append(b);
  }
}
function showBubbleTransition(message, after){
  if(state.rewinding)return false;
  state.rewinding=true;
  state.paused=true; // stop time, bubbles, Pinch actions during the 3-second overlay
  lockInput(3500);
  syncPlayControls();
  $('pausedOverlay').hidden=true;
  $('backTransition').hidden=false;Sound.play('transition');
  $('backTransitionMessage').textContent=message;
  populateBackTransition();
  delay(3000,()=>{
    $('backTransition').hidden=true;
    $('backTransitionBubbles').replaceChildren();
    state.rewinding=false;
    state.paused=false;
    after();
    // Stop an old hover/pinch from activating an overlapping new screen.
    lockInput(550);
  });
  return true;
}
function backStage(){
  const current=state.phase;
  if(!['reverse','duck','giant'].includes(current))return;
  showBubbleTransition('이전 단계로 돌아가고 있어요...',()=>{
    state.particles=[];
    state.balls=[];state.waterBubbles=[];
    if(current==='reverse'){
      state.scores.my=0;state.scores.reverse=0;state.scores.duck=0;state.total=0;
      enterStage('my',{tutorial:false});
    }else if(current==='duck'){
      state.scores.reverse=0;state.scores.duck=0;state.total=state.scores.my;
      enterStage('reverse',{tutorial:false});
    }else{ // giant → back to the duck stage
      state.scores.duck=0;state.total=state.scores.my+state.scores.reverse;
      enterStage('duck');
    }
  });
}
$('backStageBtn').addEventListener('click',backStage);
// V19.9: "다음 단계" = the stage's time just ran out. The score so far is kept.
function nextStage(){
  const mode=state.phase;
  if(!PLAY_PHASES.includes(mode)||state.paused||state.rewinding)return;
  lockInput(400);
  if(mode==='my'||mode==='reverse'){finishGestureGuide();endRound(mode)}
  else if(mode==='duck')endDuck();
  else{state.giantArmed=false;burstGiant()} // giant: burst, saveRecord, then the mirror
}
$('nextStageBtn').addEventListener('click',nextStage);

// "집으로 들어가기" returns to the finger-selection tutorial WITHOUT reloading
// the page or requesting the camera permission again. MediaPipe/webcam stay on.
function resetToNavigationGuide(){
  ++delayed; // cancel any older delayed stage/message actions
  state.particles=[];state.balls=[];state.waterBubbles=[];state.scores={my:0,reverse:0,duck:0};
  clearMirrorPicture();
  state.total=0;state.score=0;state.remaining=20;state.correct=0;
  state.giantStep=0;state.giantArmed=false;state.giantTime=30;
  state.guideUntil=0;state.demo=null;state.hoverBall=null;
  state.startedAnyStage=false;state.preGameNavigation=true;
  state.randomColor=false;state.selectedColor=colors[0];
  state.name='';state.age=7;
  $('playerName').value='';$('playerAge').value='';
  $('gestureGuide').hidden=true;$('pausedOverlay').hidden=true;
  $('extraColors').hidden=true;
  $('customColorButton').classList.remove('selected');
  $('randomColorButton').classList.remove('selected');
  document.querySelectorAll('.color-chip[data-color]').forEach(el=>el.classList.toggle('selected',el.dataset.color.toLowerCase()===colors[0]));
  drawPreview();
  setPlayVisible(false);
  goNavigationGuide();
}
function replayFromSoap(){
  ++delayed;
  state.particles=[];state.balls=[];state.waterBubbles=[];state.scores={my:0,reverse:0,duck:0};
  clearMirrorPicture();
  state.score=0;state.total=0;state.correct=0;state.giantStep=0;
  state.guideUntil=0;state.startedAnyStage=false;
  $('gestureGuide').hidden=true;
  startSoap(); // same player/profile, begin again at soap and then color choice
}
$('homeResetBtn').addEventListener('click',()=>{
  showBubbleTransition('처음으로 돌아가고 있어요...',resetToNavigationGuide);
});


/* Every button accepts both real mouse clicks and sensor-1 index dwell clicks. */

/* ---------- TWO MediaPipe Hand Landmarkers / one shared camera ----------
   A separate model is created for each sensor and frames are processed at separate
   cadences. The navigation model does dwell selection; the gameplay model
   independently detects pinch. Running navigation less often in active
   gameplay keeps frame rates higher. Uses the official Google Tasks Vision API.
*/
const MP_VERSION='0.10.32';
const MODEL_URL='https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
let fileset=null;
async function createModel(delegate,kind){
  visionLib ||= await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/+esm`);
  fileset ||= await visionLib.FilesetResolver.forVisionTasks(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`);
  const isNavigation=kind==='navigation';
  return visionLib.HandLandmarker.createFromOptions(fileset,{
    baseOptions:{modelAssetPath:MODEL_URL,delegate},runningMode:'VIDEO',numHands:1,
    minHandDetectionConfidence:isNavigation?.48:.5,
    minHandPresenceConfidence:isNavigation?.48:.5,
    minTrackingConfidence:isNavigation?.44:.52
  });
}
function ensureSensor(kind){
  const s=sensors[kind];
  if(!s.promise){
    s.promise=(async()=>{
      try{s.instance=await createModel('GPU',kind);s.delegate='GPU'}
      catch(error){console.warn(`${kind}: GPU 연결 실패, CPU 사용`,error);
        s.instance=await createModel('CPU',kind);s.delegate='CPU'}
      return s.instance;
    })();
    s.promise.catch(()=>{s.promise=null});
  }
  return s.promise;
}
async function loadModel(){
  // Separate instances are initialized serially, preventing GPU startup races.
  await ensureSensor('navigation');
  await ensureSensor('gameplay');
  return true;
}
async function rebuildOnCPU(kind){
  const s=sensors[kind];
  if(s.rebuilding||s.delegate==='CPU')return;
  s.rebuilding=true;
  try{const replacement=await createModel('CPU',kind);
    try{s.instance?.close()}catch{}
    s.instance=replacement;s.delegate='CPU';s.errors=0;
  }catch(error){console.error(`${kind} detector rebuild failed`,error)}
  finally{s.rebuilding=false}
}

// Camera permission always requires the physical initial click; then index-only UI navigation begins.
$('allowCamera').addEventListener('click',startCamera);
function goStory(){phase('story');only('storyScreen');refreshLayout()}
function renderNavGuide(){ // the guide matches the chosen way to play
  const m=state.mode==='mouse';
  $('navTitle').textContent=m?'마우스로 눌러요':'검지로 버튼을 골라요';
  $('navLine1').textContent=m?'버튼을 마우스로 눌러요.':'버튼 위에서 잠깐 기다려요.';
  $('navLine2').textContent=m?'비눗방울도 눌러서 터뜨려요.':'비눗방울은 엄지와 검지로 터뜨려요.';
  $('navLine3').hidden=m;
}
function goNavigationGuide(){
  renderNavGuide();phase('navigation');only('navigationScreen');refreshLayout();
}
$('navGuideContinue').addEventListener('click',goStory);
async function startCamera(){
  Sound.start(); // this click is a user gesture: the one AudioContext starts here
  Sound.startMusic(); // V19.7: background music, starts once and keeps going
  if(state.camera){goNavigationGuide();return}
  if(state.loadingCamera)return;
  state.loadingCamera=true;$('allowCamera').disabled=true;$('playMouse').disabled=true;
  $('allowCamera').textContent='카메라를 연결하고 있어요...';$('cameraWarning').hidden=true;$('playMouse').classList.remove('offer');
  let step='camera';
  const modelReady=loadModel();modelReady.catch(()=>{}); // the hand models load only in hand mode, while the camera starts
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('보안 연결(HTTPS 또는 localhost)에서 열어 주세요.');
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}}});
    video.srcObject=stream;await video.play();
    step='model';$('allowCamera').textContent='손 인식을 준비하고 있어요...';
    await modelReady;
    state.mode='hand';state.camera=true;video.classList.add('on');
    goNavigationGuide();
  }catch(error){
    console.error(error);
    $('cameraWarning').hidden=false;
    $('cameraWarning').textContent=step==='model'
      ?'손 인식을 불러오지 못했어요. 마우스로 놀 수 있어요.'
      :error?.name==='NotAllowedError'?'카메라가 꺼져 있어요. 마우스로 놀 수 있어요.'
      :'카메라를 쓸 수 없어요. 마우스로 놀 수 있어요.';
    $('playMouse').classList.add('offer'); // the mouse button is offered right here
    stream?.getTracks().forEach(track=>track.stop());stream=null;video.srcObject=null;
    refreshLayout();
  }finally{state.loadingCamera=false;$('allowCamera').disabled=false;$('playMouse').disabled=false;if(!state.camera)$('allowCamera').textContent='손으로 놀기'}
}
// V20: mouse mode = no camera request, no hand models, no hand markers. The choice stays until the page is reloaded.
function startMouseMode(){
  Sound.start();Sound.startMusic();
  if(state.loadingCamera)return;
  state.mode='mouse';state.camera=false;
  $('cameraWarning').hidden=true;
  goNavigationGuide();
}
$('playMouse').addEventListener('click',startMouseMode);
$('storyStart').addEventListener('click',()=>{phase('profile');only('profileScreen');refreshLayout()});
$('playerAge').addEventListener('input',e=>e.target.value=e.target.value.replace(/[^0-9]/g,'').slice(0,2));
$('profileForm').addEventListener('submit',e=>{
  e.preventDefault();const name=$('playerName').value.trim(),ageText=$('playerAge').value.trim(),age=Number(ageText);
  if(!name||!ageText){toast('먼저 이름과 나이를 입력해 주세요.');return}
  if(!Number.isInteger(age)||age<1||age>10){toast('나이는 1살부터 10살까지 입력해 주세요.');return}
  state.name=name;state.age=age;document.activeElement?.blur?.();
  phase('transition');$('memoryText').textContent=`${playerLabel()}의 어린 시절로 들어가고 있어요...`;
  only('memoryScreen');refreshLayout();delay(2600,startSoap);
});
function playerLabel(){return `${state.age}살 ${state.name}`}

/* ---------- SOAP ---------- */
function startSoap(){
  state.preGameNavigation=true;
  phase('soap');setPlayVisible(true);only('');hideHUD();
  $('soap').hidden=false;$('soap').classList.remove('vanish');$('soapMeter').hidden=true;
  state.soap={x:W*.45,y:H*.44,active:0};
  state.balls=[];state.particles=[];moveSoap(state.soap.x,state.soap.y);
  $('soapPercent').textContent='0%';$('soapFill').style.width='0%';
}
function moveSoap(x,y){
  state.soap.x=clamp(x,70,W-70);state.soap.y=clamp(y,115,H*.72);
  $('soap').style.left=state.soap.x+'px';$('soap').style.top=state.soap.y+'px';
}
function tinyFoam(x,y,n=3,pop=false){
  for(let i=0;i<n;i++){
    const t=random(.5,1.3),a=random(0,Math.PI*2),speed=pop?random(30,160):random(10,50);
    state.particles.push({kind:'foam',x:x+random(-16,16),y:y+(pop?0:random(20,40)),vx:Math.cos(a)*speed,vy:pop?Math.sin(a)*speed:random(-55,-10),r:(!pop&&state.phase==='soap')?random(4,14):random(2,7),life:t,maxLife:t,rot:0});
  }
}
function moveSoapWithHand(pt,dt){
  if(state.phase!=='soap')return;
  const last={...state.soap};
  const alpha=clamp(dt*15,.18,.55);
  const x=last.x+(pt.x-last.x)*alpha,y=last.y+(pt.y-last.y)*alpha;
  moveSoap(x,y);
  const moved=dist(last,state.soap);
  if(moved>2.7){
    if(Math.random()<dt*clamp(.9+moved/dt/360,.9,2.4))Sound.play('foamPop'); // now and then a tiny foam pop, only while the soap moves
    $('soapMeter').hidden=false;tinyFoam(x,y,4);state.soap.active=Math.min(3,state.soap.active+dt);
  }else state.soap.active=Math.max(0,state.soap.active-dt*.08);
  const percentage=clamp(state.soap.active/3*100,0,100);
  $('soapPercent').textContent=Math.round(percentage)+'%';$('soapFill').style.width=percentage+'%';
  if(state.soap.active>=3)finishSoap();
}
function finishSoap(){
  if(state.phase!=='soap')return;
  phase('soap-vanish');$('soapMeter').hidden=true;$('soap').classList.add('vanish');Sound.play('soapVanish');
  delay(950,()=>{$('soap').hidden=true;phase('color');only('colorScreen');drawPreview();refreshLayout()});
}

/* ---------- Bubble art ---------- */
const bubbleArt=new Image();bubbleArt.src='./assets/Bubble1.png';
const coloredImages=new Map();
function bubbleSprite(hex){
  const key=hex.toLowerCase();if(coloredImages.has(key))return coloredImages.get(key);
  const c=document.createElement('canvas');c.width=c.height=256;
  const g=c.getContext('2d',{willReadFrequently:true});
  if(bubbleArt.complete&&bubbleArt.naturalWidth){
    g.drawImage(bubbleArt,0,0,256,256);
    const image=g.getImageData(0,0,256,256),p=image.data;
    const rgb=[1,3,5].map((_,i)=>parseInt(hex.slice(1+i*2,3+i*2),16));
    for(let i=0;i<p.length;i+=4){
      if(p[i+3]===0)continue;
      const luminance=p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722;
      const pigment=clamp((252-luminance)/35,0,.88);
      for(let k=0;k<3;k++)p[i+k]=Math.round(p[i+k]*(1-pigment)+rgb[k]*pigment);
    }
    g.putImageData(image,0,0);
  }else{
    g.strokeStyle=hex;g.lineWidth=14;
    g.beginPath();g.arc(128,128,108,0,Math.PI*2);g.stroke();
    return c; // not cached: recolor the real artwork once it has loaded
  }
  coloredImages.set(key,c);return c;
}
bubbleArt.addEventListener('load',()=>{coloredImages.clear();drawPreview()});
const previewCtx=$('bubblePreviewCanvas').getContext('2d');
function drawPreview(){
  previewCtx.clearRect(0,0,320,320);
  const hide=state.randomColor&&state.phase==='color';
  $('bubblePreviewCanvas').hidden=hide;
  $('bubblePreviewFloat').hidden=hide;
  $('randomPreviewPlaceholder').hidden=!hide;
  if(!hide)previewCtx.drawImage(bubbleSprite(state.selectedColor),0,0,320,320);
}
function setColor(value){
  state.selectedColor=value;
  for(const chip of document.querySelectorAll('.color-chip[data-color]'))chip.classList.toggle('selected',chip.dataset.color.toLowerCase()===value.toLowerCase());
  drawPreview();
}
for(const chip of document.querySelectorAll('.color-chip[data-color]'))chip.addEventListener('click',()=>{
  state.randomColor=false;$('randomColorButton').classList.remove('selected');
  setColor(chip.dataset.color);$('customColorButton').classList.remove('selected');$('extraColors').hidden=true;
});
$('customColorButton').addEventListener('click',()=>{$('extraColors').hidden=!$('extraColors').hidden;refreshLayout()});
for(const chip of document.querySelectorAll('.extra-color'))chip.addEventListener('click',()=>{
  state.randomColor=false;$('randomColorButton').classList.remove('selected');
  setColor(chip.dataset.color);$('customColorButton').classList.add('selected');$('extraColors').hidden=true;
});
const RANDOM_PALETTE=[...colors,...Array.from(document.querySelectorAll('.extra-color'),el=>el.dataset.color)];
$('randomColorButton').addEventListener('click',()=>{
  // Deliberately do not draw or even choose the random color yet: reveal only after confirmation.
  state.randomColor=true;
  document.querySelectorAll('.color-chip[data-color]').forEach(chip=>chip.classList.remove('selected'));
  $('customColorButton').classList.remove('selected');$('randomColorButton').classList.add('selected');
  $('extraColors').hidden=true;
  drawPreview();
});
/* ---------- STORYBOOK STAGE CARD (V19.4): ~2 s picture-book page before each stage starts ---------- */
const STAGE_CARDS={
  my:['첫 번째 이야기','내 비눗방울'],
  reverse:['두 번째 이야기','반대로 놀이'],
  duck:['세 번째 이야기','고무 오리와 목욕'],
  giant:['네 번째 이야기','커다란 비눗방울'],
  mirror:['마지막 이야기','김 서린 거울']
};
function enterStage(kind,opts){
  const start={my:()=>startRound('my',opts),reverse:()=>startRound('reverse',opts),duck:startDuck,giant:startGiant,mirror:startMirror}[kind];
  const [top,title]=STAGE_CARDS[kind];
  setPlayVisible(false);state.paused=false;state.balls=[];state.particles=[];state.waterBubbles=[];
  state.cardKind=kind;phase('stagecard');only('stageCard');
  Sound.play('stageCard');lockInput(2500); // all inputs are locked; the stage timer starts only after the card
  $('stageCardTop').textContent=top;$('stageCardTitle').textContent=title;
  const layer=$('stageCard');layer.classList.remove('show');void layer.offsetWidth;layer.classList.add('show'); // soft fade in
  setTimeout(()=>layer.classList.remove('show'),1600);
  delay(2000,()=>{layer.classList.remove('show');start()});
}
let lastTickSecond=null;
function tickWatch(seconds){ // soft tick in the last 3 seconds of a stage
  const c=Math.ceil(seconds);
  if(c!==lastTickSecond){lastTickSecond=c;if(c>=1&&c<=3)Sound.play('tick')}
}
// V20: hand texts stay as they are; mouse mode gets its own short lines
const handOr=(handLines,mouseLines)=>state.mode==='mouse'?mouseLines:handLines;
function showStartPrompt(){
  showMessage('내 비눗방울 놀이',say([
    `이제 ${playerLabel()}의 비눗방울이에요.`,
    ...handOr(['엄지와 검지를 붙여 터뜨려요.','마우스로 눌러도 돼요.'],['마우스로 눌러 터뜨려요.'])
  ],[
    ...handOr(['엄지와 검지를 붙여 터뜨려요.','마우스로 눌러도 돼요.'],['마우스로 눌러 터뜨려요.'])
  ]),'놀이 시작하기',()=>enterStage('my'),'pinch');
}
$('chooseColor').addEventListener('click',()=>{
  if(state.randomColor){
    const choice=RANDOM_PALETTE[Math.floor(Math.random()*RANDOM_PALETTE.length)];
    state.selectedColor=choice;
    showMessage('랜덤 색깔이 나왔어요!',say([
      '내 비눗방울은 이 색깔이에요.',
      '한번 터뜨려 볼까요?'
    ],[
      '이 색깔이 내 비눗방울이에요.'
    ]),'확인하고 시작하기',showStartPrompt,'random-reveal');
  }else showStartPrompt();
});
drawPreview();

/* ---------- ROUNDS: unlimited scores until 20-second timeout. ---------- */
function chooseSpecialShape(){
  const n=Math.random();
  return n<.50?'star':n<.80?'heart':'bunny'; // star 50%, heart 30%, bunny 20%
}
function spawnBubble(){
  if(state.balls.length>=95)return;
  const my=state.phase==='my',roll=Math.random(),L=currentLevel(),ratios=L.reverseRatios;
  const kind=my?(roll<.80?'target':'other')
    :(roll<ratios.special?'special':roll<ratios.special+ratios.forbidden?'forbidden':'other');
  let color=state.selectedColor;
  if(kind==='special')color='#a6d7ed';
  if(kind==='other'){
    const others=colors.filter(c=>c.toLowerCase()!==state.selectedColor.toLowerCase());
    color=others[Math.floor(Math.random()*others.length)];
  }
  const shape=kind==='special'?chooseSpecialShape():null;
  const sizeMultiplier=kind==='special'?random(1.10,1.23):1;
  const r=random(36,58)*sizeMultiplier*L.bubbleSize,x=random(r+7,Math.max(r+8,W-r-8));
  const baseSpeed=random(82,128)*(.71+state.speed/95);
  // Stage 2 remains at 0.75x stage 1 (the previously approved slowed reverse stage).
  const speed=baseSpeed*(my?1:.75)*L.fallSpeed;
  state.balls.push({x,baseX:x,y:-r-random(0,90),r,age:0,seed:random(0,7),speed,kind,color,shape,settled:false});
}
function beginGestureGuide(){
  const guide=$('gestureGuide'),m=state.mode==='mouse';
  $('guideTitle').textContent=m?'마우스로 터뜨려요!':'엄지와 검지로 터뜨려요!';
  $('guideWay').textContent=m?'비눗방울을 눌러 주세요!':'엄지와 검지를 붙여 주세요!';
  $('guideFooter').textContent=m?'비눗방울 위를 마우스로 누르면 터져요.':'비눗방울 위에서 엄지와 검지를 붙이면 터져요.';
  $('guideMouse').hidden=m;
  state.guideUntil=3500; // ONLY the 3.5s on-screen explanation; gameplay timer waits.
  guide.hidden=false;
  $('guideProgress').style.width='0%';
  lockInput(3800);
}
function finishGestureGuide(){
  // V11 bug: guideUntil became <=0 just before this function was called, so the
  // previous `if(!state.guideUntil)return` prevented the overlay from closing.
  // Hidden state is the source of truth; always dismiss even when remaining == 0.
  if($('gestureGuide').hidden)return;
  state.guideUntil=0;
  $('gestureGuide').hidden=true;
  $('guideProgress').style.width='100%';
  state.spawnTime=.12;
  lockInput(350); // no stale tutorial pinch can trigger a pop
}
function startRound(mode,{tutorial=true}={}){
  if(mode==='my'){state.preGameNavigation=false;state.startedAnyStage=true;}
  setPlayVisible(true);phase(mode);state.score=0;state.correct=0;state.remaining=20;state.balls=[];state.particles=[];
  state.spawnTime=.1;state.lastPop=0;state.hoverBall=null;state.guideUntil=0;
  $('gestureGuide').hidden=true;
  for(let j=0;j<7;j++){
    spawnBubble();const b=state.balls[state.balls.length-1];
    if(b){b.y=random(-b.r,H*.39);b.age=random(0,3)}
  }
  $('activeControls').hidden=false;$('runHistory').hidden=false;showRecords();state.paused=false;syncPlayControls();$('gameHint').hidden=false;only('');
  setHint(mode==='my'
    ?(state.mode==='mouse'?'비눗방울을 마우스로 눌러 터뜨려요!':'엄지와 검지를 붙여 비눗방울을 터뜨려요!')
    :'특별한 모양 +10점 · 내 색 -10점 · 다른 색 0점',state.mode==='mouse'?'':'마우스로 눌러도 돼요');
  stageHUD(mode==='my'?'내 비눗방울':'반대로 놀이');
  if(mode==='my'&&tutorial)beginGestureGuide();
}
function bubbleSupport(b){
  let limit=H-b.r-3;
  for(const other of state.balls){
    if(other===b||!other.settled)continue;
    const dx=b.x-other.x,rad=b.r+other.r-1;
    if(Math.abs(dx)>=rad)continue;
    const boundary=other.y-Math.sqrt(Math.max(0,rad*rad-dx*dx));
    if(b.y<=other.y&&boundary<limit)limit=boundary;
  }
  return limit;
}
function updateBubbles(dt){
  for(const b of state.balls){
    if(b.settled)continue;
    b.age+=dt;
    if(state.phase==='my')b.x=clamp(b.baseX+Math.sin(b.age*1.18+b.seed)*12,b.r,W-b.r);
    else b.x=clamp(b.baseX+Math.sin(b.age*1.4+b.seed)*20,b.r,W-b.r);
    const next=b.y+b.speed*dt;
    if(state.phase==='my'){
      const floor=bubbleSupport(b);
      if(next>=floor){b.y=floor;b.settled=true;}
      else b.y=next;
    }else{b.y=next;}
  }
  if(state.phase==='reverse')state.balls=state.balls.filter(b=>b.y<H+b.r+10);
}
function tinyExplosion(x,y,n=23){tinyFoam(x,y,n,true)}
function bubbleShower(x,y,n=24,fullScreen=false){
  for(let i=0;i<n;i++){
    const a=random(0,Math.PI*2),speed=fullScreen?random(115,660):random(65,230);
    const life=fullScreen?random(2.7,5.5):random(.65,1.7);
    const sx=fullScreen&&i%4===0?random(0,W):x;
    const sy=fullScreen&&i%4===0?random(0,H):y;
    state.particles.push({kind:'foam',x:sx,y:sy,
      vx:Math.cos(a)*speed,vy:Math.sin(a)*speed-(fullScreen?random(60,180):35),
      r:fullScreen?random(4,19):random(3,11),life,maxLife:life,rot:0});
  }
}
// Only the midpoint of the thumb and index fingertip can pop a bubble.
function bubbleUnderHand(){
  const h=state.hand;
  if(!h.visible||!h.pinchPoint)return null;
  return bubbleNear(h.pinchPoint);
}
// The same hit rule for a pinch point and for a mouse click.
function bubbleNear(at){
  let nearest=null,best=Infinity;
  const reachScale=currentLevel().pinchReach;
  for(const bubble of state.balls){
    const d=dist(at,bubble);
    const reach=(bubble.r*1.15+10+state.sensitivity*.10)*reachScale;
    if(d<reach&&d<best){nearest=bubble;best=d}
  }
  return nearest;
}
function popBall(b,now){
  if(!['my','reverse'].includes(state.phase)||now-state.lastPop<75)return false;
  const i=state.balls.indexOf(b);if(i<0)return false;
  state.balls.splice(i,1);state.lastPop=now;state.hoverBall=null;
  let points=0;
  if(state.phase==='my'){
    if(b.kind==='target'){state.correct++;points=state.correct<=6?5:10}else points=-5;
  }else if(b.kind==='special')points=10;
  else if(b.kind==='forbidden')points=-10;
  state.score=Math.max(0,state.score+points);$('scoreValue').textContent=String(state.score);
  tinyExplosion(b.x,b.y,23);Sound.play(points<0?'popBad':b.kind==='special'?'popSpecial':'pop');
  if(points>0)toast(`+${points}점!`);else if(points<0)toast(`${points}점`);
  else toast('특별한 모양의 비눗방울을 찾아 주세요.');
  return true;
}
function endRound(mode){
  if(state.phase!==mode)return;
  state.scores[mode]=state.score;state.total=sumTotal();
  phase('between');state.balls=[];hideHUD();Sound.play('stageEnd');
  if(mode==='my')showMessage('이제 모든 게 반대예요',say([
    '내 색깔은 터뜨리면 안 돼요.'
  ],[
    '내 색깔은 안 터뜨려요.'
  ]),'다음 단계',()=>enterStage('reverse'),null,stage2Legend);
  else showDuckIntro();
}
function sumTotal(){return state.scores.my+state.scores.reverse+state.scores.duck}
// Small picture legend for Stage 2: special shape +10, my colour -10, another colour 0.
function stage2Legend(){
  const box=document.createElement('div');box.className='bubble-legend';
  const other=colors.find(c=>c.toLowerCase()!==state.selectedColor.toLowerCase())||colors[1];
  for(const [kind,label] of [['special','+10'],['own','-10'],['other','0']]){
    const item=document.createElement('div');item.className='legend-item';
    const cv=document.createElement('canvas');cv.width=cv.height=84;cv.setAttribute('aria-hidden','true');
    const g=cv.getContext('2d');
    if(kind==='special')drawSpecialBubble({x:42,y:42,r:30,shape:'star'},g);
    else drawBubble({x:42,y:42,r:33,color:kind==='own'?state.selectedColor:other,kind:'target'},g);
    const text=document.createElement('b');text.textContent=label;
    item.append(cv,text);box.append(item);
  }
  return box;
}
function showDuckIntro(){
  showMessage('고무 오리가 놀러 왔어요',say([
    ...handOr(['손바닥을 움직이면 오리가 따라와요.'],['마우스를 움직이면 오리가 따라와요.']),
    '비눗방울에 닿으면 5점이에요.',
    ...handOr(['마우스를 움직여도 돼요.'],[])
  ],[
    ...handOr(['오리가 손바닥을 따라와요.','마우스를 움직여도 돼요.'],['오리가 마우스를 따라와요.'])
  ]),'오리 만나기',()=>enterStage('duck'),'duck');
}
function showGiantIntro(){
  showMessage('마지막 단계로 가 볼까요?',say([
    ...handOr(['엄지와 검지를 붙였다 벌려요.'],['마우스를 눌렀다 떼요.']),
    '다섯 번 키우면 펑 터져요.',
    ...handOr(['마우스는 눌렀다 떼요.'],[])
  ],[
    ...handOr(['붙였다가 쫙 벌려 봐요.','마우스는 눌렀다 떼요.'],['눌렀다가 떼 봐요.'])
  ]),'큰 비눗방울 만나기',()=>enterStage('giant'),'spread');
}

/* ---------- RUBBER DUCK: palm-follow stage, small bubbles drift on the water ---------- */
const duckArt=new Image();let duckArtReady=false;
// Drop an image at assets/duck.png and it replaces the crayon-drawn duck automatically.
duckArt.addEventListener('load',()=>{duckArtReady=duckArt.naturalWidth>0});
// (V20.1: not loaded while the file does not exist, so the console stays free of 404 errors. Uncomment when assets/duck.png is added.)
// duckArt.src='./assets/duck.png';
function waterBand(){return{top:H*.78,bottom:H*.92}}
function duckSize(){return clamp(Math.min(W,H)*.07,32,64)}
// A water bubble: appears at a free spot on the water band, rises in, bobs in place, pops away on its own.
function lookWaterBubble(b){
  const L=currentLevel(),D=DUCK_STAGE;
  const fadeIn=clamp(b.age/D.fadeIn,0,1),e=fadeIn*fadeIn*(3-2*fadeIn);
  const out=clamp((b.life-b.age)/D.fadeOut,0,1);
  b.scale=e*(1+.15*(1-out));              // grows a little as it pops away
  b.alpha=e*out;
  b.x=b.baseX+Math.sin(b.age*.7+b.seed)*D.driftX*L.duckDrift;
  b.y=b.baseY+Math.sin(b.age*1.3+b.seed)*D.bobY*(.6+.4*L.duckDrift)+(1-e)*b.r*.7;
}
function spawnWaterBubble(){
  if(state.waterBubbles.length>=DUCK_STAGE.maxBubbles)return false;
  const L=currentLevel(),band=waterBand(),S=duckSize(),duck=state.duck;
  for(let tries=0;tries<14;tries++){
    const r=random(DUCK_STAGE.radiusMin,DUCK_STAGE.radiusMax)*L.duckBubbleSize;
    const at={x:random(r+14,W-r-14),y:random(band.top,band.bottom)};
    if(dist(at,duck)<S*1.2+r*.6)continue; // never on top of the duck
    if(state.waterBubbles.some(o=>dist(at,{x:o.baseX,y:o.baseY})<(r+o.r)*.85))continue; // not too close to each other
    const b={baseX:at.x,baseY:at.y,x:at.x,y:at.y,r,age:0,seed:random(0,7),
      life:random(DUCK_STAGE.lifeMin,DUCK_STAGE.lifeMax)*L.duckLife,
      color:colors[Math.floor(Math.random()*colors.length)],kind:'target'};
    lookWaterBubble(b);state.waterBubbles.push(b);return b;
  }
  return false;
}
function startDuck(){
  state.startedAnyStage=true;
  setPlayVisible(true);phase('duck');state.score=0;state.remaining=DUCK_STAGE.seconds;
  state.balls=[];state.particles=[];state.waterBubbles=[];state.waterSpawn=.4;
  state.guideUntil=0;$('gestureGuide').hidden=true;
  const band=waterBand();
  state.duck={x:W*.5,y:(band.top+band.bottom)/2,face:1,bob:0};
  for(let i=0;i<DUCK_STAGE.startBubbles;i++){
    const b=spawnWaterBubble();if(b){b.age=random(0,b.life*.55);lookWaterBubble(b)} // start already mixed in age
  }
  $('activeControls').hidden=false;$('runHistory').hidden=false;showRecords();state.paused=false;syncPlayControls();
  $('gameHint').hidden=false;only('');
  setHint(state.mode==='mouse'?say('마우스를 움직여 오리와 함께 비눗방울을 모아요.','마우스로 오리를 움직여요.'):say('손바닥을 움직여 오리와 함께 비눗방울을 모아요.','손바닥으로 오리를 움직여요.'),state.mode==='mouse'?'':'마우스를 움직여도 돼요');
  stageHUD('고무 오리');
}
function updateDuck(dt,guideDt){
  const h=state.hand,d=state.duck,band=waterBand(),S=duckSize();
  state.remaining=Math.max(0,state.remaining-guideDt);$('timeValue').textContent=String(Math.ceil(state.remaining));tickWatch(state.remaining);
  // The duck follows the smoothed center of the palm (same easing as the soap).
  const useMouse=mouseLeads();
  if(useMouse||h.visible){
    const target=useMouse?{x:mouse.x,y:clamp(mouse.y,band.top,band.bottom)}:{x:h.x,y:band.top+clamp(h.y/H,0,1)*(band.bottom-band.top)};
    const alpha=clamp(dt*15,.18,.55);
    const nx=d.x+(target.x-d.x)*alpha,ny=d.y+(target.y-d.y)*alpha;
    if(Math.abs(nx-d.x)>.6)d.face=nx>d.x?1:-1;
    const before={x:d.x,y:d.y};
    d.x=clamp(nx,S,W-S);d.y=clamp(ny,band.top,band.bottom);
    const speed=dist(before,d)/Math.max(dt,.001);
    if(speed>25)Sound.loop('duckPaddle',clamp(speed/320,0,1)); // soft paddling only while the duck moves
  }
  state.squeakIn=(state.squeakIn??random(5,10))-guideDt;
  if(state.squeakIn<=0){Sound.play('duckSqueak');state.squeakIn=random(8,15)}
  d.bob+=dt;
  state.waterSpawn-=dt;
  if(state.waterSpawn<=0){spawnWaterBubble();state.waterSpawn=DUCK_STAGE.spawnEvery+random(-.05,.15)}
  for(let i=state.waterBubbles.length-1;i>=0;i--){
    const b=state.waterBubbles[i];
    b.age+=dt;
    if(b.age>=b.life){tinyFoam(b.x,b.y,5,true);Sound.play('duckFade');state.waterBubbles.splice(i,1);continue} // popped away by itself
    lookWaterBubble(b);
    if(b.scale>.55&&dist({x:d.x,y:d.y-S*.2},b)<S*.9+b.r*b.scale*.8){
      state.waterBubbles.splice(i,1);
      state.score+=DUCK_STAGE.points;$('scoreValue').textContent=String(state.score);
      tinyExplosion(b.x,b.y,11);Sound.play('duckCollect');
    }
  }
  if(state.remaining<=0)endDuck();
}
function endDuck(){
  if(state.phase!=='duck')return;
  state.scores.duck=state.score;state.total=sumTotal();
  phase('between');state.waterBubbles=[];hideHUD();Sound.play('stageEnd');
  showGiantIntro();
}

/* Hand-drawn look: slightly wobbly closed shapes, flat fills, a faint second pencil pass. */
function blobPath(g,cx,cy,rx,ry,seed,wob=.05,n=20){
  const pts=[];
  for(let i=0;i<n;i++){
    const a=i/n*Math.PI*2,k=1+wob*(Math.sin(a*3+seed)*.65+Math.sin(a*5+seed*1.7)*.35);
    pts.push({x:cx+Math.cos(a)*rx*k,y:cy+Math.sin(a)*ry*k});
  }
  const mid=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2});
  const s=mid(pts[n-1],pts[0]);g.beginPath();g.moveTo(s.x,s.y);
  for(let i=0;i<n;i++){const q=mid(pts[i],pts[(i+1)%n]);g.quadraticCurveTo(pts[i].x,pts[i].y,q.x,q.y)}
  g.closePath();
}
function pencilBlob(g,cx,cy,rx,ry,seed,fill,lw=2.6){
  blobPath(g,cx,cy,rx,ry,seed);g.fillStyle=fill;g.fill();
  g.strokeStyle='#2b2828';g.lineWidth=lw;g.lineJoin='round';g.stroke();
  blobPath(g,cx+.9,cy-.7,rx*1.01,ry*.99,seed+2.3,.07);
  g.globalAlpha=.4;g.lineWidth=lw*.5;g.stroke();g.globalAlpha=1;
}
function pencilLine(g,x1,y1,x2,y2,bend,color,lw){
  g.strokeStyle=color;g.lineWidth=lw;g.lineCap='round';
  g.beginPath();g.moveTo(x1,y1);g.quadraticCurveTo((x1+x2)/2,(y1+y2)/2+bend,x2,y2);g.stroke();
}
// S = half width of the duck body in pixels. If assets/duck.png exists it is used instead.
function drawDuck(g,x,y,S,face,bob){
  const sway=Math.sin(bob*2.2);
  g.save();g.translate(x,y);
  // two pencil ripples on the water (not flipped)
  pencilLine(g,-S*1.05,S*.62,-S*.2,S*.7,3,'#6fa6cc',2);
  pencilLine(g,S*.1,S*.72,S*1.0,S*.6,-3,'#6fa6cc',2);
  g.translate(0,sway*S*.04);g.rotate(sway*.04);
  if(duckArtReady){
    const w=S*2.6,h=w*duckArt.naturalHeight/duckArt.naturalWidth;
    g.scale(face,1);g.drawImage(duckArt,-w/2,-h*.62,w,h);
  }else{
    g.scale(face,1);
    pencilBlob(g,-S*.98,-S*.18,S*.3,S*.2,1.1,'#f6d870',2.2);       // tail
    pencilBlob(g,0,0,S,S*.68,.4,'#f8dc7a');                          // body
    pencilBlob(g,-S*.12,S*.05,S*.46,S*.28,2.2,'#f1cd5e',2);          // wing
    pencilBlob(g,S*.62,-S*.74,S*.5,S*.47,3.1,'#f8dc7a');             // head
    pencilBlob(g,S*1.06,-S*.64,S*.33,S*.15,4.2,'#f2a35c',2.2);       // beak
    blobPath(g,S*.7,-S*.56,S*.1,S*.07,5,.05,10);g.fillStyle='#f6b9a6';g.fill(); // cheek
    blobPath(g,S*.75,-S*.86,S*.065,S*.075,6,.08,10);g.fillStyle='#2b2828';g.fill(); // eye
  }
  g.restore();
}

/* ---------- GIANT: five thumb-index pinch → finger spread cycles ---------- */
function giantRadius(){return Math.min(W,H)*(.082+state.giantStep*.074)}
function giantHint(){
  if(state.mode==='mouse'){
    setHint(state.giantArmed?`좋아요! 이제 마우스 버튼을 떼 주세요! (${state.giantStep} / 5)`:`마우스 버튼을 눌렀다 떼 주세요! (${state.giantStep} / 5)`);
    return;
  }
  setHint(state.giantArmed
    ?`좋아요! 이제 손가락을 쫙 벌려 주세요! (${state.giantStep} / 5)`
    :`엄지와 검지를 붙였다가 쫙 벌려 주세요! (${state.giantStep} / 5)`,
    state.giantArmed&&state.giantArmedBy==='mouse'?'이제 마우스 버튼을 떼요':'마우스는 눌렀다 떼요');
}
function startGiant(){setPlayVisible(true);phase('giant');only('');state.balls=[];state.particles=[];state.giantStep=0;state.giantArmed=false;state.giantLast=0;state.giantTime=30;
  $('activeControls').hidden=false;$('runHistory').hidden=false;showRecords();state.paused=false;syncPlayControls();$('scoreHud').hidden=true;$('timerHud').hidden=false;$('timeValue').textContent='30';
  $('gameHint').hidden=false;giantHint();
}
function growGiant(now){
  if(state.phase!=='giant'||now-state.giantLast<300)return;
  state.giantLast=now;state.giantStep++;Sound.play('giantGrow',{step:state.giantStep});Sound.play('splash',{n:4,spread:.2});
  bubbleShower(W*.5,H*.43,Math.round(16+state.giantStep*5));
  giantHint();
  if(state.giantStep>=5)burstGiant();
}
function burstGiant(){
  phase('burst');state.giantArmed=false;$('activeControls').hidden=true;$('gameHint').hidden=true;$('timerHud').hidden=true;
  bubbleShower(W*.5,H*.43,380,true); // ONLY bubbles, fill the entire screen
  Sound.play('giantBurst');
  saveRecord();
  delay(1700,showMirrorIntro);
}

/* ---------- STEAMY MIRROR: pinch-and-move wipes the fog away ---------- */
const mirrorGlass=$('mirrorGlass'),mirrorSteam=$('mirrorSteam');
let mirrorLast=null;
const mirrorScale=()=>mirrorSteam.width/640; // paint sizes below were designed on a 640x480 mirror
function paintMirrorGlass(){
  const g=mirrorGlass.getContext('2d'),w=mirrorGlass.width,h=mirrorGlass.height,k=w/640;
  g.fillStyle='#c9e4ee';g.fillRect(0,0,w,h);
  // a few pale pencil glints, like a drawn mirror
  g.lineCap='round';g.strokeStyle='#eef7fa';
  for(const [x,y,len,lw] of [[90,110,120,16],[135,80,90,9],[470,360,100,12]]){
    g.lineWidth=lw*k;g.beginPath();g.moveTo(x*k,(y+len*.4)*k);g.lineTo((x+len*.6)*k,(y-len*.2)*k);g.stroke();
  }
}
const mirrorSteamBase=document.createElement('canvas');
mirrorSteamBase.width=mirrorSteam.width;mirrorSteamBase.height=mirrorSteam.height;
let mirrorStrokes=[],mirrorStroke=null,mirrorEdges=0,mirrorMouseEdges=0; // each stroke = list of drawn segments (kept for undo)
function paintSteam(){
  const g=mirrorSteam.getContext('2d'),w=mirrorSteam.width,h=mirrorSteam.height,k=w/640;
  g.globalCompositeOperation='source-over';g.clearRect(0,0,w,h);
  g.fillStyle='#e4e8ea';g.fillRect(0,0,w,h);
  g.lineCap='round';
  // soft crayon texture: short pale and grey strokes, flat colours, low opacity
  for(let i=0;i<Math.round(260*k*k);i++){
    const x=random(0,w),y=random(0,h),a=random(-1.1,-.2),len=random(10,42)*k;
    g.globalAlpha=random(.25,.5);g.strokeStyle=Math.random()<.5?'#f3f5f6':'#d3d9dc';g.lineWidth=random(3,8)*k;
    g.beginPath();g.moveTo(x,y);g.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len);g.stroke();
  }
  // tiny water drops
  g.strokeStyle='#f6f8f9';
  for(let i=0;i<Math.round(46*k*k);i++){
    g.globalAlpha=.6;g.lineWidth=2*k;g.beginPath();g.arc(random(8,w-8),random(8,h-8),random(2,5)*k,0,Math.PI*2);g.stroke();
  }
  g.globalAlpha=1;
  // keep a copy of the fresh steam so "다 지우기" and "되돌리기" can bring it back
  const b=mirrorSteamBase.getContext('2d');b.clearRect(0,0,w,h);b.drawImage(mirrorSteam,0,0);
  mirrorStrokes=[];mirrorStroke=null;mirrorLast=null;updateMirrorButtons();
}
function drawMirrorSeg(g,s){
  g.save();g.globalCompositeOperation='destination-out';g.lineCap='round';g.lineJoin='round';
  g.lineWidth=s.w;g.beginPath();g.moveTo(s.x1,s.y1);g.lineTo(s.x2,s.y2);g.stroke();g.restore();
}
function redrawMirror(){
  const g=mirrorSteam.getContext('2d');
  g.globalCompositeOperation='source-over';g.clearRect(0,0,mirrorSteam.width,mirrorSteam.height);
  g.drawImage(mirrorSteamBase,0,0);
  for(const stroke of mirrorStrokes)for(const seg of stroke)drawMirrorSeg(g,seg);
}
function updateMirrorButtons(){
  $('mirrorUndo').disabled=!mirrorStrokes.length;
  $('mirrorClear').disabled=!mirrorStrokes.length;
}
function mirrorPenUp(){mirrorLast=null;mirrorStroke=null}
function undoMirror(){
  if(state.phase!=='mirror'||!mirrorStrokes.length)return;
  mirrorStrokes.pop();mirrorPenUp();redrawMirror();updateMirrorButtons();
}
function clearMirror(){
  if(state.phase!=='mirror'||!mirrorStrokes.length)return;
  mirrorStrokes=[];mirrorPenUp();redrawMirror();updateMirrorButtons();
}
$('mirrorUndo').addEventListener('click',undoMirror);
$('mirrorClear').addEventListener('click',clearMirror);
function wipeMirror(p){
  const rect=mirrorSteam.getBoundingClientRect();
  if(!rect.width){mirrorPenUp();return}
  // screen position -> canvas position, so it stays correct at any mirror size
  const x=(p.x-rect.left)/rect.width*mirrorSteam.width,y=(p.y-rect.top)/rect.height*mirrorSteam.height;
  if(x<0||y<0||x>mirrorSteam.width||y>mirrorSteam.height){mirrorPenUp();return}
  const k=mirrorScale();
  // tracking glitch: a huge jump in one frame is not drawn; a new stroke can start from the new spot
  if(mirrorLast&&dist(mirrorLast,{x,y})>mirrorSteam.width*MIRROR_JUMP_FRACTION){mirrorStroke=null;mirrorLast={x,y};return}
  if(!mirrorStroke){mirrorStroke=[];mirrorStrokes.push(mirrorStroke);updateMirrorButtons()}
  const from=mirrorLast||{x,y};
  const seg={x1:from.x,y1:from.y,x2:x+random(-.8,.8)*k,y2:y+random(-.8,.8)*k,w:(18+Math.sin(x*.03+y*.02)*2.4)*k};
  mirrorStroke.push(seg);drawMirrorSeg(mirrorSteam.getContext('2d'),seg);
  mirrorLast={x,y};
}
function mirrorSnapshot(){
  // the saved picture is kept small (640x480) for the result card
  const out=document.createElement('canvas');out.width=640;out.height=480;
  const g=out.getContext('2d');g.drawImage(mirrorGlass,0,0,640,480);g.drawImage(mirrorSteam,0,0,640,480);
  return out.toDataURL('image/png');
}

/* Crayon frame (mirror + result picture). Drawn once, with random wobble, like a child's wax crayon:
   a paper ring, thick uneven strokes in the four palette colours that change crayon along the way,
   white streaks and paper-coloured specks for the waxy grain, a thin pencil edge and a few tiny bubbles. */
const FRAME_W=1400,FRAME_H=1080,FRAME_BAND=60;
const CRAYON_COLORS=['#79c3e3','#f49aaa','#d0b1ed','#a5d99c'];
function frameOutline(inset,r,step=7){
  const x=inset,y=inset,w=FRAME_W-2*inset,h=FRAME_H-2*inset,pts=[];
  const line=(x1,y1,x2,y2)=>{const n=Math.max(1,Math.round(Math.hypot(x2-x1,y2-y1)/step));for(let i=0;i<n;i++)pts.push({x:x1+(x2-x1)*i/n,y:y1+(y2-y1)*i/n})};
  const arc=(cx,cy,a0,a1)=>{const n=Math.max(4,Math.round(r*Math.abs(a1-a0)/step));for(let i=0;i<n;i++){const a=a0+(a1-a0)*i/n;pts.push({x:cx+Math.cos(a)*r,y:cy+Math.sin(a)*r})}};
  line(x+r,y,x+w-r,y);arc(x+w-r,y+r,-Math.PI/2,0);
  line(x+w,y+r,x+w,y+h-r);arc(x+w-r,y+h-r,0,Math.PI/2);
  line(x+w-r,y+h,x+r,y+h);arc(x+r,y+h-r,Math.PI/2,Math.PI);
  line(x,y+h-r,x,y+r);arc(x+r,y+r,Math.PI,Math.PI*1.5);
  return pts;
}
function outlineNormals(pts){
  const n=pts.length;
  return pts.map((_,i)=>{const a=pts[(i+n-1)%n],b=pts[(i+1)%n],tx=b.x-a.x,ty=b.y-a.y,l=Math.hypot(tx,ty)||1;return{x:ty/l,y:-tx/l}});
}
function wobbleOutline(pts,amp,seed){
  const nr=outlineNormals(pts);
  return pts.map((p,i)=>{const o=amp*(Math.sin(i*.09+seed)*.6+Math.sin(i*.23+seed*2.3)*.4);return{x:p.x+nr[i].x*o,y:p.y+nr[i].y*o}});
}
function tracePoly(g,pts){g.moveTo(pts[0].x,pts[0].y);for(let i=1;i<pts.length;i++)g.lineTo(pts[i].x,pts[i].y);g.closePath()}
function buildCrayonFrame(){
  const c=document.createElement('canvas');c.width=FRAME_W;c.height=FRAME_H;
  const g=c.getContext('2d'),paper='#f6faff';
  g.lineCap='round';g.lineJoin='round';
  // 1) paper ring with a rounded hole for the glass
  const outer=wobbleOutline(frameOutline(10,96),4,1.3),hole=wobbleOutline(frameOutline(FRAME_BAND,38),3,4.1);
  g.beginPath();tracePoly(g,outer);tracePoly(g,hole);g.fillStyle=paper;g.fill('evenodd');
  // 2) thick crayon band along the middle of the ring, changing colour every stretch
  const mid=wobbleOutline(frameOutline(35,68),5,2.2),nr=outlineNormals(mid),n=mid.length,chunks=8;
  for(let k=0;k<chunks;k++){
    const a=Math.floor(n*k/chunks)-7,b=Math.floor(n*(k+1)/chunks)+7;
    for(let pass=0;pass<6;pass++){
      g.strokeStyle=CRAYON_COLORS[k%4];g.globalAlpha=.5+.1*(pass%3);g.lineWidth=random(30,44);
      g.beginPath();
      for(let i=a;i<=b;i++){
        const p=mid[((i%n)+n)%n],jx=Math.sin(i*.31+pass*1.7+k)*5,jy=Math.cos(i*.27+pass*2.1+k)*5;
        i===a?g.moveTo(p.x+jx,p.y+jy):g.lineTo(p.x+jx,p.y+jy);
      }
      g.stroke();
    }
  }
  // 3) waxy streaks that follow the stroke direction
  for(let s=0;s<90;s++){
    const start=Math.floor(random(0,n)),len=Math.floor(random(25,90)),off=random(-19,19);
    g.strokeStyle=s%3?'#ffffff':'#7a8fa0';g.globalAlpha=s%3?random(.25,.45):random(.08,.16);g.lineWidth=random(1.5,3.5);
    g.beginPath();
    for(let i=0;i<len;i++){const j=(start+i)%n,p=mid[j];i?g.lineTo(p.x+nr[j].x*off,p.y+nr[j].y*off):g.moveTo(p.x+nr[j].x*off,p.y+nr[j].y*off)}
    g.stroke();
  }
  // 4) grain: tiny paper-coloured gaps and a few dark flecks
  for(let s=0;s<3400;s++){
    const j=Math.floor(random(0,n)),off=random(-26,26),p=mid[j];
    g.globalAlpha=s%9?random(.35,.8):.16;g.fillStyle=s%9?paper:'#5a7a8a';
    g.beginPath();g.arc(p.x+nr[j].x*off+random(-3,3),p.y+nr[j].y*off+random(-3,3),random(.6,2.1),0,Math.PI*2);g.fill();
  }
  // 5) thin pencil edges, like the paper boxes (each drawn twice, slightly apart)
  g.strokeStyle='#2b2828';
  for(const [poly,w] of [[outer,3.6],[hole,4]]){
    g.globalAlpha=.8;g.lineWidth=w;g.beginPath();tracePoly(g,poly);g.stroke();
  }
  g.globalAlpha=.32;g.lineWidth=2;
  g.beginPath();tracePoly(g,wobbleOutline(frameOutline(11,96),5,6.2));g.stroke();
  g.beginPath();tracePoly(g,wobbleOutline(frameOutline(FRAME_BAND+1,38),4,7.7));g.stroke();
  // 6) a few tiny crayon bubbles sitting on the frame
  for(const [at,off,r] of [[.05,0,14],[.075,30,8],[.29,-6,16],[.47,22,10],[.64,0,13],[.79,-12,9],[.93,14,15]]){
    const j=Math.floor(n*at),p=mid[j],x=p.x+nr[j].x*off,y=p.y+nr[j].y*off;
    blobPath(g,x,y,r,r,at*40,.08,14);
    g.globalAlpha=.6;g.fillStyle='#fffdf8';g.fill();
    g.globalAlpha=.95;g.strokeStyle='#fffdf8';g.lineWidth=4.5;g.stroke();
    g.globalAlpha=.55;g.strokeStyle='#2b2828';g.lineWidth=1.6;g.stroke();
    g.globalAlpha=.9;g.strokeStyle='#fffdf8';g.lineWidth=3;g.beginPath();g.arc(x-r*.1,y-r*.1,r*.55,3.5,4.7);g.stroke();
  }
  g.globalAlpha=1;
  return c;
}
const crayonFrame=buildCrayonFrame();
$('mirrorFrameArt').getContext('2d').drawImage(crayonFrame,0,0);
$('resultMirrorFrame').getContext('2d').drawImage(crayonFrame,0,0,$('resultMirrorFrame').width,$('resultMirrorFrame').height);

function clearMirrorPicture(){
  state.mirrorPicture=null;mirrorLast=null;mirrorStroke=null;
  $('resultMirrorFigure').hidden=true;$('resultMirrorImg').removeAttribute('src');
}
function showMirrorIntro(){
  showMessage('목욕이 끝났어요',say([
    '거울에 김이 서렸어요.',
    '그림을 그려 볼까요?',
    '마우스는 누른 채 그려요.'
  ],[
    '그림을 그려 볼까요?',
    '마우스는 누른 채 그려요.'
  ]),'거울 보러 가기',()=>enterStage('mirror'),'draw');
}
function startMirror(){
  setPlayVisible(true);hideHUD();phase('mirror');
  state.balls=[];state.particles=[];state.paused=false;
  state.mirrorTime=MIRROR_SECONDS;mirrorLast=null;paintSteam();
  only('mirrorScreen');
  // timer and note live next to the mirror (inside mirrorScreen), never on top of it
  $('mirrorTimeValue').textContent=String(MIRROR_SECONDS);
  $('mirrorNote').textContent=state.mode==='mouse'?say('마우스를 누른 채 움직이면 그림이 그려져요.','마우스를 누르고 움직여요.'):say('엄지와 검지를 붙인 채로 움직이면 그림이 그려져요.','손가락을 붙이고 움직여요.')+'\n마우스는 누른 채 그려요.';
}
function finishMirror(){
  if(state.phase!=='mirror')return;
  state.mirrorPicture=mirrorSnapshot();
  showFinalResults();
}
$('mirrorDone').addEventListener('click',finishMirror);
paintMirrorGlass();
const RANK_PAGE_SIZE=5;
const finalView={records:[],rank:-1,page:0};
function renderFinalRanking(){
  const list=$('finalRankingList');list.replaceChildren();
  const {records,rank}=finalView,pages=Math.max(1,Math.ceil(records.length/RANK_PAGE_SIZE));
  finalView.page=clamp(finalView.page,0,pages-1);
  const start=finalView.page*RANK_PAGE_SIZE,currentKey=recordKey(state.name,state.age);
  for(let i=start;i<Math.min(records.length,start+RANK_PAGE_SIZE);i++){
    const entry=records[i],current=recordKey(entry.name,entry.age)===currentKey;
    const row=document.createElement('div');
    row.className='final-ranking-row'+(current?' is-current':'')+(i<3?' rank-'+(i+1):'');
    if(current)row.setAttribute('aria-current','true');
    const position=document.createElement('span');position.className='final-position';position.textContent=`${i+1}위`;
    const who=document.createElement('span');who.className='final-name';
    if(i<3){const star=document.createElement('span');star.className='record-star '+['gold','silver','bronze'][i];star.textContent='★';who.append(star)}
    const text=document.createElement('span');text.className='final-name-text';
    if(current){const strong=document.createElement('strong');strong.textContent=recordLabel(entry);text.append(strong)}
    else text.textContent=recordLabel(entry);
    who.append(text);
    if(current){ // a small bubble in the player's own colour instead of an underline
      const bubble=document.createElement('canvas');bubble.className='final-bubble';bubble.width=bubble.height=48;bubble.setAttribute('aria-hidden','true');
      bubble.getContext('2d').drawImage(bubbleSprite(state.selectedColor),0,0,48,48);
      who.append(bubble);
    }
    const point=document.createElement('strong');point.className='final-points';point.textContent=`${entry.score}점`;
    row.append(position,who,point);list.append(row);
  }
  if(!records.length){
    const empty=document.createElement('p');empty.textContent='아직 저장된 기록이 없어요.';list.append(empty);
  }
  $('rankPage').textContent=`${finalView.page+1} / ${pages}`;
  $('rankPrev').disabled=finalView.page<=0;
  $('rankNext').disabled=finalView.page>=pages-1;
}
$('rankPrev').addEventListener('click',()=>{finalView.page--;renderFinalRanking()});
$('rankNext').addEventListener('click',()=>{finalView.page++;renderFinalRanking()});
function showFinalResults(){
  phase('result');setPlayVisible(false);only('resultScreen');Sound.play('celebrate');
  $('finalPlayer').textContent='오늘의 기록';
  $('finalTotalScore').textContent=String(state.total);
  if(state.mirrorPicture){$('resultMirrorImg').src=state.mirrorPicture;$('resultMirrorFigure').hidden=false}
  else $('resultMirrorFigure').hidden=true;
  const records=allRecords().sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
  const currentKey=recordKey(state.name,state.age);
  const rank=records.findIndex(r=>recordKey(r.name,r.age)===currentKey);
  $('finalRank').textContent=rank>=0?`현재 최고 기록 순위: ${rank+1}위`:'이번 기록은 10위 안에 들지 못했어요.';
  finalView.records=records;finalView.rank=rank;
  finalView.page=rank>=0?Math.floor(rank/RANK_PAGE_SIZE):0; // open on the page with the current player
  renderFinalRanking();
  refreshLayout();
}
/* ---------- TWO ISOLATED HAND TRACKING SENSORS ---------- */
const PALM=[0,5,9,13,17];
function avgOf(pts,ids){let x=0,y=0;for(const i of ids){x+=pts[i].x;y+=pts[i].y}return{x:x/ids.length,y:y/ids.length}}
function zoneSize(){return clamp(.86-(state.sensitivity-30)/70*.32,.5,.9)}
function zonePoint(nx,ny){
  const z=zoneSize();
  return{x:clamp(((1-nx)-(.5-z/2))/z,-.02,1.02)*W,y:clamp((ny-(.5-z/2))/z,-.02,1.02)*H};
}
function coverPoint(nx,ny){
  const vw=video.videoWidth||1280,vh=video.videoHeight||720,scale=Math.max(W/vw,H/vh);
  return{x:(W-vw*scale)/2+(1-nx)*vw*scale,y:(H-vh*scale)/2+ny*vh*scale};
}
const handInput={pinchAt:0,releaseAt:0};
function resetGameplayHand(){
  const h=state.hand;
  h.visible=false;h.pinch=false;h.pinchCandidate=false;h.pinchCount=0;h.v=false;
  handInput.pinchAt=0;handInput.releaseAt=0;
}
function resetNavigationHand(){
  Object.assign(navSensor,{visible:false,indexTarget:null,holdTarget:null,holdSince:0,
    holdProgress:0,clickAnchor:null});
}
function navDetectionEnabled(){
  return ['navigation','story','profile','color','message','my','reverse','duck','giant','burst','mirror','result'].includes(state.phase);
}
function gameplayDetectionEnabled(){
  return ['soap','soap-vanish','my','reverse','duck','giant','burst','mirror'].includes(state.phase);
}
function detectHand(now){
  if(!state.camera||video.readyState<2)return;
  if(gameplayDetectionEnabled())detectSensor('gameplay',now,
    ['my','reverse','duck','giant','soap','mirror'].includes(state.phase)?16:55);
  if(navDetectionEnabled())detectSensor('navigation',now,
    PLAY_PHASES.includes(state.phase)?115:state.phase==='mirror'?70:34);
}
function detectSensor(kind,now,interval){
  const s=sensors[kind];
  if(!s.instance||s.rebuilding||now-s.lastDetect<interval||s.lastVideoTime===video.currentTime)return;
  s.lastDetect=now;s.lastVideoTime=video.currentTime;
  let result;
  try{result=s.instance.detectForVideo(video,now);s.errors=0}
  catch(error){if(++s.errors===1)console.warn(`${kind} 인식 프레임 오류`,error);
    if(s.errors>=6)rebuildOnCPU(kind);return;}
  const landmarks=result?.landmarks?.[0];
  if(!landmarks){
    if(kind==='navigation'&&navSensor.visible&&now-navSensor.seenAt>330)resetNavigationHand();
    if(kind==='gameplay'&&state.hand.visible&&now-state.hand.seenAt>330)resetGameplayHand();
    return;
  }
  const vw=video.videoWidth||1280,vh=video.videoHeight||720;
  const pts=landmarks.map(p=>({x:p.x*vw,y:p.y*vh,z:(p.z||0)*vw}));
  if(kind==='navigation')readNavigationHand(pts,now,vw,vh);
  else readGameplayHand(pts,now,vw,vh);
}
/* Detector 1: index-fingertip position ONLY. No air-tap, no finger bend,
   and no pinch is required for buttons. The dwell clock lives in
   selectViaIndexDwell() and uses the pink dot's smoothed on-screen location. */
function readNavigationHand(pts,now,vw,vh){
  const n=navSensor,raw=zonePoint(pts[8].x/vw,pts[8].y/vh);
  n.indexTarget=raw;
  if(!n.visible){n.index={...raw};n.visible=true;}
  n.rawCenter=avgOf(pts,PALM);n.seenAt=now;
}
/* Detector 2: gameplay-only thumb-index pinch (no fist/grab gestures).
   Handles first and reverse round pops and giant bubble. */
function readGameplayHand(pts,now,vw,vh){
  const h=state.hand,wasVisible=h.visible;
  const palm=Math.max(1,dist(pts[5],pts[17]));
  const center=avgOf(pts,PALM);
  const gap=dist(pts[4],pts[8])/palm;
  const releaseGap=state.phase==='mirror'?MIRROR_RELEASE_GAP:.91; // easier pen-up in the mirror only
  const pinchNow=wasVisible&&h.pinch?gap<releaseGap:gap<.72;
  if(!wasVisible){h.pinch=pinchNow;h.pinchCandidate=pinchNow;h.pinchCount=2}
  else{
    if(pinchNow===h.pinchCandidate)h.pinchCount++;
    else{h.pinchCandidate=pinchNow;h.pinchCount=1}
    // A single confirmed landmark frame fires an edge; this catches fast pinches.
    // Hysteresis (0.72 close / 0.91 open) prevents oscillation from jitter.
    if(pinchNow!==h.pinch && now-(h.lastGestureEdge||0)>48){
      h.pinch=pinchNow;h.lastGestureEdge=now;h.edges=(h.edges||0)+1;
      if(pinchNow)handInput.pinchAt=now;
      else handInput.releaseAt=now;
    }
  }
  h.rawCenter=center;h.target=zonePoint(center.x/vw,center.y/vh);
  if(!h.anchor||!wasVisible||dist(h.anchor,h.target)>14){h.anchor={...h.target};h.movedAt=now} // when did the hand last really move (mouse or hand: the newer one leads)
  h.cover=coverPoint(center.x/vw,center.y/vh);
  const rawThumb=zonePoint(pts[4].x/vw,pts[4].y/vh);
  const rawIndex=zonePoint(pts[8].x/vw,pts[8].y/vh);
  const mid={x:(rawThumb.x+rawIndex.x)/2,y:(rawThumb.y+rawIndex.y)/2};
  const convergence=h.pinch?1:clamp((.42-gap)/.25,0,1);
  h.thumbTarget={x:rawThumb.x+(mid.x-rawThumb.x)*convergence,y:rawThumb.y+(mid.y-rawThumb.y)*convergence};
  h.indexTarget={x:rawIndex.x+(mid.x-rawIndex.x)*convergence,y:rawIndex.y+(mid.y-rawIndex.y)*convergence};
  if(!wasVisible){h.x=h.target.x;h.y=h.target.y;
    h.thumb={...h.thumbTarget};h.index={...h.indexTarget};h.visible=true;}
  h.gap=gap;h.seenAt=now;h.tipSeenAt=now;
}
// Smooth fingertip movement every animation frame. A 2px deadzone filters
// MediaPipe micromovements while allowing fast tracking of intentional gestures.
function dampPoint(previous,target,dt){
  if(!target)return previous;
  const d=dist(previous,target);
  if(d<2.1)return previous;
  const response=d>55?30:d>20?19:d>8?11:7;
  const t=1-Math.exp(-response*Math.min(dt,.05));
  const travel=(d-1.3)*t/d;
  return{x:previous.x+(target.x-previous.x)*travel,
         y:previous.y+(target.y-previous.y)*travel};
}
function smoothHand(dt){
  // Navigation and gameplay fingertip coordinates have independent smoothing.
  if(navSensor.visible)navSensor.index=dampPoint(navSensor.index,navSensor.indexTarget,dt);
  const h=state.hand;if(!h.visible)return;
  const a=1-Math.exp(-dt*22);h.x+=(h.target.x-h.x)*a;h.y+=(h.target.y-h.y)*a;
  h.thumb=dampPoint(h.thumb,h.thumbTarget,dt);
  h.index=dampPoint(h.index,h.indexTarget,dt);
  if(h.pinch){ // both physical tips are touching: make their visible markers touch too
    const shared={x:(h.thumb.x+h.index.x)/2,y:(h.thumb.y+h.index.y)/2};
    h.thumb={...shared};h.index={...shared};
  }
  // GAMEPLAY HIT TESTING uses the SAME smoothed position the player sees.
  h.pinchPoint={x:(h.thumb.x+h.index.x)/2,y:(h.thumb.y+h.index.y)/2};
}
function takePinch(now){
  const ok=handInput.pinchAt&&now>=inputLockUntil&&now-handInput.pinchAt<390;
  handInput.pinchAt=0;
  return !!ok;
}
function takeRelease(now){
  const ok=handInput.releaseAt&&now>=inputLockUntil&&now-handInput.releaseAt<390;
  handInput.releaseAt=0;
  return !!ok;
}
/* V19.9: mouse press = pinch, mouse release = spread. Presses on buttons or paper cards never count. */
function takeMousePress(now){
  const ok=mouse.pressAt&&now>=inputLockUntil&&now-mouse.pressAt<390;
  mouse.pressAt=0;return !!ok;
}
function takeMouseRelease(now){
  const ok=mouse.releaseAt&&now>=inputLockUntil&&now-mouse.releaseAt<390;
  mouse.releaseAt=0;return !!ok;
}
const isUiTarget=el=>!!(el&&el.closest&&el.closest('button,input,a,label,.paper-box,.run-history,.score-cloud,.timer-cloud,.little-caption,.gesture-guide,.mini-controls,.toast'));
function mouseLeads(){return mouse.seen&&(!state.hand.visible||mouse.movedAt>(state.hand.movedAt||0))}
window.addEventListener('mousemove',e=>{
  if(!mouse.seen||Math.hypot(e.clientX-mouse.x,e.clientY-mouse.y)>1.5)mouse.movedAt=performance.now();
  mouse.x=e.clientX;mouse.y=e.clientY;mouse.seen=true;
});
window.addEventListener('mousedown',e=>{
  if(e.button!==0)return;
  mouse.x=e.clientX;mouse.y=e.clientY;mouse.seen=true;mouse.movedAt=performance.now();
  if(isUiTarget(e.target))return;
  mouse.down=true;mouse.presses++;mouse.pressAt=performance.now();
});
function mouseUp(){if(!mouse.down)return;mouse.down=false;mouse.releaseAt=performance.now()}
window.addEventListener('mouseup',e=>{if(e.button===0)mouseUp()});
window.addEventListener('blur',mouseUp);

/* ---------- PINK FINGERTIPS / separate sensor display ---------- */
function updateFingertipDots(){
  const game=state.hand,n=navSensor;
  const showGame=state.camera&&game.visible&&gameplayDetectionEnabled();
  const showNavigation=state.camera&&n.visible&&navDetectionEnabled();
  // When hovering a UI button, the index marker must show the NAV sensor's
  // hit-test position; elsewhere in gameplay it shows the pinch sensor's tip.
  // Without this distinction the visible dot can miss the actual button target.
  const overButton=showNavigation&&!!visibleInteractiveAt(n.index.x,n.index.y);
  const indexPoint=overButton?n.index:(showGame?game.index:n.index);
  const showIndex=showGame||showNavigation;
  const indexEl=$('indexMarker'),thumbEl=$('thumbMarker');
  indexEl.hidden=!showIndex;thumbEl.hidden=!showGame;
  if(showIndex){indexEl.style.left=clamp(indexPoint.x,0,W)+'px';indexEl.style.top=clamp(indexPoint.y,0,H)+'px'}
  if(showGame){thumbEl.style.left=clamp(game.thumb.x,0,W)+'px';thumbEl.style.top=clamp(game.thumb.y,0,H)+'px'}
  const pen=showGame&&state.phase==='mirror'; // mirror: dashed rings = pen up, one solid crayon dot = pen down
  for(const el of [indexEl,thumbEl]){el.classList.toggle('pen-down',pen&&game.pinch);el.classList.toggle('pen-up',pen&&!game.pinch)}
  thumbEl.classList.toggle('touching',showGame&&game.pinch);
  indexEl.classList.toggle('touching',showGame&&game.pinch);
}
let highlighted=null;
function visibleInteractiveAt(x,y){
  if(state.rewinding)return null;
  const el=document.elementFromPoint(clamp(x,1,W-1),clamp(y,1,H-1));
  if(!el)return null;
  const target=el.closest('button, input, .color-chip');
  if(!target||target.disabled||target.closest('[hidden]')||target.closest('.gesture-guide'))return null;
  if(target.id==='allowCamera')return null;
  if(target.matches('input'))return state.phase==='profile'&&['playerName','playerAge'].includes(target.id)?target:null;
  return target;
}
function updateHandHover(){
  const hoverBefore=highlighted;
  highlighted?.classList.remove('hand-hover');highlighted=null;
  const n=navSensor;
  if(!n.visible||!navDetectionEnabled())return;
  const at=n.index;
  const target=visibleInteractiveAt(at.x,at.y);
  if(!target)return;
  if(PLAY_PHASES.includes(state.phase) &&
     !PLAY_UI_IDS.includes(target.id))return;
  highlighted=target;highlighted.classList.add('hand-hover');
  if(hoverBefore!==target)Sound.play('uiHover'); // the finger just started hovering this button
}
function activateHandTarget(target){
  if(!target)return false;
  if(target.matches('input')){target.focus();lockInput(350);return true}
  virtualClick=true;
  try{target.click()}finally{virtualClick=false}
  lockInput(260);
  return true;
}
/* Select a UI control when the index fingertip STAYS over it for 250ms.
   Never trigger repeatedly at the same screen coordinate. Leaving a button,
   or moving at least 35px after clicking, rearms the next selection. */
function selectViaIndexDwell(now){
  const n=navSensor;
  const marker=$('indexMarker');
  const resetHold=()=>{n.holdTarget=null;n.holdSince=0;n.holdProgress=0;
    marker.classList.remove('dwell-active');marker.style.setProperty('--dwell-angle','0deg');};
  if(state.rewinding||!$('backTransition').hidden||!n.visible||!navDetectionEnabled()||now<inputLockUntil){resetHold();return false}
  // A visible tutorial overlay prevents clicking controls underneath it.
  if(!$('gestureGuide').hidden){resetHold();return false}
  const p=n.index;
  const target=visibleInteractiveAt(p.x,p.y);
  if(!target){resetHold();return false}
  if(PLAY_PHASES.includes(state.phase)&&
    !PLAY_UI_IDS.includes(target.id)){resetHold();return false}

  // Releasing the previously clicked position requires an intentional move.
  // Screen transitions can replace the button in place; this avoids chaining.
  if(n.clickAnchor){
    if(dist(p,n.clickAnchor)<NAV_REARM_MOVE_PX){resetHold();return false}
    n.clickAnchor=null;
  }
  if(n.holdTarget!==target){
    n.holdTarget=target;n.holdSince=now;n.holdProgress=0;
  }
  n.holdProgress=clamp((now-n.holdSince)/NAV_DWELL_MS,0,1);
  marker.classList.add('dwell-active');
  marker.style.setProperty('--dwell-angle',(n.holdProgress*360).toFixed(1)+'deg');
  if(n.holdProgress<1)return false;
  // Lock immediately, even if .click() swaps the screen synchronously.
  n.clickAnchor={...p};
  resetHold();
  return activateHandTarget(target);
}

function update(dt,now,guideDt=dt){
  const h=state.hand;
  if(state.paused)return;
  if(state.phase==='soap'){
    if(mouseLeads())moveSoapWithHand(now-mouse.movedAt<350?mouse:state.soap,dt); // the soap follows the cursor while it moves
    else if(h.visible)moveSoapWithHand(h.index,dt);
  }
  if(state.phase==='my'||state.phase==='reverse'){
    if(state.guideUntil>0||!$('gestureGuide').hidden){
      state.guideUntil=Math.max(0,state.guideUntil-guideDt*1000);
      if(state.guideUntil<=0)finishGestureGuide();
      // While the guide is visible: leave bubbles and the 20-second timer paused.
    }else{
      state.remaining=Math.max(0,state.remaining-guideDt);$('timeValue').textContent=String(Math.ceil(state.remaining));tickWatch(state.remaining);
      state.spawnTime-=dt;
      if(state.spawnTime<=0){spawnBubble();state.spawnTime=clamp((.40-state.speed*.0022)*100/state.bubbleDensity,.13,.55)+random(-.02,.04)}
      updateBubbles(dt);
      state.hoverBall=bubbleUnderHand();
      // Pop only when the index finger and thumb actually pinch near a bubble.
      if(takePinch(now)){
        const bubble=bubbleUnderHand();
        if(bubble)popBall(bubble,now);
      }
      if(takeMousePress(now)){ // mouse click = pinch (same reach, same points)
        const bubble=bubbleNear(mouse);
        if(bubble)popBall(bubble,now);
      }
      if(state.remaining<=0)endRound(state.phase);
    }
  }
  if(state.phase==='duck')updateDuck(dt,guideDt);
  if(state.phase==='mirror'){
    state.mirrorTime=Math.max(0,state.mirrorTime-guideDt);
    $('mirrorTimeValue').textContent=String(Math.ceil(state.mirrorTime));tickWatch(state.mirrorTime);
    // Lines are drawn ONLY while thumb + index touch; otherwise the pen is lifted.
    if(mouse.down&&now>=inputLockUntil){ // mouse button held = pen down, every press = a new stroke
      if(mouse.presses!==mirrorMouseEdges){mirrorMouseEdges=mouse.presses;mirrorPenUp()}
      wipeMirror(mouse);
    }else if(h.visible&&h.pinch&&h.pinchPoint&&now>=inputLockUntil){
      if((h.edges||0)!==mirrorEdges){mirrorEdges=h.edges||0;mirrorPenUp()} // every new pinch = a new stroke
      wipeMirror(h.pinchPoint);
    }else{mirrorPenUp();mirrorEdges=h.edges||0}
    if(state.mirrorTime<=0)finishMirror();
  }
  if(state.phase==='giant'){
    state.giantTime=Math.max(0,state.giantTime-guideDt);
    $('timeValue').textContent=String(Math.ceil(state.giantTime));tickWatch(state.giantTime);
    if(!h.visible&&state.giantArmed&&state.giantArmedBy!=='mouse'){state.giantArmed=false;giantHint()}
    if(takePinch(now)&&!state.giantArmed){state.giantArmed=true;state.giantArmedBy='hand';Sound.play('giantArm');giantHint()}
    if(takeMousePress(now)&&!state.giantArmed){state.giantArmed=true;state.giantArmedBy='mouse';Sound.play('giantArm');giantHint()} // mouse down = pinch
    if(state.giantArmed&&state.giantArmedBy==='hand'&&takeRelease(now)){state.giantArmed=false;growGiant(now);if(state.phase==='giant')giantHint()}
    if(state.giantArmed&&state.giantArmedBy==='mouse'&&takeMouseRelease(now)){state.giantArmed=false;growGiant(now);if(state.phase==='giant')giantHint()} // mouse up = spread
    if(state.phase==='giant'&&state.giantTime<=0){
      phase('giant-timeout');hideHUD();
      showMessage('비눗방울을 다시 키워 볼까요?',say([
        `이번에는 ${state.giantStep}번 키웠어요.`,
        '다섯 번 키우면 터져요.'
      ],[
        `이번에는 ${state.giantStep}번 키웠어요.`
      ]),'다시 도전하기',startGiant,'spread');
    }
  }
  for(let idx=state.particles.length-1;idx>=0;idx--){
    const p=state.particles[idx];p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=65*dt;p.vx*=1-.2*dt;p.rot+=.25*dt;
    if(p.life<=0)state.particles.splice(idx,1);
  }
}

/* ---------- DRAWING ---------- */
function shapedOutline(g,shape,r){
  g.beginPath();
  if(shape==='heart'){
    for(let i=0;i<=100;i++){
      const t=Math.PI*2*i/100;
      const x=(16*Math.sin(t)**3)/18*r;
      const y=-(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t))/18*r;
      i?g.lineTo(x,y):g.moveTo(x,y);
    }
  }else if(shape==='bunny'){
    g.moveTo(-.70*r,.47*r);
    g.bezierCurveTo(-1.04*r,.16*r,-.97*r,-.33*r,-.62*r,-.56*r);
    g.bezierCurveTo(-.72*r,-.95*r,-.70*r,-1.43*r,-.43*r,-1.40*r);
    g.bezierCurveTo(-.19*r,-1.38*r,-.19*r,-.99*r,-.12*r,-.75*r);
    g.bezierCurveTo(-.03*r,-.73*r,.08*r,-.73*r,.16*r,-.75*r);
    g.bezierCurveTo(.22*r,-1.01*r,.27*r,-1.42*r,.51*r,-1.39*r);
    g.bezierCurveTo(.81*r,-1.36*r,.79*r,-.90*r,.61*r,-.55*r);
    g.bezierCurveTo(.95*r,-.29*r,1.00*r,.21*r,.68*r,.51*r);
    g.bezierCurveTo(.26*r,.96*r,-.32*r,.96*r,-.70*r,.47*r);
  }else{
    // Rounded star: curved vertices read as a glass bubble, not a flat sticker.
    const pts=[];
    for(let k=0;k<10;k++){
      const a=-Math.PI/2+k*Math.PI/5,rr=(k%2?.51:1.05)*r;
      pts.push({x:Math.cos(a)*rr,y:Math.sin(a)*rr});
    }
    const midpoint=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2});
    const start=midpoint(pts[9],pts[0]);g.moveTo(start.x,start.y);
    for(let k=0;k<10;k++){
      const q=midpoint(pts[k],pts[(k+1)%10]);
      g.quadraticCurveTo(pts[k].x,pts[k].y,q.x,q.y);
    }
  }
  g.closePath();
}
function drawSpecialBubble(b,g=ctx){
  const r=b.r,shape=b.shape||'star';
  g.save();g.translate(b.x,b.y+(shape==='bunny'?r*.17:0));
  // Semi-transparent inner glass, letting the illustrated bath remain visible through it.
  const fill=g.createLinearGradient(-r,-r,r,r);
  fill.addColorStop(0,'rgba(251,254,255,.43)');
  fill.addColorStop(.42,'rgba(195,226,248,.14)');
  fill.addColorStop(.7,'rgba(243,191,225,.15)');
  fill.addColorStop(1,'rgba(181,222,248,.36)');
  shapedOutline(g,shape,r);g.fillStyle=fill;g.fill();
  const edge=g.createLinearGradient(-r,-r,r,r);
  edge.addColorStop(0,'rgba(148,216,246,.93)');
  edge.addColorStop(.28,'rgba(251,253,255,.95)');
  edge.addColorStop(.55,'rgba(226,166,219,.9)');
  edge.addColorStop(.83,'rgba(140,205,244,.92)');
  edge.addColorStop(1,'rgba(255,239,216,.92)');
  g.strokeStyle=edge;g.lineWidth=Math.max(3,r*.11);g.lineJoin='round';g.stroke();
  // Soft pencil irregularities along the contour, using a narrow secondary line.
  g.strokeStyle='rgba(255,255,255,.74)';g.lineWidth=Math.max(1,r*.028);g.stroke();
  g.save();shapedOutline(g,shape,r);g.clip();
  const gleam=g.createRadialGradient(-r*.33,-r*.42,r*.02,-r*.22,-r*.45,r*.78);
  gleam.addColorStop(0,'rgba(255,255,255,.50)');gleam.addColorStop(.48,'rgba(255,255,255,.12)');gleam.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=gleam;g.fillRect(-r*1.5,-r*1.8,r*3,r*3);
  g.strokeStyle='rgba(255,255,255,.72)';g.lineWidth=Math.max(2,r*.05);g.lineCap='round';
  g.beginPath();g.ellipse(-r*.25,-r*.50,r*.28,r*.12,-.6,Math.PI*.1,Math.PI*1.08);g.stroke();
  g.restore();
  // Two tiny pale flecks are part of the bubble material, not a star icon overlay.
  g.fillStyle='rgba(255,255,255,.85)';
  for(const [x,y,size] of [[-.30,-.36,.055],[.54,.24,.034]]){
    g.beginPath();g.arc(x*r,y*r,size*r,0,Math.PI*2);g.fill();
  }
  g.restore();
}
/* V19.4: soft soap-bubble motion. Only the DRAWING is transformed; b.x, b.y and b.r (hit area) never change. */
function bubbleMotion(b,t){
  const seed=(b.seed||0)+(b.baseX||b.x||0)*.011;
  let sx=1,sy=1,rot=0,pivot=0;
  const a=.06;                                           // about 6 percent: clearly visible, still gentle
  const w=1.3+(seed%1)*.7;                               // each bubble has its own slow rhythm
  const wob=Math.sin(t*w+seed*3.1);
  sx=1+a*wob;sy=1-a*.85*Math.sin(t*w*1.07+seed*3.1+.9);   // offset phases: wide when not tall
  rot=Math.sin(t*.8+seed*2.3)*.055;
  if(b.settled){
    const bornAt=b.landAt??(b.landAt=t),k=t-bornAt;
    const squish=Math.exp(-k*5)*Math.cos(k*15);          // small soft squish, then settle
    const breathe=.026*Math.sin(t*1.5+seed*4.2);         // very small breathing pulse
    sx=1+breathe*.6+.15*squish;sy=1+breathe-.21*squish;rot*=.4;
    pivot=b.r*.9;                                        // squash from the bottom so the bubble stays seated on the pile
  }
  return{sx,sy,rot,pivot};
}
function drawJiggly(b,g=ctx){
  const m=bubbleMotion(b,gameVisualSeconds);
  g.save();g.translate(b.x,b.y+m.pivot);g.rotate(m.rot);g.scale(m.sx,m.sy);g.translate(-b.x,-(b.y+m.pivot));
  drawBubble(b,g);g.restore();
}
function drawBubble(b,g=ctx){
  if(b.kind==='special'){drawSpecialBubble(b,g);return}
  // Ordinary bubbles use only the exact user-supplied Bubble1.png artwork, recolored at the outlines.
  const size=b.r*2.5;g.save();g.translate(b.x,b.y);
  g.drawImage(bubbleSprite(b.color),-size/2,-size/2,size,size);
  g.restore();
}
function drawParticle(p){
  // All particles are small transparent soap bubbles — never confetti or stars.
  ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rot||0);
  ctx.globalAlpha=clamp(p.life/Math.min(.8,p.maxLife),0,1)*.95;
  ctx.strokeStyle='#f8fdff';ctx.lineWidth=Math.max(1,p.r*.25);
  ctx.beginPath();ctx.arc(0,0,p.r,0,Math.PI*2);ctx.stroke();
  ctx.strokeStyle='#81c9ed';ctx.lineWidth=Math.max(.7,p.r*.13);
  ctx.beginPath();ctx.arc(-p.r*.08,0,p.r*.85,3.75,5.75);ctx.stroke();
  ctx.restore();
}

// Hand poses for the example animations (palm-width units, as seen on screen).
const POSES=(()=>{
  const open=[[0,.5],[-.35,.3],[-.68,.06],[-.92,-.2],[-1.12,-.45],[-.4,-.45],[-.5,-.95],[-.56,-1.3],[-.6,-1.6],[-.08,-.5],[-.1,-1.05],[-.11,-1.45],[-.12,-1.78],[.22,-.45],[.3,-.95],[.35,-1.3],[.38,-1.58],[.5,-.33],[.65,-.72],[.75,-.98],[.82,-1.2]];
  const pinch=[[0,.5],[-.35,.3],[-.64,.06],[-.82,-.3],[-.9,-.7],[-.4,-.45],[-.62,-.85],[-.8,-.95],[-.9,-.78],[-.08,-.5],[-.1,-1.02],[-.11,-1.4],[-.12,-1.72],[.22,-.45],[.3,-.92],[.35,-1.26],[.38,-1.52],[.5,-.33],[.65,-.7],[.75,-.95],[.82,-1.16]];
  const centred=pose=>{const pts=pose.map(([x,y])=>({x,y})),c=avgOf(pts,PALM);return pts.map(p=>({x:p.x-c.x,y:p.y-c.y}))};
  return{open:centred(open),pinch:centred(pinch)};
})();
const lerpPose=(a,b,t)=>a.map((p,i)=>({x:p.x+(b[i].x-p.x)*t,y:p.y+(b[i].y-p.y)*t}));
const ease=t=>t*t*(3-2*t);
// 0 → 1 → 0 loop with pauses at both ends: open (hold) → close (hold) → open …
function pingPong(t,period=2.2){const u=(t%period)/period;return u<.3?0:u<.45?ease((u-.3)/.15):u<.8?1:ease(1-(u-.8)/.2)}

const BONES=[[[1,2],[2,3],[3,4]],[[5,6],[6,7],[7,8]],[[9,10],[10,11],[11,12]],[[13,14],[14,15],[15,16]],[[17,18],[18,19],[19,20]]];
const PALM_SHAPE=[0,1,2,5,9,13,17];
// A soft, paper-white cartoon hand with the same dark pencil outline as the paper boxes.
function drawHandShape(g,pts,palmPx,o={}){
  const fill=o.fill||'#fffdf8',line=o.line||'#2b2828',finger=palmPx*.28,edge=Math.max(2.4,palmPx*.055);
  g.save();g.lineCap='round';g.lineJoin='round';
  const palmPath=()=>{g.beginPath();PALM_SHAPE.forEach((i,k)=>k?g.lineTo(pts[i].x,pts[i].y):g.moveTo(pts[i].x,pts[i].y));g.closePath()};
  const fingerPath=chain=>{g.beginPath();g.moveTo(pts[chain[0][0]].x,pts[chain[0][0]].y);for(const[,b]of chain)g.lineTo(pts[b].x,pts[b].y)};
  // 1) one dark silhouette with a soft shadow
  g.shadowColor='rgba(38,82,122,.28)';g.shadowBlur=palmPx*.3;g.shadowOffsetY=palmPx*.08;
  g.fillStyle=line;g.strokeStyle=line;g.lineWidth=finger*.9+edge*2;palmPath();g.fill();g.stroke();
  g.lineWidth=finger+edge*2;for(const c of BONES){fingerPath(c);g.stroke()}
  g.shadowColor='transparent';
  // 2) paper fill: palm, then each finger, outer fingers first so neighbours keep a thin pencil line between them
  g.fillStyle=fill;g.strokeStyle=fill;g.lineWidth=finger*.9;palmPath();g.fill();g.stroke();
  for(const c of [BONES[4],BONES[3],BONES[2],BONES[1],BONES[0]]){
    g.strokeStyle=line;g.lineWidth=finger+edge*.9;fingerPath(c);g.stroke();
    g.strokeStyle=fill;g.lineWidth=finger;fingerPath(c);g.stroke();
  }
  // the base of each finger blends back into the palm
  g.fillStyle=fill;for(const i of [5,9,13,17,2]){g.beginPath();g.arc(pts[i].x,pts[i].y,finger*.48,0,Math.PI*2);g.fill()}
  if(o.tips){ // thumb + index highlighted for the giant stage
    const a=pts[4],b=pts[8];
    g.setLineDash([palmPx*.1,palmPx*.09]);g.strokeStyle=o.tipLine||'#f49aaa';g.lineWidth=Math.max(2,palmPx*.05);
    g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();g.setLineDash([]);
    for(const p of [a,b]){g.fillStyle='#f49aaa';g.strokeStyle='#fff';g.lineWidth=edge*.9;g.beginPath();g.arc(p.x,p.y,finger*.36,0,Math.PI*2);g.fill();g.stroke()}
  }
  g.restore();
}
function posePoints(pose,cx,cy,palmPx){return pose.map(p=>({x:cx+p.x*palmPx,y:cy+p.y*palmPx}))}
function sparkle(g,x,y,r,alpha,color='#fff'){
  g.save();g.globalAlpha=alpha;g.strokeStyle=color;g.lineWidth=2.5;
  for(let k=0;k<7;k++){const a=k/7*Math.PI*2,d=r*(1+.5*(1-alpha));g.beginPath();g.arc(x+Math.cos(a)*d,y+Math.sin(a)*d,r*.13,0,Math.PI*2);g.stroke()}
  g.restore();
}
// Example animations: 'pinch' to pop/click, 'spread' to grow; no other gesture required.
function drawDemo(g,kind,t,cx,cy,palmPx){
  if(state.mode==='mouse'){drawMouseDemo(g,kind,t,cx,cy,palmPx);return}
  if(kind==='pinch'){
    const k=pingPong(t+.3,2.2),r=palmPx*.95;
    if(k<.60)drawBubble({x:cx,y:cy-palmPx*.15,r,color:state.selectedColor,kind:'target'},g);
    else sparkle(g,cx,cy-palmPx*.15,r,clamp((1-k)*2.8+.3,0,1),'#5ab9f2');
    drawHandShape(g,posePoints(lerpPose(POSES.open,POSES.pinch,k),cx,cy+palmPx*.15,palmPx),palmPx,
      {fill:k>.62?'#fbd5de':'#fffdf8',tips:true});
  }else if(kind==='duck'){
    // open palm slides left and right, the little duck follows a moment later
    const hx=cx+Math.sin(t*1.5)*palmPx*1.1,dx=cx+Math.sin(t*1.5-.5)*palmPx*1.1;
    drawDuck(g,dx,cy+palmPx*.95,palmPx*.4,Math.cos(t*1.5-.5)>=0?1:-1,t);
    drawHandShape(g,posePoints(POSES.open,hx,cy-palmPx*.35,palmPx*.8),palmPx*.8);
  }else if(kind==='draw'){
    // pinched fingers travel along a wavy path and wipe a light line behind them
    const k=clamp(((t%3)/3)/.8,0,1);
    const P=v=>({x:cx+(v-.5)*palmPx*3.2,y:cy+palmPx*.1+Math.sin(v*Math.PI*2.2)*palmPx*.38});
    g.save();g.strokeStyle='#bcdcea';g.lineWidth=palmPx*.2;g.lineCap='round';g.lineJoin='round';
    g.beginPath();for(let i=0;i<=24;i++){const p=P(k*i/24);i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y)}g.stroke();g.restore();
    const tip=P(k),pose=POSES.pinch,mid={x:(pose[4].x+pose[8].x)/2,y:(pose[4].y+pose[8].y)/2},s=palmPx*.8;
    drawHandShape(g,posePoints(pose,tip.x-mid.x*s,tip.y-mid.y*s,s),s,{fill:'#fbd5de',tips:true});
  }else if(kind==='spread'){
    const k=pingPong(t,2.4),grow=1-k; // pinch (k=1) → spread (k=0)
    drawBubble({x:cx+palmPx*1.25,y:cy-palmPx*.75,r:palmPx*(.32+grow*.42),color:state.selectedColor,kind:'giant'},g);
    drawHandShape(g,posePoints(lerpPose(POSES.open,POSES.pinch,k),cx-palmPx*.45,cy+palmPx*.35,palmPx),palmPx,{tips:true});
  }
}
/* V20: the mouse versions of the demos. A hand-drawn paper pointer (same dark pencil line as the paper hand). */
function drawPointer(g,x,y,s,pressed=false){
  g.save();g.translate(x,y+(pressed?s*.1:0));g.scale(s,s);g.lineJoin='round';g.lineCap='round';
  g.beginPath();g.moveTo(0,0);g.lineTo(.6,17.6);g.lineTo(4.5,13.7);g.lineTo(7.7,20.8);g.lineTo(11.3,19.1);g.lineTo(8.2,12.3);g.lineTo(14.1,11.9);g.closePath();
  g.shadowColor='rgba(38,82,122,.25)';g.shadowBlur=5;g.shadowOffsetY=2.5;
  g.fillStyle=pressed?'#fbd5de':'#fffdf8';g.strokeStyle='#2b2828';g.lineWidth=2.3;g.fill();g.shadowColor='transparent';g.stroke();
  g.restore();
}
function clickRing(g,x,y,r,alpha){
  if(alpha<=0)return;
  g.save();g.globalAlpha=alpha;g.strokeStyle='#f49aaa';g.lineWidth=3;g.setLineDash([6,5]);g.lineCap='round';
  g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.stroke();g.restore();
}
function demoLabel(g,text,x,y,size){g.save();g.fillStyle='#1c669e';g.font=`700 ${size}px Gaegu, sans-serif`;g.textAlign='center';g.fillText(text,x,y);g.restore()}
function drawMouseDemo(g,kind,t,cx,cy,p){
  const s=p*.042,ease3=m=>m*m*(3-2*m);
  if(kind==='pinch'){ // the pointer comes to a bubble and clicks it
    const c=(t%2.4)/2.4,bx=cx,by=cy-p*.1,r=p*.95,sx=cx+p*1.5,sy=cy+p*1.0;
    const m=ease3(clamp(c/.45,0,1)),px=sx+(bx-sx)*m,py=sy+(by-sy)*m;
    if(c<.55)drawBubble({x:bx,y:by,r,color:state.selectedColor,kind:'target'},g);
    else sparkle(g,bx,by,r,clamp(1-(c-.55)/.3,0,1),'#5ab9f2');
    clickRing(g,bx,by,r*.5+(c-.5)*p*2,c>.5&&c<.75?1-(c-.5)/.25:0);
    drawPointer(g,px,py,s,c>.5&&c<.7);
  }else if(kind==='spread'){ // press = pinch, release = spread
    const c=(t%3)/3,bx=cx+p*.9,by=cy-p*.2;
    const grow=clamp((c-.55)/.2,0,1),r=p*(.32+ease3(grow)*.42);
    drawBubble({x:bx,y:by,r,color:state.selectedColor,kind:'giant'},g);
    const pressed=c>.15&&c<.55;
    clickRing(g,bx,by,r+p*.1,pressed?.8:0);
    drawPointer(g,bx-p*.15,by+p*.2,s,pressed);
    if(pressed)demoLabel(g,'누르고',cx-p*1.2,cy+p*.5,Math.round(p*.34));
    else if(c>=.55&&c<.95)demoLabel(g,'떼요!',cx-p*1.2,cy+p*.5,Math.round(p*.34));
  }else if(kind==='duck'){ // the pointer slides, the duck follows a moment later
    const hx=cx+Math.sin(t*1.5)*p*1.1,dx=cx+Math.sin(t*1.5-.5)*p*1.1;
    drawDuck(g,dx,cy+p*.95,p*.4,Math.cos(t*1.5-.5)>=0?1:-1,t);
    drawPointer(g,hx,cy-p*.3,s);
  }else if(kind==='draw'){ // press, drag along a wavy line, the line is wiped behind it
    const k=clamp(((t%3)/3)/.8,0,1);
    const P=v=>({x:cx+(v-.5)*p*3.2,y:cy+p*.1+Math.sin(v*Math.PI*2.2)*p*.38});
    g.save();g.strokeStyle='#bcdcea';g.lineWidth=p*.2;g.lineCap='round';g.lineJoin='round';
    g.beginPath();for(let i=0;i<=24;i++){const q=P(k*i/24);i?g.lineTo(q.x,q.y):g.moveTo(q.x,q.y)}g.stroke();g.restore();
    const tip=P(k);drawPointer(g,tip.x,tip.y,s,true);
  }
}
// Mouse guide (after choosing "마우스로 놀기"): a pointer comes to a button and clicks it.
function drawMouseClickDemo(g,t){
  const w=g.canvas.width,h=g.canvas.height,c=(t%2.4)/2.4;
  g.clearRect(0,0,w,h);
  g.save();g.translate(w*.5,h*.5);
  g.fillStyle='#f6faff';g.strokeStyle='#2b2828';g.lineWidth=3.5;
  g.beginPath();if(g.roundRect)g.roundRect(-86,-55,174,59,[18,14,17,15]);else g.rect(-86,-55,174,59);g.fill();g.stroke();
  g.font='700 26px Gaegu, sans-serif';g.textAlign='center';g.fillStyle='#1c669e';g.fillText('다음 단계',0,-18);
  const m=clamp(c/.4,0,1),e=m*m*(3-2*m),px=70+(10-70)*e,py=95+(-26-95)*e,pressed=c>.5&&c<.68;
  clickRing(g,10,-26,12+(c-.5)*120,c>.5&&c<.8?1-(c-.5)/.3:0);
  drawPointer(g,px,py,2.6,pressed);
  if(c>.55&&c<.95){g.fillStyle='#1c669e';g.font='700 19px Gaegu, sans-serif';g.textAlign='center';g.fillText('클릭!',0,42)}
  g.restore();
}
function drawGiantSteps(){
  const r=clamp(Math.min(W,H)*.026,13,22),gap=r*2.9,y=r+26,x0=W/2-gap*2;
  ctx.save();ctx.fillStyle='rgba(246,250,255,.93)';ctx.strokeStyle='#2b2828';ctx.lineWidth=2.5;
  ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x0-r*1.8,y-r*1.55,gap*4+r*3.6,r*3.1,24);else ctx.rect(x0-r*1.8,y-r*1.55,gap*4+r*3.6,r*3.1);ctx.fill();ctx.stroke();ctx.restore();
  for(let i=0;i<5;i++){
    const x=x0+i*gap;
    if(i<state.giantStep)drawBubble({x,y,r:r*.85,color:state.selectedColor,kind:'giant'});
    else{ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle='#8fb7d3';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,r*.85,0,Math.PI*2);ctx.stroke();ctx.restore()}
  }
}
// Navigation tutorial: the fingertip remains still while a quarter-second
// circular progress stroke completes around it (no bend or tap gesture).
function drawIndexTapDemo(g,t){
  const w=g.canvas.width,h=g.canvas.height,cycle=(t%2.2);
  const progress=clamp((cycle-.35)/.25,0,1);
  g.clearRect(0,0,w,h);
  g.save();g.translate(w*.5,h*.5);
  g.fillStyle='#f6faff';g.strokeStyle='#2b2828';g.lineWidth=3.5;
  g.beginPath();if(g.roundRect)g.roundRect(-86,-55,174,59,[18,14,17,15]);else g.rect(-86,-55,174,59);g.fill();g.stroke();
  g.font='700 26px Gaegu, sans-serif';g.textAlign='center';g.fillStyle='#1c669e';
  g.fillText('다음 단계',0,-18);
  const tipY=-28;
  g.strokeStyle='#2b2828';g.lineCap='round';g.lineWidth=27;
  g.beginPath();g.moveTo(7,88);g.quadraticCurveTo(10,47,7,tipY);g.stroke();
  g.strokeStyle='#fffdf8';g.lineWidth=22;g.beginPath();g.moveTo(7,88);g.quadraticCurveTo(10,47,7,tipY);g.stroke();
  g.fillStyle='#f49aaa';g.strokeStyle='#fff';g.lineWidth=3;
  g.beginPath();g.arc(7,tipY,9,0,Math.PI*2);g.fill();g.stroke();
  if(progress>0){g.strokeStyle='#f49aaa';g.lineWidth=4;g.lineCap='round';
    g.beginPath();g.arc(7,tipY,17,-Math.PI/2,-Math.PI/2+progress*Math.PI*2);g.stroke()}
  if(progress>=1){g.fillStyle='#1c669e';g.font='700 19px Gaegu, sans-serif';g.fillText('클릭!',0,38)}
  g.restore();
}
const demoCanvas=$('gestureDemo'),demoCtx=demoCanvas.getContext('2d');
const guidePinchCanvas=$('guidePinch'),guidePinchCtx=guidePinchCanvas.getContext('2d');
const navDemoCanvas=$('navGuideDemo'),navDemoCtx=navDemoCanvas.getContext('2d');
/* ---------- LIVING BATHTUB WATER (V19.4) ----------
   Everything stays inside the water of Bubble Bath-2.png (measured on the 1670x942 picture: the water's top edge is a
   shallow curve, about y=700 in the middle and y=830 at both sides) and is drawn BEFORE the bubbles. */
const BG_W=1670,BG_H=942;
const water={glints:[],ripples:[],steam:[],last:0,nextRipple:1.5,nextGlint:0,nextSteam:0};
function bgToScreen(x,y){const s=Math.max(W/BG_W,H/BG_H);return{x:(W-BG_W*s)/2+x*s,y:(H-BG_H*s)/2+y*s,s}}
function waterTopY(xImg){const u=(xImg-835)/835;return 700+130*u*u}
function waterPath(g){
  g.beginPath();
  for(let i=0;i<=24;i++){const xi=BG_W*i/24,p=bgToScreen(xi,waterTopY(xi)+6);i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y)}
  const br=bgToScreen(BG_W,BG_H+20),bl=bgToScreen(0,BG_H+20);g.lineTo(br.x,br.y);g.lineTo(bl.x,bl.y);g.closePath();
}
function wobblyLine(g,pts){g.beginPath();pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));g.stroke()}
function drawWaterLife(now){
  // V19.6: runs on EVERY screen with the bathtub: the first illustration (Bubble Bath.png) and the Bubble Bath-2.png scenes.
  const scene=world.dataset.scene,tub=scene==='my'||scene==='reverse'||scene==='giant'||scene==='illustration';
  if(!tub||document.hidden)return;
  const k=scene==='illustration'?.85:1;                    // a touch softer on the foam picture
  const t=now/1000,dt=water.last?Math.min(.1,Math.max(0,t-water.last)):0;water.last=t;
  const sc=bgToScreen(0,0).s;
  // ---- spawn
  if(water.glints.length<18&&t>=water.nextGlint){
    const xi=random(70,BG_W-70),yi=random(waterTopY(xi)+24,BG_H-26),len=random(70,140);
    const pts=[0,1,2,3,4].map(i=>({x:i*len/4,y:random(-5,5)}));
    water.glints.push({xi,yi,pts,age:0,life:random(2.2,3.8),drift:random(-26,26),w:random(5,8),ph:random(0,6)});
    water.nextGlint=t+random(.14,.32);
  }
  if(water.ripples.length<5&&t>=water.nextRipple){
    const xi=random(200,BG_W-200),yi=random(waterTopY(xi)+60,BG_H-50);
    water.ripples.push({xi,yi,age:0,life:random(2.4,3.0),seed:random(0,9)});water.nextRipple=t+random(.6,1.4);
  }
  if(water.steam.length<6&&t>=water.nextSteam){
    const xi=random(220,BG_W-220);
    water.steam.push({xi,yi:waterTopY(xi)+10,age:0,life:random(6,9),seed:random(0,9),sway:random(16,30)});
    water.nextSteam=t+random(1,2);
  }
  const g=ctx;g.save();g.lineCap='round';g.lineJoin='round';
  // ---- glints and ripples live on the water only
  g.save();waterPath(g);g.clip();
  for(let i=water.glints.length-1;i>=0;i--){
    const q=water.glints[i];q.age+=dt;const u=q.age/q.life;if(u>=1){water.glints.splice(i,1);continue}
    const a=Math.sin(Math.PI*u)*.95*k,p=bgToScreen(q.xi+q.drift*q.age,q.yi);
    const pts=q.pts.map((o,n)=>({x:p.x+o.x*sc,y:p.y+(o.y+Math.sin(q.age*3.2+q.ph+n*1.3)*3)*sc})); // the stroke wobbles while it drifts
    g.strokeStyle=`rgba(90,166,214,${(a*.55).toFixed(3)})`;g.lineWidth=q.w*.75*sc;      // soft blue shadow line underneath
    wobblyLine(g,pts.map(o=>({x:o.x,y:o.y+q.w*.9*sc})));
    g.strokeStyle=`rgba(255,255,255,${a.toFixed(3)})`;g.lineWidth=q.w*sc;               // the white crayon stroke
    wobblyLine(g,pts);
  }
  for(let i=water.ripples.length-1;i>=0;i--){
    const q=water.ripples[i];q.age+=dt;const u=q.age/q.life;if(u>=1){water.ripples.splice(i,1);continue}
    const p=bgToScreen(q.xi,q.yi),rx=(12+u*130)*sc,fade=(1-u)*k;
    const ring=(r,style,width)=>{
      g.strokeStyle=style;g.lineWidth=width;const pts=[];
      for(let n=0;n<=22;n++){const ang=n/22*Math.PI*2,j=1+Math.sin(ang*3+q.seed+q.age)*.05;pts.push({x:p.x+Math.cos(ang)*r*j,y:p.y+Math.sin(ang)*r*.34*j})}
      wobblyLine(g,pts);
    };
    ring(rx*1.12,`rgba(90,166,214,${(fade*.6).toFixed(3)})`,4*sc);
    ring(rx,`rgba(255,255,255,${(fade*.95).toFixed(3)})`,5*sc);
  }
  g.restore();
  // ---- steam: faint wavy wisps rising from the water, gone well before the middle of the screen
  for(let i=water.steam.length-1;i>=0;i--){
    const q=water.steam[i];q.age+=dt;const u=q.age/q.life;if(u>=1){water.steam.splice(i,1);continue}
    const rise=u*H*.2,a=Math.sin(Math.PI*u)*.65*k,p=bgToScreen(q.xi,q.yi);
    const pts=[];for(let n=0;n<=7;n++){const f=n/7;pts.push({x:p.x+Math.sin(f*3.4+q.seed+q.age*.6)*q.sway*sc*(.4+f),y:p.y-rise-f*H*.08})}
    g.strokeStyle=`rgba(255,255,255,${(a*.5).toFixed(3)})`;g.lineWidth=(44+u*18)*sc;wobblyLine(g,pts);   // soft wide body
    g.strokeStyle=`rgba(255,255,255,${a.toFixed(3)})`;g.lineWidth=(20+u*10)*sc;wobblyLine(g,pts);        // brighter core
  }
  g.restore();
}
function render(now){
  ctx.clearRect(0,0,W,H);
  drawWaterLife(now);
  if(['my','reverse'].includes(state.phase)){
    state.balls.filter(b=>b.settled).forEach(b=>drawJiggly(b));
    state.balls.filter(b=>!b.settled).forEach(b=>drawJiggly(b));
  }
  if(state.phase==='duck'){
    for(const b of state.waterBubbles){
      ctx.save();ctx.globalAlpha=clamp(b.alpha,0,1);
      drawJiggly({x:b.x,y:b.y,r:b.r*b.scale,color:b.color,kind:'target',seed:b.seed,baseX:b.baseX});
      ctx.restore();
    }
    drawDuck(ctx,state.duck.x,state.duck.y,duckSize(),state.duck.face,state.duck.bob);
  }
  if(state.phase==='giant'){
    const r=giantRadius();drawBubble({x:W*.5,y:H*.43,r,color:state.selectedColor,kind:'giant'});
    drawGiantSteps();
  }
  if(['soap','soap-vanish','my','reverse','duck','giant','burst','result','message'].includes(state.phase))state.particles.forEach(drawParticle);
  if(state.guideUntil&&!$('gestureGuide').hidden){
      const progress=clamp(1-state.guideUntil/3500,0,1);
    $('guideProgress').style.width=(progress*100).toFixed(1)+'%';
    guidePinchCtx.clearRect(0,0,guidePinchCanvas.width,guidePinchCanvas.height);
    drawDemo(guidePinchCtx,'pinch',now/1000,guidePinchCanvas.width/2,guidePinchCanvas.height*.60,guidePinchCanvas.height*.27);
  }
  if(!demoCanvas.hidden&&!$('messageScreen').hidden&&state.demo){
    demoCtx.clearRect(0,0,demoCanvas.width,demoCanvas.height);
    if(state.demo==='random-reveal')demoCtx.drawImage(bubbleSprite(state.selectedColor),110,35,180,180);
    else drawDemo(demoCtx,state.demo,now/1000,demoCanvas.width/2,demoCanvas.height*.56,demoCanvas.height*.3);
  }
  if(!$('navigationScreen').hidden){
    navDemoCtx.clearRect(0,0,navDemoCanvas.width,navDemoCanvas.height);
    if(state.mode==='mouse')drawMouseClickDemo(navDemoCtx,now/1000);else drawIndexTapDemo(navDemoCtx,now/1000);
  }
}
function animation(now){
  const rawDt=lastFrame?Math.max(0,(now-lastFrame)/1000):0;
  const dt=clamp(rawDt,0,.05);lastFrame=now;
  if(state.camera)detectHand(now);
  smoothHand(dt);
  if(!state.paused)gameVisualSeconds+=dt;
  updateFingertipDots();
  updateHandHover();
  // Navigation sensor uses 250ms index dwell; gameplay sensor exclusively handles pinch actions.
  selectViaIndexDwell(now);
  update(dt,now,rawDt);
  // Expire gesture edges that arrived during transitions/timers.
  if(mouse.pressAt&&now-mouse.pressAt>390)mouse.pressAt=0;
  if(mouse.releaseAt&&now-mouse.releaseAt>390)mouse.releaseAt=0;
  const nextBtn=$('nextStageBtn'),nextOff=!PLAY_PHASES.includes(state.phase)||state.paused||state.rewinding;
  if(nextBtn.disabled!==nextOff)nextBtn.disabled=nextOff; // not while paused, in transitions or on stage cards
  if(handInput.pinchAt&&now-handInput.pinchAt>390)handInput.pinchAt=0;
  if(handInput.releaseAt&&now-handInput.releaseAt>390)handInput.releaseAt=0;
  render(now);requestAnimationFrame(animation);
}
requestAnimationFrame(animation);

/* ---------- BUBBLE-ONLY FINAL RESULT ---------- */
$('goHome').addEventListener('click',()=>{
  showBubbleTransition('다시 놀 준비를 하고 있어요...',replayFromSoap);
});
$('restartAll').addEventListener('click',()=>{
  showBubbleTransition('처음부터 시작하고 있어요...',resetToNavigationGuide);
});
window.addEventListener('pagehide',()=>{stream?.getTracks().forEach(track=>track.stop())});
