const CLOSE = .35;
const OPEN = .47;
const RELEASE = .395;
const RELEASE_HOLD = 76;
const MAX_GAP = 175;

const clamp = (value) => Math.max(0, Math.min(1, value));
export const DEFAULT_HAND_RANGE = .88;
export const handRange = (area = DEFAULT_HAND_RANGE) => ({ width: area, height: Math.max(.45, area - .04) });
export function mapIndex(point, area) {
  const { width, height } = handRange(area);
  return { x: clamp(.5 + (.5 - point.x) / width), y: clamp(.5 + (point.y - .5) / height) };
}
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
    this.previousRatio = null;
    this.releaseSince = null;
    this.hoverUntil = 0;
  }

  accept(hand, time, aspect, area) {
    if (time - this.lastTime > MAX_GAP) this.clear();
    const wrist = hand?.[0], thumb = hand?.[4], index = hand?.[8];
    if (!wrist || !thumb || !index) return;
    const palm = (distance(wrist, hand[9], aspect) + distance(hand[5], hand[17], aspect)) * .5;
    if (!Number.isFinite(palm) || palm < .028 || !Number.isFinite(index.x) || !Number.isFinite(index.y)) return;

    const ratio = distance(thumb, index, aspect) / palm;
    const point = mapIndex(index, area);
    const elapsed = time - this.lastTime;
    const opening = this.previousRatio !== null && ratio - this.previousRatio >= .065;
    this.previousRatio = ratio;
    if (this.drawing && (ratio >= RELEASE || opening && ratio > CLOSE
        || this.releaseSince !== null && ratio > CLOSE)) {
      this.releaseSince ??= time;
      this.lastTime = time;
      if (ratio >= OPEN || time - this.releaseSince >= 26) {
        this.end();
        this.drawing = false;
        this.armed = true;
        this.closeSince = null;
        this.hoverUntil = time + RELEASE_HOLD;
        this.releaseSince = null;
        this.previous = null;
      }
      return;
    }
    this.releaseSince = null;
    if (time < this.hoverUntil && ratio > CLOSE) {
      this.lastTime = time;
      return;
    }
    const jump = this.previous ? distance(point, this.previous, 1) : 0;
    if (jump > .18 || (elapsed > 67 && jump > .079)) {
      this.clear();
      this.previous = this.smoothed = point;
      this.lastTime = time;
      this.armed = ratio >= OPEN;
      this.previousRatio = ratio;
      return;
    }

    const filtered = this.smoothed ?? point;
    const error = distance(filtered, point, 1);
    const speed = jump / Math.max(12, Number.isFinite(elapsed) ? elapsed : 33) * 1000;
    const cutoff = Math.min(29, 4.5 + speed * 9 + error * 46);
    const seconds = Math.min(45, Number.isFinite(elapsed) ? elapsed : 33) / 1000;
    const gain = 1 - Math.exp(-Math.PI * 2 * cutoff * seconds);
    if (error > .0016 || !this.smoothed) {
      this.smoothed = { x: filtered.x + (point.x - filtered.x) * gain, y: filtered.y + (point.y - filtered.y) * gain };
    }
    this.lastTime = time;
    this.previous = point;

    if (ratio >= OPEN) {
      this.armed = true;
      this.closeSince = null;
    } else if (this.drawing) {
      this.extend(this.smoothed, time);
    } else if (this.armed && ratio <= CLOSE) {
      this.closeSince ??= time;
      if (time - this.closeSince >= 22) {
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
          && video.currentTime !== this.mediaTime && now - this.lastTime >= 24) {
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
