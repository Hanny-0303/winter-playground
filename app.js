import { SnowField } from './snowfield.js';
import { CameraTracking, PinchGesture } from './gestures.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('snow');
const cameraButton = byId('camera');
const cameraStatus = byId('camera-status');
const undo = byId('undo');
const reset = byId('reset');
const guide = byId('guide');
const resetPanel = byId('reset-panel');
const write = byId('write');
const hand = byId('hand');
const pointer = byId('pointer');
let snow;
let mode = 'pointer';
let pointerId = null;
let trackingState = 'off';
let statusTimer = 0;

try {
  snow = new SnowField(canvas);
  connect();
} catch (error) {
  showRenderError(error);
}

function connect() {
  const gesture = new PinchGesture({
    begin: (point, time) => {
      if (!guide.hidden || !resetPanel.hidden) return;
      snow.begin(snow.point(point.x, point.y), time);
      syncHistory();
    },
    extend: (point, time) => {
      if (guide.hidden && resetPanel.hidden) snow.extend(snow.point(point.x, point.y), time);
    },
    end: () => {
      snow.end();
      syncHistory();
    }
  });

  const tracking = new CameraTracking(
    (landmarks, time, aspect) => {
      if (mode === 'hand' && guide.hidden && resetPanel.hidden) gesture.accept(landmarks, time, aspect);
    },
    () => gesture.clear(),
    (error) => {
      setCameraState('off');
      setMode('pointer');
      showStatus(error ? '手势追踪已中断，可以重新开启。' : '摄像头已断开，可以重新开启。');
    }
  );

  function stopInput() {
    gesture.clear();
    if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    pointerId = null;
    snow.end();
    syncHistory();
  }

  function setMode(next) {
    stopInput();
    mode = next;
    pointer.setAttribute('aria-pressed', String(next === 'pointer'));
    hand.setAttribute('aria-pressed', String(next === 'hand'));
    byId('instruction').textContent = next === 'pointer'
      ? '按住并拖动，在雪上写字。'
      : '食指指向雪面，捏合拇指落笔，松开抬笔。';
  }

  function setCameraState(state) {
    trackingState = state;
    const active = state === 'on';
    cameraButton.setAttribute('aria-pressed', String(active));
    cameraButton.querySelector('span').textContent =
      state === 'loading' ? '正在开启…' : active ? '关闭手势' : '开启手势';
  }

  function stopCamera() {
    tracking.stop();
    setCameraState('off');
    setMode('pointer');
  }

  async function openCamera() {
    if (trackingState !== 'off') {
      setPanel(null);
      return;
    }
    setPanel(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      showStatus('当前窗口无法使用摄像头，可以用鼠标或触控书写。');
      return;
    }
    clearStatus();
    setCameraState('loading');
    try {
      if (!await tracking.start()) return;
      setCameraState('on');
      setMode('hand');
      showStatus('食指指向雪面，捏合落笔，松开抬笔。', 6200);
    } catch (error) {
      setCameraState('off');
      setMode('pointer');
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        showStatus('摄像头权限尚未开启。允许访问后可重试。');
      } else if (error.name === 'NotFoundError' || error.name === 'NotReadableError') {
        showStatus('摄像头暂时不可用，可以继续用鼠标或触控书写。');
      } else {
        console.error(error);
        showStatus('手势识别加载失败，可以重试或用鼠标书写。');
      }
    }
  }

  function setPanel(panel) {
    stopInput();
    guide.hidden = panel !== guide;
    resetPanel.hidden = panel !== resetPanel;
    write.setAttribute('aria-expanded', String(panel === guide));
    reset.setAttribute('aria-expanded', String(panel === resetPanel));
  }

  function undoStroke() {
    setPanel(null);
    snow.undo();
    syncHistory();
  }

  cameraButton.addEventListener('click', () => {
    if (trackingState === 'off') {
      openCamera();
    } else {
      stopCamera();
      clearStatus();
    }
  });
  pointer.addEventListener('click', () => {
    stopCamera();
    clearStatus();
    setPanel(null);
  });
  hand.addEventListener('click', openCamera);
  write.addEventListener('click', () => setPanel(guide.hidden ? guide : null));
  undo.addEventListener('click', undoStroke);
  reset.addEventListener('click', () => setPanel(resetPanel.hidden ? resetPanel : null));
  byId('confirm-reset').addEventListener('click', () => {
    setPanel(null);
    snow.reset();
    syncHistory();
    write.focus();
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointerId !== null) return;
    if (!guide.hidden || !resetPanel.hidden) {
      setPanel(null);
      return;
    }
    if (mode !== 'pointer' || !byId('render-error').hidden) return;
    clearStatus();
    canvas.setPointerCapture(event.pointerId);
    pointerId = event.pointerId;
    snow.begin(fromPointer(event), event.timeStamp);
    syncHistory();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) snow.extend(fromPointer(sample), sample.timeStamp);
  });
  canvas.addEventListener('pointerup', (event) => {
    if (pointerId !== event.pointerId) return;
    snow.extend(fromPointer(event), event.timeStamp);
    stopInput();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (pointerId === event.pointerId) stopInput();
    });
  }
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setPanel(null);
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undoStroke();
    }
  });
  window.addEventListener('blur', stopInput);
  window.addEventListener('resize', () => { stopInput(); snow.redraw(); });
  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopInput(); });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stopCamera();
    showRenderError();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      snow = snow.restore();
      byId('render-error').hidden = true;
      cameraButton.disabled = write.disabled = false;
      syncHistory();
    } catch (error) {
      showRenderError(error);
    }
  });
}

function fromPointer(event) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return snow.point(
    Math.max(0, Math.min(1, (event.clientX - left) / width)),
    Math.max(0, Math.min(1, (event.clientY - top) / height))
  );
}

function syncHistory() {
  const unavailable = !byId('render-error').hidden;
  undo.disabled = unavailable || !snow.canUndo;
  reset.disabled = unavailable || !snow.canReset;
}

function clearStatus() {
  clearTimeout(statusTimer);
  cameraStatus.hidden = true;
}

function showStatus(message, delay) {
  clearStatus();
  cameraStatus.textContent = message;
  cameraStatus.hidden = false;
  if (delay) statusTimer = setTimeout(clearStatus, delay);
}

function showRenderError(error) {
  if (error) console.error(error);
  byId('render-error').hidden = false;
  cameraButton.disabled = write.disabled = undo.disabled = reset.disabled = true;
}
