'use strict';

const video = document.getElementById('story');
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const startButton = document.getElementById('start');
const retryButton = document.getElementById('retry');
const cover = document.getElementById('cover');
const launchEffect = document.getElementById('launch-effect');
const coverMusicButton = document.getElementById('cover-music');
const gearButton = document.getElementById('drag-gear');
const targets = document.getElementById('targets');
const status = document.getElementById('status');
const chapterHelp = document.getElementById('chapter-help');
const chapterHelpText = document.getElementById('chapter-help-text');
const navigationButtons = navigationPages.map(page => document.getElementById(`nav-${page.id}`));
const W = canvas.width;
const H = canvas.height;
const keys = new Set();
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const mix = (a, b, fraction) => a + (b - a) * fraction;
const floor = 830;
const rainCatchTop = 718;
const rainCatchBottom = 789;
const drumImpactDelay = .30;
const swallowDuration = .24;
const drumVolume = .92;
const lightsToPass = 3;
let sprites = [];
let audioContext;
let instrumentGain;
let drumHit;
let drumMarks = [];
const drumSources = new Set();
let activeScene = null;
let sceneIndex = 0;
let sceneItems = [];
let player = {x: W / 2, y: floor};
let destination = player;
let particles = [];
let phase = 'cover';
let lastDrumAt = -Infinity;
let lastFrame = 0;
let movementPointer = null;
let equipmentFrames = [];
let nextEquipment = 0;
let equipment = null;
let launchTimer = null;
let currentNavigation = null;
const chapterLabels = new Map();

function collectedCount() {
  return sceneItems.filter(item => item.collected).length;
}

function statusMessage(message) {
  status.textContent = message;
}

function updateChapterHelp(time) {
  const card = chapterCards[sceneIndex];
  const show = phase === 'story' && !activeScene && !equipment
    && card && time >= card.start && time < card.end;
  chapterHelp.hidden = !show;
  if (!show) return;
  if (chapterHelpText.textContent !== card.text) chapterHelpText.textContent = card.text;
  if (!chapterLabels.has(card)) chapterLabels.set(card, createChapterLabel(card.text));
  paintChapterLabel(ctx, chapterLabels.get(card), card, time, W, H);
}

function createDrumHit(context) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(rate * .34), rate);
  const samples = buffer.getChannelData(0);
  let peak = 0;
  let mallet = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const attack = Math.min(1, t / .003);
    const tail = Math.min(1, (.34 - t) / .018);
    const phase = 2 * Math.PI * (76*t + 67*.035*(1 - Math.exp(-t / .035)));
    const body = Math.sin(phase) * Math.exp(-t / .083);
    const skin = .39 * Math.sin(2 * Math.PI * 190*t) * Math.exp(-t / .051);
    const rim = .23 * Math.sin(2 * Math.PI * 428*t) * Math.exp(-t / .022);
    mallet += ((Math.random() * 2 - 1) - mallet) * .21;
    const knock = .42 * mallet * Math.exp(-t / .016);
    samples[i] = attack * tail * (body + skin + rim + knock);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  const normalization = .82 / peak;
  for (let i = 0; i < samples.length; i++) samples[i] *= normalization;
  return buffer;
}

function setupAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  if (!audioContext) {
    audioContext = new Audio();
    drumHit = createDrumHit(audioContext);
    instrumentGain = audioContext.createGain();
    instrumentGain.gain.value = drumVolume;
    const limiter = audioContext.createDynamicsCompressor();
    limiter.threshold.value = -5;
    limiter.knee.value = 6;
    limiter.ratio.value = 7;
    limiter.attack.value = .004;
    limiter.release.value = .11;
    instrumentGain.connect(limiter).connect(audioContext.destination);
  }
  audioContext.resume().catch(() => {});
}

function strike(delay) {
  if (audioContext?.state !== 'running') return;
  const source = audioContext.createBufferSource();
  source.buffer = drumHit;
  source.connect(instrumentGain);
  drumSources.add(source);
  source.onended = () => drumSources.delete(source);
  source.start(audioContext.currentTime + delay / video.playbackRate);
  drumMarks.push(video.currentTime + delay);
}

function makeRoomForDrum(time) {
  if (!drumMarks.length && video.volume === 1) return;
  drumMarks = drumMarks.filter(at => time - at < .30);
  let accent = 0;
  for (const at of drumMarks) {
    const elapsed = time - at;
    const envelope = Math.max(0, Math.min((elapsed + .065) / .065, (.30 - elapsed) / .23, 1));
    accent = Math.max(accent, envelope);
  }
  video.volume = 1 - .42 * accent;
}

function allowCoverMusic() {
  if (phase !== 'cover') return;
  video.play().then(() => {
    coverMusicButton.hidden = true;
  }).catch(() => {
    if (phase === 'cover') coverMusicButton.hidden = false;
  });
}

function play() {
  if (instrumentGain) instrumentGain.gain.value = drumVolume;
  video.play().catch(error => {
    if (error.name !== 'AbortError') {
      phase = 'failed';
      statusMessage('视频未能播放，点击重试');
      retryButton.hidden = false;
    }
  });
}

function pause() {
  video.pause();
  if (instrumentGain) instrumentGain.gain.value = 0;
}

function start() {
  if (!sprites.length || phase !== 'cover') return;
  setupAudio();
  phase = 'launching';
  startButton.hidden = true;
  retryButton.hidden = true;
  coverMusicButton.hidden = true;
  cover.classList.add('launching');
  launchEffect.classList.add('active');
  video.play().catch(() => {});
  launchTimer = window.setTimeout(() => {
    launchTimer = null;
    if (phase !== 'launching') return;
    cover.hidden = true;
    launchEffect.classList.remove('active');
    playOpening();
  }, 590);
}

function updateNavigation(time) {
  const page = phase === 'cover' || phase === 'launching'
    ? navigationPages[0]
    : navigationPages.findLast(item => item.id !== 'home' && time >= item.at) || navigationPages[1];
  if (currentNavigation === page.id) return;
  currentNavigation = page.id;
  navigationButtons.forEach((button, index) => {
    if (navigationPages[index] === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function navigateTo(page) {
  if (page.id !== 'home' && !sprites.length) return;
  setupAudio();
  pause();
  if (launchTimer !== null) window.clearTimeout(launchTimer);
  launchTimer = null;
  for (const source of drumSources) source.stop();
  drumSources.clear();
  clearScene();
  keys.clear();
  if (movementPointer !== null && canvas.hasPointerCapture(movementPointer)) canvas.releasePointerCapture(movementPointer);
  if (equipment?.pointer != null && gearButton.hasPointerCapture(equipment.pointer)) gearButton.releasePointerCapture(equipment.pointer);
  movementPointer = null;
  equipment = null;
  nextEquipment = page.equipment;
  sceneIndex = page.scene;
  lastDrumAt = -Infinity;
  gearButton.hidden = true;
  retryButton.hidden = true;
  retryButton.setAttribute('aria-label', '重试本幕');
  chapterHelp.hidden = true;
  coverMusicButton.hidden = true;
  cover.classList.remove('launching');
  launchEffect.classList.remove('active');
  const home = page.id === 'home';
  cover.hidden = !home;
  startButton.hidden = !home;
  phase = home ? 'cover' : 'story';
  video.currentTime = page.at;
  ctx.clearRect(0, 0, W, H);
  statusMessage(page.name);
  updateNavigation(page.at);
  if (home) allowCoverMusic();
  else play();
}

function playOpening() {
  clearScene();
  equipment = null;
  nextEquipment = 0;
  gearButton.hidden = true;
  sceneIndex = 0;
  phase = 'story';
  if (video.currentTime < openingAt || video.currentTime > openingAt + .7) {
    video.currentTime = openingAt;
  }
  play();
}

function enterScene(scene) {
  activeScene = scene;
  sceneItems = scene.items.map(item => ({...item, collected: false, missed: false, button: null}));
  player = {x: scene.entry[0] * W, y: scene.entry[1] * H};
  destination = {...player};
  lastDrumAt = -Infinity;
  particles = [];
  drumMarks = [];
  video.volume = 1;
  statusMessage(scene.instructions);
}

function clearScene() {
  targets.replaceChildren();
  activeScene = null;
  sceneItems = [];
  particles = [];
  drumMarks = [];
  video.volume = 1;
}

function fail(at) {
  phase = 'failed';
  pause();
  if (at !== undefined) video.currentTime = Math.max(activeScene.start, at - .06);
  retryButton.hidden = false;
  retryButton.setAttribute('aria-label', '重试本幕');
  statusMessage('本幕愿力不足，点击重试本幕');
}

function retry() {
  setupAudio();
  retryButton.hidden = true;
  retryButton.setAttribute('aria-label', '重试本幕');
  if (!activeScene) {
    if (!equipment?.worn) {
      playOpening();
      return;
    }
    phase = 'story';
  } else {
    const scene = activeScene;
    clearScene();
    enterScene(scene);
    phase = 'story';
    video.currentTime = scene.start;
  }
  play();
}

function collect(item, x, y) {
  if (!activeScene || item.collected || item.missed || !sceneItems.includes(item)) return;
  item.collected = true;
  item.button?.remove();
  item.button = null;
  const eating = activeScene.kind === 'harvest';
  strike(eating ? swallowDuration : drumImpactDelay);
  if (eating) {
    item.eatenAt = video.currentTime;
  } else {
    lastDrumAt = video.currentTime;
    for (let i = 0; i < 15; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 130;
      particles.push({x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .65});
    }
  }
  statusMessage(`已收集 ${collectedCount()} 个光点`);
}

function trackedPosition(points, time) {
  const nextIndex = points.findIndex(([at]) => at >= time);
  if (nextIndex < 0) return points.at(-1).slice(1);
  if (nextIndex === 0) return points[0].slice(1);
  const [before, x0, y0] = points[nextIndex - 1];
  const [after, x1, y1] = points[nextIndex];
  const progress = (time - before) / (after - before);
  return [mix(x0, x1, progress), mix(y0, y1, progress)];
}

function movePlayer(dt) {
  if (activeScene.kind === 'war') return;
  const horizontal = +(keys.has('ArrowRight') || keys.has('KeyD')) - +(keys.has('ArrowLeft') || keys.has('KeyA'));
  const vertical = activeScene.kind === 'harvest'
    ? +(keys.has('ArrowDown') || keys.has('KeyS')) - +(keys.has('ArrowUp') || keys.has('KeyW'))
    : 0;
  const limits = activeScene.kind === 'harvest' ? activeScene.bounds : [0.045, floor / H, .955, floor / H];
  if (horizontal || vertical) {
    const norm = Math.hypot(horizontal, vertical);
    player.x += horizontal / norm * 810 * dt;
    player.y += vertical / norm * 610 * dt;
  } else {
    const dx = destination.x - player.x;
    const dy = destination.y - player.y;
    const distance = Math.hypot(dx, dy);
    const progress = distance === 0 ? 0 : Math.min(1, 1070 * dt / distance);
    player.x += dx * progress;
    player.y += dy * progress;
  }
  player.x = clamp(player.x, limits[0] * W, limits[2] * W);
  player.y = clamp(player.y, limits[1] * H, limits[3] * H);
  if (horizontal || vertical) destination = {...player};
}

function visible(item, time) {
  return !item.collected && !item.missed
    && time >= item.at && time <= (item.until ?? Infinity);
}

function position(item, time) {
  if (activeScene.kind === 'war') {
    const [x, y] = trackedPosition(item.points, time);
    return [x * W, y * H];
  }
  if (activeScene.kind === 'rain') return [item.x * W, -26 + (time - item.at) * 306];
  return [item.x * W, item.y * H];
}

function setWarTarget(item, x, y) {
  if (!item.button) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'target';
    button.setAttribute('aria-label', `收集士兵愿力 ${sceneItems.indexOf(item) + 1}`);
    button.addEventListener('click', () => {
      if (phase !== 'story' || video.paused || video.seeking || activeScene?.kind !== 'war') return;
      const t = video.currentTime;
      if (visible(item, t)) collect(item, ...position(item, t));
    });
    item.button = button;
    targets.append(button);
  }
  item.button.style.left = `${x / W * 100}%`;
  item.button.style.top = `${y / H * 100}%`;
  const hit = Math.max(matchMedia('(pointer: coarse)').matches ? 44 : 28, canvas.clientWidth * .034);
  item.button.style.width = item.button.style.height = `${hit}px`;
}

function waitForEquipment(scene) {
  pause();
  phase = 'equip';
  video.currentTime = scene.pauseAt;
  const [x, y, w, h] = scene.cutout;
  equipment = {
    scene, images: equipmentFrames[nextEquipment], x, y,
    pointer: null, keyboard: false, worn: false,
  };
  gearButton.hidden = false;
  gearButton.style.width = w / W * 100 + '%';
  gearButton.style.height = h / H * 100 + '%';
  gearButton.setAttribute('aria-label', `拖动${scene.name}到小怪兽${scene.area}`);
  placeGear(x, y);
  statusMessage(`将${scene.name}拖到小怪兽${scene.area}，装好后继续`);
}

function placeGear(x, y) {
  const [, , w, h] = equipment.scene.cutout;
  equipment.x = clamp(x, -w * .25, W - w * .75);
  equipment.y = clamp(y, -h * .25, H - h * .75);
  gearButton.style.left = equipment.x / W * 100 + '%';
  gearButton.style.top = equipment.y / H * 100 + '%';
}

function gearPointer(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) / bounds.width * W,
    y: (event.clientY - bounds.top) / bounds.height * H,
  };
}

function insideGearTarget(x, y) {
  const [cx, cy, rx, ry] = equipment.scene.target;
  return Math.hypot((x - cx) / rx, (y - cy) / ry) <= 1;
}

function gearIsAligned() {
  const [, , w, h] = equipment.scene.cutout;
  return insideGearTarget(equipment.x + w / 2, equipment.y + h / 2);
}

function returnGear() {
  const [x, y] = equipment.scene.cutout;
  equipment.pointer = null;
  equipment.keyboard = false;
  placeGear(x, y);
}

function finishGear(pointer) {
  const landed = gearIsAligned() || (pointer && insideGearTarget(pointer.x, pointer.y));
  if (!landed) {
    returnGear();
    statusMessage('再拖一次，将装备放到发光位置');
    return;
  }
  equipment.worn = true;
  equipment.wornAt = performance.now();
  equipment.pointer = null;
  equipment.keyboard = false;
  gearButton.hidden = true;
  nextEquipment++;
  phase = 'story';
  statusMessage(`${equipment.scene.name}已装好`);
  play();
}

gearButton.addEventListener('pointerdown', event => {
  if (phase !== 'equip' || equipment.pointer !== null || event.button !== 0) return;
  const cursor = gearPointer(event);
  equipment.pointer = event.pointerId;
  equipment.offset = {x: cursor.x - equipment.x, y: cursor.y - equipment.y};
  gearButton.setPointerCapture(event.pointerId);
});
gearButton.addEventListener('pointermove', event => {
  if (phase !== 'equip' || equipment.pointer !== event.pointerId) return;
  const cursor = gearPointer(event);
  placeGear(cursor.x - equipment.offset.x, cursor.y - equipment.offset.y);
});
gearButton.addEventListener('pointerup', event => {
  if (phase !== 'equip' || equipment.pointer !== event.pointerId) return;
  const cursor = gearPointer(event);
  placeGear(cursor.x - equipment.offset.x, cursor.y - equipment.offset.y);
  finishGear(cursor);
});
gearButton.addEventListener('lostpointercapture', event => {
  if (phase === 'equip' && equipment.pointer === event.pointerId) returnGear();
});
gearButton.addEventListener('keydown', event => {
  if (phase !== 'equip') return;
  const direction = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]}[event.code];
  if (direction) {
    event.preventDefault();
    event.stopPropagation();
    equipment.keyboard = true;
    placeGear(equipment.x + direction[0] * 28, equipment.y + direction[1] * 28);
  } else if (event.code === 'Escape') {
    returnGear();
  }
});
gearButton.addEventListener('click', event => {
  if (phase !== 'equip' || event.detail !== 0) return;
  if (equipment.keyboard) finishGear();
  else {
    equipment.keyboard = true;
    statusMessage('用方向键移动装备，按回车放下');
  }
});

function paintEquipment(now) {
  const {scene, images, x, y, worn} = equipment;
  const [cx, cy, rx, ry] = scene.target;
  if (worn) {
    // The audio keeps its original timing while the automatic dressing frames are covered.
    ctx.drawImage(images.worn, 0, 0);
    const pulse = Math.max(0, 1 - (now - equipment.wornAt) / 620);
    if (pulse) {
      const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 225);
      glow.addColorStop(0, `rgba(255,208,105,${pulse * .60})`);
      glow.addColorStop(1, '#ffad3600');
      ctx.fillStyle = glow;
      ctx.fillRect(cx-225, cy-225, 450, 450);
    }
    return;
  }

  const [sx, sy, w, h] = scene.cutout;
  ctx.drawImage(images.ready, 0, 0);
  ctx.save();
  if (x !== sx || y !== sy) {
    ctx.fillStyle = '#000';
    ctx.fillRect(sx, sy, w, h);
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(images.ready, sx, sy, w, h, x, y, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  const dragging = equipment.pointer !== null || equipment.keyboard;
  const inTarget = gearIsAligned();
  const shimmer = .5 + .5 * Math.sin(now / 360);
  ctx.strokeStyle = `rgba(255,220,149,${inTarget ? .94 : dragging ? .70 : .25 + .16 * shimmer})`;
  ctx.lineWidth = inTarget ? 3 : 2;
  ctx.shadowColor = '#ed9a36';
  ctx.shadowBlur = inTarget ? 18 : 8;
  ctx.setLineDash(inTarget ? [] : [8, 11]);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (!dragging) {
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(255,203,112,${.32 + .34 * shimmer})`;
    const grip = sy + h + 13;
    ctx.beginPath();
    ctx.moveTo(sx + w / 2 - 23, grip);
    ctx.lineTo(sx + w / 2 + 23, grip);
    ctx.stroke();
  }
  ctx.restore();
}

function step(time, dt) {
  if (equipment) {
    if (time < equipment.scene.releaseAt) return;
    equipment = null;
  }
  const pending = equipmentScenes[nextEquipment];
  if (pending && sceneIndex === pending.afterScene && time >= pending.pauseAt) {
    waitForEquipment(pending);
    return;
  }
  if (!activeScene && scenes[sceneIndex] && time >= scenes[sceneIndex].start) {
    enterScene(scenes[sceneIndex]);
  }
  if (!activeScene) return;

  if (time >= activeScene.end) {
    if (collectedCount() < lightsToPass) {
      fail(activeScene.end);
      return;
    }
    clearScene();
    sceneIndex++;
    return;
  }

  movePlayer(dt);
  for (const item of sceneItems) {
    if (!visible(item, time)) {
      if (item.button) {
        item.button.remove();
        item.button = null;
      }
      continue;
    }

    const [x, y] = position(item, time);
    if (activeScene.kind === 'war') {
      setWarTarget(item, x, y);
    } else if (activeScene.kind === 'rain') {
      if (y > rainCatchBottom) {
        item.missed = true;
        continue;
      }
      if (y >= rainCatchTop && Math.abs(x - player.x) < 65) collect(item, x, y);
    } else if (Math.hypot(x - player.x, y - player.y) < 47) {
      collect(item, x, y);
    }
  }

  updateParticles(dt);
}

function updateParticles(dt) {
  for (const p of particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 85 * dt;
    p.life -= dt;
  }
  particles = particles.filter(p => p.life > 0);
}

function playerHeight() {
  return activeScene.kind === 'harvest'
    ? mix(76, 110, clamp((player.y / H - .42) / .50, 0, 1))
    : 110;
}

function paintPlayer(time) {
  const form = sprites[sceneIndex];
  if (!form) return;
  const elapsed = (time - lastDrumAt) * 1.25;
  const frame = form.frames.find(f => elapsed >= 0 && elapsed < f.end) ?? form.frames[0];
  const [sx, sy, sw, sh] = form.crop;
  const height = playerHeight();
  const width = height * sw / sh;
  const charge = (sceneIndex + collectedCount() / sceneItems.length) / scenes.length;
  ctx.save();
  ctx.fillStyle = '#08030268';
  ctx.beginPath();
  ctx.ellipse(player.x, player.y + 2, width * .43, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = `rgba(255,167,60,${.70 + charge * .28})`;
  ctx.shadowBlur = 17 + charge * 24;
  ctx.filter = `brightness(${1.32 + charge * .65})`;
  ctx.drawImage(frame.image, sx, sy, sw, sh, player.x - width / 2, player.y - height, width, height);
  ctx.restore();
}

function paintLight(x, y, time, kind) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 6 + x * .05);
  const radius = kind === 'war' ? 25 + 5 * pulse : 22 + 4 * pulse;
  ctx.save();
  if (kind === 'rain') {
    const trail = ctx.createLinearGradient(x, y - 53, x, y);
    trail.addColorStop(0, '#ffc75400');
    trail.addColorStop(1, '#ffd780cc');
    ctx.fillStyle = trail;
    ctx.fillRect(x - 1.8, y - 53, 3.6, 50);
  }
  const glow = ctx.createRadialGradient(x, y, 1, x, y, radius);
  glow.addColorStop(0, '#fff2c7');
  glow.addColorStop(.22, '#ffe29e');
  glow.addColorStop(.43, '#ffb849a8');
  glow.addColorStop(1, '#ffaa4300');
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  if (kind === 'war' || kind === 'harvest') {
    ctx.strokeStyle = `rgba(255,220,147,${.38 + .29 * pulse})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 12 + pulse * 5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function render(time, now) {
  ctx.clearRect(0, 0, W, H);
  if (equipment) {
    paintEquipment(now);
    return;
  }
  if (!activeScene) return;
  const drawItems = sceneItems.filter(item => visible(item, time));
  if (activeScene.kind === 'harvest') {
    drawItems.sort((a, b) => a.y - b.y);
    for (const item of drawItems) {
      if (item.y * H < player.y) paintLight(...position(item, time), time, activeScene.kind);
    }
  }
  paintPlayer(time);
  for (const item of drawItems) {
    if (activeScene.kind !== 'harvest' || item.y * H >= player.y) {
      paintLight(...position(item, time), time, activeScene.kind);
    }
  }
  if (activeScene.kind === 'harvest') {
    for (const item of sceneItems) {
      const elapsed = time - item.eatenAt;
      if (!(elapsed >= 0 && elapsed < swallowDuration)) continue;
      const progress = elapsed / swallowDuration;
      ctx.save();
      ctx.translate(mix(item.x * W, player.x, progress), mix(item.y * H, player.y - playerHeight() * .48, progress));
      ctx.scale(1 - progress * .92, 1 - progress * .92);
      paintLight(0, 0, time, 'harvest');
      ctx.restore();
    }
  }
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / .65, 0, 1);
    ctx.fillStyle = '#ffe19b';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function frame(now) {
  const dt = Math.min(.045, (now - (lastFrame || now)) / 1000);
  lastFrame = now;
  const time = video.currentTime;
  if (!video.paused && !video.seeking) {
    if (phase === 'cover' && time >= openingAt) video.currentTime = 0;
    if (phase === 'story') {
      step(time, dt);
    }
  }
  if (phase === 'story' && !video.paused) makeRoomForDrum(video.currentTime);
  render(video.currentTime, now);
  updateChapterHelp(video.currentTime);
  updateNavigation(video.currentTime);
  requestAnimationFrame(frame);
}

function moveTo(event) {
  if (phase !== 'story' || video.paused || !activeScene || activeScene.kind === 'war') return;
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  const area = activeScene.kind === 'harvest' ? activeScene.bounds : [.045, floor / H, .955, floor / H];
  destination = {x: clamp(x, area[0], area[2]) * W, y: clamp(y, area[1], area[3]) * H};
}

canvas.addEventListener('pointerdown', event => {
  movementPointer = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
  moveTo(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === movementPointer || (activeScene?.kind === 'rain' && event.pointerType === 'mouse')) moveTo(event);
});
canvas.addEventListener('lostpointercapture', () => { movementPointer = null; });

const movementKeys = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyW','KeyA','KeyS','KeyD']);
window.addEventListener('keydown', event => {
  if (movementKeys.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (event.code !== 'Space' || event.repeat || event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  if (phase === 'cover') start();
  else if (phase === 'failed') retry();
  else if (phase === 'equip' || phase === 'launching') return;
  else if (video.paused) { setupAudio(); play(); }
  else pause();
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => {
  keys.clear();
  if (phase === 'story') pause();
});
video.addEventListener('ended', () => {
  navigateTo(navigationPages[0]);
});
video.addEventListener('error', () => {
  if (phase !== 'cover') {
    gearButton.hidden = true;
    if (equipment && !equipment.worn) equipment = null;
    fail();
  }
  statusMessage('视频未能加载，请检查游戏文件是否完整');
});
startButton.addEventListener('click', start);
coverMusicButton.addEventListener('click', allowCoverMusic);
retryButton.addEventListener('click', retry);
navigationButtons.forEach((button, index) => {
  button.addEventListener('click', () => navigateTo(navigationPages[index]));
});

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(src));
    image.src = src;
  });
}

async function loadAssets() {
  [sprites, equipmentFrames] = await Promise.all([
    Promise.all(drumSprites.map(async config => {
      let end = 0;
      const frames = await Promise.all(config.frames.map(({src, duration}) => {
        const frameEnd = end += duration / 1000;
        return loadImage(src).then(image => ({image, end: frameEnd}));
      }));
      return {crop: config.crop, frames};
    })),
    Promise.all(equipmentScenes.map(async ({id}) => {
      const [ready, worn] = await Promise.all(
        ['ready','worn'].map(state => loadImage(`assets/equipment/${id}-${state}.png`))
      );
      return {ready, worn};
    }))
  ]);
  startButton.disabled = false;
  navigationButtons.forEach(button => { button.disabled = false; });
}

loadAssets().catch(error => {
  statusMessage('游戏素材未能加载，请解压完整文件夹');
  console.error(error);
});
requestAnimationFrame(frame);
allowCoverMusic();
