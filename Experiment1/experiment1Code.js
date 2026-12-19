let mic;
let fft;
let micLevel = 0;
let audioActive = false;
let audioReady = false;

let handPose;
let handTrackingReady = false;
let video;
let hands = [];

const VIEW_SIZE = 480;
let viewOffsetX = 0;

let trailLayer;

let primaryAnchor = { x: VIEW_SIZE / 2, y: VIEW_SIZE / 2, active: false, vx: 0, vy: 0 };
let repulsorAnchor = { x: 0, y: 0, active: false };
let lastHandSeenTime = 0;

// Lower thresholds for normal speech
const MIC_IGNITE_THRESHOLD = 0.015;
const MIC_DECAY_THRESHOLD = 0.006;
let isLit = false;
let paletteIndex = 0;
let lastPaletteShiftTime = 0;
let pulseWave = 0;

const PALETTES = [
  { name: 'teal',    core: [174, 85, 100], vein: [182, 70, 55] },
  { name: 'emerald', core: [148, 82, 100], vein: [158, 68, 52] },
  { name: 'amber',   core: [36, 90, 100],  vein: [24, 78, 58] },
  { name: 'magenta', core: [315, 80, 100], vein: [285, 68, 56] }
];

const MAX_TIPS = 42;
let tips = [];

async function setup() {
  const cnv = createCanvas(640, 480);
  viewOffsetX = (width - VIEW_SIZE) * 0.5;

  angleMode(DEGREES);
  rectMode(CORNER);

  trailLayer = createGraphics(VIEW_SIZE, VIEW_SIZE);
  trailLayer.colorMode(HSB, 360, 100, 100, 100);
  trailLayer.background(0, 0, 5);

  tips.push(createTip(VIEW_SIZE * 0.5, VIEW_SIZE * 0.5, -90, 0));

  cnv.mousePressed(async () => {
    await initAudio();
  });

  await initHandPose();
}

async function initAudio() {
  if (audioReady) return;
  try {
    await userStartAudio();
    mic = new p5.AudioIn();
    await new Promise((resolve) => {
      mic.start(
        () => resolve(),
        () => resolve()
      );
    });
    fft = new p5.FFT(0.8, 64);
    fft.setInput(mic);
    audioActive = true;
    audioReady = true;
  } catch (err) {
    console.warn('Audio init failed:', err);
  }
}

async function initHandPose() {
  try {
    if (typeof ml5 !== 'undefined' && typeof ml5.setBackend === 'function') {
      try {
        await ml5.setBackend('webgl');
      } catch (_) {
        // Ignore if backend setter is unavailable in this build
      }
    }

    video = createCapture(VIDEO, { flipped: true });
    video.size(640, 480);
    video.hide();

    handPose = await ml5.handPose({ flipped: true });
    handPose.detectStart(video, gotHands);
    handTrackingReady = true;
  } catch (err) {
    console.warn('HandPose init failed (running visual without tracking):', err);
    handTrackingReady = false;
  }
}

function draw() {
  background(4);

  updateAudioState();
  if (handTrackingReady) {
    updateHandAnchors();
  }
  updateMycelium();

  trailLayer.noStroke();
  trailLayer.fill(0, 0, 5, 3.2);
  trailLayer.rect(0, 0, VIEW_SIZE, VIEW_SIZE);

  drawSeed();
  drawTips();

  image(trailLayer, viewOffsetX, 0);

  noFill();
  stroke(255, 22);
  strokeWeight(1);
  rect(viewOffsetX, 0, VIEW_SIZE, VIEW_SIZE);

  if (!audioReady) {
    noStroke();
    fill(255, 110);
    textSize(12);
    textAlign(CENTER, CENTER);
    text('Click canvas to enable mic', viewOffsetX + VIEW_SIZE * 0.5, height - 18);
  }

  drawSteeringReticle();
}

function gotHands(results) {
  hands = results || [];
}

function updateAudioState() {
  if (!audioActive || !mic || !fft) {
    micLevel = 0;
    isLit = false;
    pulseWave = max(0, pulseWave - 0.025);
    return;
  }

  let spectrum = null;
  try {
    micLevel = mic.getLevel() || 0;
    spectrum = fft.analyze();
  } catch (_) {
    micLevel = 0;
  }

 if (isLit && micLevel > MIC_IGNITE_THRESHOLD * 1.8) {
  pulseWave = max(pulseWave, 0.85);
  shiftPaletteIfReady();
  } else if (isLit && micLevel < MIC_DECAY_THRESHOLD) {
    isLit = false;
  }

  if (isLit && micLevel > MIC_IGNITE_THRESHOLD * 2.1) {
    pulseWave = max(pulseWave, 0.85);
    shiftPaletteIfReady();
  }

  if (Array.isArray(spectrum) && spectrum.length >= 64 && isLit) {
    let highs = 0;
    for (let i = 32; i < spectrum.length; i++) highs += spectrum[i];
    const highRatio = highs / (32 * 255);
    if (highRatio > 0.45) {
      pulseWave = max(pulseWave, 0.45);
    }
  }

  pulseWave = max(0, pulseWave - 0.025);
}

function shiftPaletteIfReady() {
  const now = millis();
  if (now - lastPaletteShiftTime > 900) {
    paletteIndex = (paletteIndex + 1) % PALETTES.length;
    lastPaletteShiftTime = now;
  }
}

function updateHandAnchors() {
  const now = millis();
  let foundPrimary = false;
  let foundSecondary = false;

  for (let i = 0; i < hands.length; i++) {
    const hand = hands[i];
    if (!hand || !hand.keypoints || hand.keypoints.length < 10) continue;

    const wrist = hand.keypoints[0];
    const mid = hand.keypoints[9];
    const rawX = constrain(((wrist.x + mid.x) * 0.5) - viewOffsetX, 0, VIEW_SIZE);
    const rawY = constrain((wrist.y + mid.y) * 0.5, 0, VIEW_SIZE);

    if (i === 0) {
      foundPrimary = true;
      const dx = rawX - primaryAnchor.x;
      const dy = rawY - primaryAnchor.y;

      if (Math.hypot(dx, dy) > 3) {
        const handLerp = 0.18;
        primaryAnchor.vx = lerp(primaryAnchor.vx, dx * handLerp, 0.4);
        primaryAnchor.vy = lerp(primaryAnchor.vy, dy * handLerp, 0.4);
        primaryAnchor.x = lerp(primaryAnchor.x, rawX, handLerp);
        primaryAnchor.y = lerp(primaryAnchor.y, rawY, handLerp);
      }
      primaryAnchor.active = true;
      lastHandSeenTime = now;
    } else if (i === 1) {
      foundSecondary = true;
      repulsorAnchor.x = lerp(repulsorAnchor.x || rawX, rawX, 0.2);
      repulsorAnchor.y = lerp(repulsorAnchor.y || rawY, rawY, 0.2);
      repulsorAnchor.active = true;
    }
  }

  if (!foundPrimary && now - lastHandSeenTime > 1200) {
    primaryAnchor.active = false;
  }
  if (!foundSecondary) {
    repulsorAnchor.active = false;
  }
}

function createTip(x, y, angle, generation) {
  return {
    x,
    y,
    angle,
    generation,
    life: 1.0,
    speed: random(1.1, 2.0)
  };
}

function updateMycelium() {
  const palette = PALETTES[paletteIndex];
  const handSpeed = Math.hypot(primaryAnchor.vx, primaryAnchor.vy);

  if (primaryAnchor.active && tips.length < MAX_TIPS && frameCount % 6 === 0) {
    const aimAngle = atan2(primaryAnchor.vy, primaryAnchor.vx);
    const spawnAngle = handSpeed > 0.4 ? aimAngle + random(-28, 28) : random(360);
    tips.push(createTip(primaryAnchor.x, primaryAnchor.y, spawnAngle, 1));
  }

  for (let i = tips.length - 1; i >= 0; i--) {
    const tip = tips[i];
    const prevX = tip.x;
    const prevY = tip.y;

    if (primaryAnchor.active) {
      const toHandAngle = atan2(primaryAnchor.y - tip.y, primaryAnchor.x - tip.x);
      const diff = wrapAngle(toHandAngle - tip.angle);
      tip.angle += diff * 0.08 + random(-6, 6);
      tip.life = min(1.0, tip.life + 0.015);
    } else {
      tip.angle += random(-4, 4);
      tip.life -= 0.012;
    }

    if (repulsorAnchor.active) {
      const d = dist(tip.x, tip.y, repulsorAnchor.x, repulsorAnchor.y);
      if (d < 110) {
        const awayAngle = atan2(tip.y - repulsorAnchor.y, tip.x - repulsorAnchor.x);
        tip.angle += wrapAngle(awayAngle - tip.angle) * 0.16;
      }
    }

    tip.x += cos(tip.angle) * tip.speed;
    tip.y += sin(tip.angle) * tip.speed;

    if (tip.x < 4 || tip.x > VIEW_SIZE - 4 || tip.y < 4 || tip.y > VIEW_SIZE - 4) {
      tip.life -= 0.08;
    }

    if (handSpeed > 3.2 && tips.length < MAX_TIPS && random() < 0.025) {
      tips.push(createTip(tip.x, tip.y, tip.angle + random(-35, 35), tip.generation + 1));
    }

    trailLayer.strokeCap(ROUND);
    if (isLit) {
      const [h, s, b] = tip.life > 0.65 ? palette.core : palette.vein;
      const boost = pulseWave * 25;
      trailLayer.stroke(h, s, min(100, b + boost), tip.life * 68);
      trailLayer.strokeWeight(tip.life > 0.65 ? 2.4 : 1.4);
    } else {
      trailLayer.stroke(0, 0, 48, tip.life * 32);
      trailLayer.strokeWeight(1.2);
    }
    trailLayer.line(prevX, prevY, tip.x, tip.y);

    if (tip.life <= 0.05 && tips.length > 1) {
      tips.splice(i, 1);
    }
  }
}

function drawSeed() {
  const palette = PALETTES[paletteIndex];
  const cx = VIEW_SIZE * 0.5;
  const cy = VIEW_SIZE * 0.5;

  trailLayer.noStroke();
  if (isLit) {
    trailLayer.fill(palette.core[0], palette.core[1] * 0.7, 90, 45 + pulseWave * 40);
    trailLayer.circle(cx, cy, 8 + pulseWave * 10);
  } else {
    trailLayer.fill(0, 0, 32, 40);
    trailLayer.circle(cx, cy, 5);
  }
}

function drawTips() {
  const palette = PALETTES[paletteIndex];
  for (const tip of tips) {
    trailLayer.noStroke();
    if (isLit) {
      trailLayer.fill(palette.core[0], palette.core[1], 100, tip.life * 85);
      const r = (9 + tip.life * 6) + pulseWave * 6;
      trailLayer.circle(tip.x, tip.y, r);
    } else {
      trailLayer.fill(0, 0, 62, tip.life * 45);
      trailLayer.circle(tip.x, tip.y, 6 + tip.life * 3);
    }
  }
}

// Optional: slightly larger steering reticle on the main canvas
function drawSteeringReticle() {
  if (!primaryAnchor.active) return;

  push();
  translate(viewOffsetX + primaryAnchor.x, primaryAnchor.y);
  noFill();
  stroke(isLit ? color(180, 220, 255, 110) : color(255, 55));
  strokeWeight(1.5);
  circle(0, 0, 28);
  pop();
}

function wrapAngle(deg) {
  let a = (deg + 180) % 360;
  if (a < 0) a += 360;
  return a - 180;
}