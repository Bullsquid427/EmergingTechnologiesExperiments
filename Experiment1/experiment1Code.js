let mic
let fft
let micLevel
let handPose;
let video;
let hands = [];
 
 
async function setup() {
  createCanvas(640, 480);
  video = createCapture(VIDEO);
  video.size(640, 480);
  video.hide();
  handPose = await ml5.handPose();
  handPose.detectStart(video, gotHands);
   cnv.mousePressed(userStartAudio);
  angleMode(DEGREES)
  rectMode(CORNER)
  mic = new p5.AudioIn();
  mic.start();
  fft = new p5.FFT(0.8,64)
   fft.setInput(mic)
}
 
 
function draw() {
  background(255);
 
 
  // Draw all the tracked hand points
  for (let i = 0; i < hands.length; i++) {
    let hand = hands[i];
    for (let j = 0; j < hand.keypoints.length; j++) {
      let keypoint = hand.keypoints[j];
      fill(0, 255, 0);
      noStroke();
      circle(keypoint.x, keypoint.y, 10);
    }
  }
}
 
 
function gotHands(results) {
  hands = results;
}