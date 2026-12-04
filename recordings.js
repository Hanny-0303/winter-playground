import { STEP } from './world.js?v=10';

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

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('.');
};

export function saveImage(field, overlay, border, includeDate, onFailure) {
  const snow = document.createElement('canvas');
  composite(snow, field, overlay);
  const card = document.createElement('canvas');
  const padding = border === 'none' ? 0 : Math.max(14, Math.round(Math.min(snow.width, snow.height) * .041));
  const footer = border === 'glacier' ? padding * 1.35 : 0;
  card.width = snow.width + padding * 2;
  card.height = snow.height + padding * 2 + footer;
  const ctx = card.getContext('2d');
  ctx.fillStyle = border === 'glacier' ? '#e2ebf2' : '#f7f5ef';
  ctx.fillRect(0, 0, card.width, card.height);
  ctx.drawImage(snow, padding, padding);
  if (border === 'glacier') {
    ctx.strokeStyle = '#8aa7bb';
    ctx.lineWidth = Math.max(1, padding / 25);
    ctx.strokeRect(padding * .55, padding * .55, card.width - padding * 1.10, card.height - padding * 1.10);
  }
  if (includeDate) {
    const text = today();
    const size = Math.max(16, Math.min(snow.width, snow.height) * .024);
    ctx.font = '500 ' + size + 'px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    const x = card.width - Math.max(size, padding);
    const y = card.height - Math.max(size, padding * .78);
    if (border === 'none') {
      const width = ctx.measureText(text).width;
      ctx.fillStyle = '#eff6fbe6';
      ctx.fillRect(x - width - size * .52, y - size * 1.27, width + size, size * 1.62);
    }
    ctx.fillStyle = '#30465a';
    ctx.fillText(text, x, y);
  }
  card.toBlob(blob => {
    if (blob) download(blob, '雪地作品-' + today() + '.png');
    else onFailure();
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
