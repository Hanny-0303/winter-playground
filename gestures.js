const CLOSE = .31;
const OPEN = .44;
const MAX_GAP = 160;

const clamp = (value) => Math.max(0, Math.min(1, value));
export const mapIndex = (point) => ({ x: clamp((.94 - point.x) / .88), y: clamp((point.y - .08) / .84) });
const distance = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

export class PinchGesture {
  constructor({ begin, extend, end }) {
    this.begin = begin;
    this.extend = extend;
    this.end = end;
    this.clear();
  }

  clear() {
    if (this.drawing) this.end();
    this.drawing = false;
    this.armed = false;
    this.closeSince = null;
    this.previous = null;
    this.smoothed = null;
    this.lastTime = -Infinity;
  }

  accept(hand, time, aspect) {
    if (!hand || time - this.lastTime > MAX_GAP) this.clear();
    if (!hand) return;

    const wrist = hand[0], thumb = hand[4], index = hand[8];
    if (!wrist || !thumb || !index || index.x < .025 || index.x > .975 || index.y < .025 || index.y > .975) {
      this.clear();
      return;
    }
    const palm = (distance(wrist, hand[9], aspect) + distance(hand[5], hand[17], aspect)) * .5;
    if (!Number.isFinite(palm) || palm < .035) {
      this.clear();
      return;
    }
    const ratio = distance(thumb, index, aspect) / palm;
    // Leave room between the image border and the edge of the interaction range.
    const point = mapIndex(index);
    if (this.previous && distance(point, this.previous, 1) > .17) this.clear();

    this.lastTime = time;
    this.previous = point;
    const smoothed = this.smoothed ?? point;
    const weight = .36 + Math.min(.34, distance(smoothed, point, 1) * 5);
    this.smoothed = {
      x: smoothed.x + (point.x - smoothed.x) * weight,
      y: smoothed.y + (point.y - smoothed.y) * weight
    };

    if (ratio >= OPEN) {
      if (this.drawing) this.end();
      this.drawing = false;
      this.armed = true;
      this.closeSince = null;
    } else if (this.drawing) {
      this.extend(this.smoothed, time);
    } else if (this.armed && ratio <= CLOSE) {
      this.closeSince ??= time;
      if (time - this.closeSince >= 45) {
        this.drawing = true;
        this.armed = false;
        this.begin(this.smoothed, time);
      }
    } else {
      this.closeSince = null;
    }
  }
}

export class CameraTracking {
  constructor(video, onFrame, onPause, onFailure) {
    this.previewVideo = video;
    this.onFrame = onFrame;
    this.onPause = onPause;
    this.onFailure = onFailure;
    this.active = false;
    this.generation = 0;
  }

  async start() {
    const generation = ++this.generation;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' }
      });
    } catch (error) {
      if (generation !== this.generation) return false;
      throw error;
    }
    if (generation !== this.generation) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    this.stream = stream;
    const [track] = stream.getVideoTracks();
    track.addEventListener('ended', () => this.interrupted(generation));
    track.addEventListener('mute', () => this.onPause());
    const video = this.previewVideo;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    this.video = video;

    try {
      await video.play();
      const { HandLandmarker, FilesetResolver } = await import('./vision/vision_bundle.mjs');
      const asset = (path) => new URL('./vision/' + path, import.meta.url).href;
      const wasm = await FilesetResolver.forVisionTasks(asset('wasm'));
      if (generation !== this.generation) return false;
      const model = await HandLandmarker.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: asset('hand_landmarker.task'), delegate: 'CPU' },
        runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: .62, minHandPresenceConfidence: .6, minTrackingConfidence: .62
      });
      if (generation !== this.generation) {
        model.close();
        return false;
      }
      this.model = model;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.stop();
      throw error;
    }

    this.active = true;
    this.lastTime = -Infinity;
    this.mediaTime = -1;
    this.schedule(generation);
    return true;
  }

  schedule(generation) {
    const video = this.video;
    const tick = (now) => {
      if (!this.active || generation !== this.generation) return;
      if (!document.hidden && video.readyState >= 2 && !this.stream.getVideoTracks()[0].muted
          && video.currentTime !== this.mediaTime && now - this.lastTime >= 29) {
        this.lastTime = now;
        this.mediaTime = video.currentTime;
        try {
          const result = this.model.detectForVideo(video, now);
          this.onFrame(result, now, video.videoWidth / video.videoHeight);
        } catch (error) {
          this.interrupted(generation, error);
          return;
        }
      } else if (now - this.lastTime > MAX_GAP) {
        this.onPause();
      }
      this.schedule(generation);
    };
    this.videoCallback = typeof video.requestVideoFrameCallback === 'function';
    this.frame = this.videoCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }

  interrupted(generation, error) {
    if (this.generation !== generation) return;
    this.stop();
    this.onFailure(error);
  }

  stop() {
    this.generation++;
    this.active = false;
    if (this.frame) {
      if (this.videoCallback) this.video?.cancelVideoFrameCallback(this.frame);
      else cancelAnimationFrame(this.frame);
    }
    this.frame = 0;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.model?.close();
    this.model = null;
    this.onPause();
  }
}
