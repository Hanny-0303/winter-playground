import { CARDS, renderPostcard } from './postcard.js?v=28';
import { STEP } from './world.js?v=28';

const KEY = 'winter-playground-recording-v2';
const VIDEO_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];

export const clockLabel = (frame) => {
  const elapsed = frame * STEP / 1000;
  if (elapsed > 0 && elapsed < 1) return '0:00.' + Math.floor(elapsed * 10);
  const seconds = Math.floor(elapsed);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

export function loadRecording() {
  try {
    const record = JSON.parse(localStorage.getItem(KEY));
    if (record?.version === 2 && record.initial && Array.isArray(record.events) && record.end > 0) return record;
  } catch {
    // A blocked storage API still allows use of a recording in this session.
  }
  return null;
}

export function saveRecording(record) {
  try {
    localStorage.setItem(KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function composite(target, field, overlay) {
  const snow = field.canvas;
  if (target.width !== snow.width || target.height !== snow.height) {
    target.width = snow.width;
    target.height = snow.height;
  }
  const ctx = target.getContext('2d');
  ctx.drawImage(snow, 0, 0);
  ctx.drawImage(overlay, 0, 0, snow.width, snow.height);
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('.');
};

export function saveImage(field, overlay, border, includeDate, onFailure, crop, snapshot, onSuccess) {
  const stampDate = includeDate ? today() : null;
  const title = CARDS[border]?.title;
  let snow = snapshot ?? document.createElement('canvas');
  if (!snapshot) composite(snow, field, overlay);
  else if (!title && stampDate) {
    // Stamp the date on a copy. Drawing on the shared snapshot would keep it in later saves and card previews.
    snow = document.createElement('canvas');
    snow.width = snapshot.width;
    snow.height = snapshot.height;
    snow.getContext('2d').drawImage(snapshot, 0, 0);
  }
  let picture = snow;
  if (title) {
    picture = document.createElement('canvas');
    renderPostcard(picture, snow, border, stampDate, crop);
  } else if (stampDate) {
    const ctx = snow.getContext('2d');
    const size = Math.max(16, Math.min(snow.width, snow.height) * .024);
    ctx.font = '500 ' + size + 'px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    const x = snow.width - size, y = snow.height - size;
    const width = ctx.measureText(stampDate).width;
    ctx.fillStyle = '#eff6fbe6';
    ctx.fillRect(x - width - size * .52, y - size * 1.27, width + size, size * 1.62);
    ctx.fillStyle = '#30465a';
    ctx.fillText(stampDate, x, y);
  }
  picture.toBlob(blob => {
    if (blob) {
      download(blob, (title ?? '雪地作品') + '-' + today() + '.png');
      onSuccess?.();
    } else onFailure();
  }, 'image/png');
}

export class VideoExport {
  constructor(field, overlay, finish, audio) {
    this.frame = document.createElement('canvas');
    this.field = field;
    this.overlay = overlay;
    this.finish = finish;
    this.chunks = [];
    this.refresh();
    if (!this.frame.captureStream || typeof MediaRecorder !== 'function') {
      throw new Error('Video recording is unavailable');
    }
    const hasAudio = (audio?.getAudioTracks().length ?? 0) > 0;
    const formats = hasAudio
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : VIDEO_TYPES;
    const format = formats.find(type => MediaRecorder.isTypeSupported(type));
    this.stream = this.frame.captureStream(30);
    for (const track of audio?.getAudioTracks() ?? []) this.stream.addTrack(track.clone());
    try {
      this.recorder = new MediaRecorder(this.stream, format ? { mimeType: format, videoBitsPerSecond: 5500000 } : {});
    } catch (error) {
      this.stream.getTracks().forEach(track => track.stop());
      throw error;
    }
    this.recorder.ondataavailable = (event) => {
      if (event.data.size) this.chunks.push(event.data);
    };
    this.recorder.onstop = () => {
      this.stream.getTracks().forEach(track => track.stop());
      const type = this.recorder.mimeType || this.chunks[0]?.type || 'video/webm';
      const success = !!this.chunks.length && !this.cancelled;
      if (success) {
        const extension = type.includes('mp4') ? 'mp4' : 'webm';
        download(new Blob(this.chunks, { type }), '雪地回放-' + today() + '.' + extension);
      }
      this.finish(success, this.cancelled);
    };
    this.recorder.onerror = () => this.stop(true);
    try {
      this.recorder.start(500);
    } catch (error) {
      this.stream.getTracks().forEach(track => track.stop());
      throw error;
    }
  }

  refresh() { composite(this.frame, this.field, this.overlay); }

  stop(cancel = false) {
    this.cancelled = cancel;
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    else this.stream.getTracks().forEach(track => track.stop());
  }
}
