let mic;
let fft;
let micLevel = 0;
let audioActive = false;

let handPose;
let video;
let hands = [];

// Square viewport inside the canvas (matches 480px video height)
const VIEW_SIZE = 480;
let viewOffsetX = 0;

// Offscreen persistence layer for controlled mycelium growth & decay
let trailLayer;

// Smoothed hand steering state
let primaryAnchor = { x: VIEW_SIZE / 2, y: VIEW_SIZE / 2, active: false, vx: 0, vy: 0 };
let repulsorAnchor = { x: 0, y: 0, active: false };
let lastHandSeenTime = 0;

// Mic threshold + hysteresis state
const MIC_IGNITE_THRESHOLD = 0.045;
const MIC_DECAY_THRESHOLD = 0.02;
let isLit = false;
let paletteIndex = 0;
let lastPaletteShiftTime = 0;
let pulseWave = 0; // 0..1 outward luminescence wave on sharp peaks

// Curated bioluminescent palettes (HSB: [hue, sat, bri])
const PALETTES = [
  { name: 'teal',    core: [174, 85, 100], vein: [182, 70, 55] },
  { name: 'emerald', core: [148, 82, 100], vein: [158, 68, 52] },
  { name: 'amber',   core: [36, 90, 100],  vein: [24, 78, 58] },
  { name: 'magenta', core: [315, 80, 100], vein: [285, 68, 56] }
];

// Lightweight mycelium tip pool (capped to prevent clutter)
const MAX_TIPS = 42;
let tips = [];

async function setup() {
  const cnv = createCanvas(640, 480);
  viewOffsetX = (width - VIEW_SIZE) * 0.5;

  video = createCapture(VIDEO);
  video.size(640, 480);
  video.hide();

  handPose = await ml5.handPose({ flipped: true });
  handPose.detectStart(video, gotHands);

  cnv.mousePressed(() => {
    userStartAudio();
    audioActive = true;
  });

  angleMode(DEGREES);
  rectMode(CORNER);

  mic = new p5.AudioIn();
  mic.start();
  fft = new p5.FFT(0.8, 64);
  fft.setInput(mic);

  trailLayer = createGraphics(VIEW_SIZE, VIEW_SIZE);
  trailLayer.colorMode(HSB, 360, 100, 100, 100);
  trailLayer.background(0, 0, 5);

  // Single dormant seed node in the center
  tips.push(createTip(VIEW_SIZE * 0.5, VIEW_SIZE * 0.5, -90, 0));
}

function draw() {
  background(4);

  updateAudioState();
  updateHandAnchors();
  updateMycelium();

  // Gentle persistence decay so abandoned trails return to near-black
  trailLayer.noStroke();
  trailLayer.fill(0, 0, 5, 3.2);
  trailLayer.rect(0, 0, VIEW_SIZE, VIEW_SIZE);

  drawSeed();
  drawTips();

  // Composite the square mycelium viewport
  image(trailLayer, viewOffsetX, 0);

  // Subtle square boundary hairline for readability
  noFill();
  stroke(255, 22);
  strokeWeight(1);
  rect(viewOffsetX, 0, VIEW_SIZE, VIEW_SIZE);

  // Minimal hand-aim reticle (no raw webcam feed or full skeleton noise)
  drawSteeringReticle();
}

function gotHands(results) {
  hands = results;
}

function updateAudioState() {
  micLevel = audioActive ? mic.getLevel() : 0;
  const spectrum = audioActive ? fft.analyze() : null;

  // Hysteresis gate prevents strobing around the threshold
  if (!isLit && micLevel > MIC_IGNITE_THRESHOLD) {
    isLit = true;
    pulseWave = 1;
    shiftPaletteIfReady();
  } else if (isLit && micLevel < MIC_DECAY_THRESHOLD) {
    isLit = false;
  }

  // Sharp transient above threshold triggers a color step + pulse
  if (isLit && micLevel > MIC_IGNITE_THRESHOLD * 2.1) {
    pulseWave = max(pulseWave, 0.85);
    shiftPaletteIfReady();
  }

  // Optional subtle high-frequency bias when spectrum is active
  if (spectrum && isLit) {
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
    if (!hand.keypoints || hand.keypoints.length < 10) continue;

    // Average wrist (0) and middle MCP (9) for a steadier steering point than a single fingertip
    const wrist = hand.keypoints[0];
    const mid = hand.keypoints[9];
    const rawX = constrain(((wrist.x + mid.x) * 0.5) - viewOffsetX, 0, VIEW_SIZE);
    const rawY = constrain((wrist.y + mid.y) * 0.5, 0, VIEW_SIZE);

    if (i === 0) {
      foundPrimary = true;
      const dx = rawX - primaryAnchor.x;
      const dy = rawY - primaryAnchor.y;

      // Deadzone suppresses tiny landmark jitter
      if (hypot(dx, dy) > 3) {
        const smooth = 0.18;
        primaryAnchor.vx = lerp(primaryAnchor.vx, dx * smooth, 0.4);
        primaryAnchor.vy = lerp(primaryAnchor.vy, dy * smooth, 0.4);
        primaryAnchor.x = lerp(primaryAnchor.x, rawX, smooth);
        primaryAnchor.y = lerp(primaryAnchor.y, rawY, smooth);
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
  const handSpeed = hypot(primaryAnchor.vx, primaryAnchor.vy);

  // Spawn a guided runner only when a hand is actively steering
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
      // Without hand guidance, outer tips starve and recede
      tip.angle += random(-4, 4);
      tip.life -= 0.012;
    }

    // Second hand gently parts/repels nearby filaments into negative-space channels
    if (repulsorAnchor.active) {
      const d = dist(tip.x, tip.y, repulsorAnchor.x, repulsorAnchor.y);
      if (d < 110) {
        const awayAngle = atan2(tip.y - repulsorAnchor.y, tip.x - repulsorAnchor.x);
        tip.angle += wrapAngle(awayAngle - tip.angle) * 0.16;
      }
    }

    tip.x += cos(tip.angle) * tip.speed;
    tip.y += sin(tip.angle) * tip.speed;

    // Keep tips inside the square
    if (tip.x < 4 || tip.x > VIEW_SIZE - 4 || tip.y < 4 || tip.y > VIEW_SIZE - 4) {
      tip.life -= 0.08;
    }

    // Occasional fork on brisk hand movement
    if (handSpeed > 3.2 && tips.length < MAX_TIPS && random() < 0.025) {
      tips.push(createTip(tip.x, tip.y, tip.angle + random(-35, 35), tip.generation + 1));
    }

    // Draw segment onto persistence layer
    trailLayer.strokeCap(ROUND);
    if (isLit) {
      const [h, s, b] = tip.life > 0.65 ? palette.core : palette.vein;
      const boost = pulseWave * 25;
      trailLayer.stroke(h, s, min(100, b + boost), tip.life * 68);
      trailLayer.strokeWeight(tip.life > 0.65 ? 2.4 : 1.4);
    } else {
      // Monochrome slate below mic threshold
      trailLayer.stroke(0, 0, 48, tip.life * 32);
      trailLayer.strokeWeight(1.2);
    }
    trailLayer.line(prevX, prevY, tip.x, tip.y);

    // Prune dead tips; always preserve the central seed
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
      trailLayer.circle(tip.x, tip.y, 3.2 + pulseWave * 2.5);
    } else {
      trailLayer.fill(0, 0, 62, tip.life * 45);
      trailLayer.circle(tip.x, tip.y, 2);
    }
  }
}

function drawSteeringReticle() {
  if (!primaryAnchor.active) return;

  push();
  translate(viewOffsetX + primaryAnchor.x, primaryAnchor.y);
  noFill();
  stroke(isLit ? color(180, 220, 255, 110) : color(255, 55));
  strokeWeight(1);
  circle(0, 0, 14);
  pop();
}

function wrapAngle(deg) {
  let a = (deg + 180) % 360;
  if (a < 0) a += 360;
  return a - 180;
}