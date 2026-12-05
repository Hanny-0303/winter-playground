import { RoundedStroke } from './rounded-stroke.js?v=28';
import { HandStraightStroke, StraightStroke } from './straight-stroke.js?v=28';
import { cropBounds, renderPostcard } from './postcard.js?v=28';
import { SnowField, LIGHTS } from './snowfield.js?v=28';
import { CameraTracking, DEFAULT_HAND_RANGE, handRange } from './gestures.js?v=28';
import { HandInput, HandPreview } from './hand-input.js?v=28';
import { STAMPS } from './stamps.js?v=28';
import { Aim } from './aim.js?v=28';
import { SnowSound } from './sound.js?v=28';
import { World, STEP, SWEEP_RADIUS } from './world.js?v=28';
import { clockLabel, composite, today, loadRecording, saveRecording, saveImage, VideoExport } from './recordings.js?v=28';

const byId = (id) => document.getElementById(id);
const canvas = byId('snow');
const effects = byId('effects');
const cameraButton = byId('camera');
const cameraStatus = byId('camera-status');
const errorMessage = byId('render-error');
const dock = byId('dock');
const freezeButton = byId('freeze-light');
const panels = [...document.querySelectorAll('[data-panel]')];
const toolButtons = [...document.querySelectorAll('[data-tool]')];
const interactionTools = new Set(['draw', 'stamp', 'ball', 'erase', 'snow', 'magic']);
const weatherInputs = [...document.querySelectorAll('[data-weather]')];
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(value, high));
const round = (value) => Math.round(value * 10000) / 10000;
const aim = new Aim(byId('hand-cursors'), byId('stamp-outline'));
const sound = new SnowSound();
const cardSource = document.createElement('canvas');
const cardPreview = byId('card-preview');
const cardCrop = { x: .5, y: .5 };
const lineGuides = new Map();
const roundedPaths = new Map();
const settledLines = new Map();
let frozenCard = false;
const assistEnabled = { draw: true, magic: false };
let cardDrag = null;
const playSound = (type, strength, id) => sound.play(type, strength, id);
const preview = new HandPreview(byId('hand-video'), byId('hand-bones'));

const TOOL_KEYS = { 1: 'draw', 2: 'stamp', 3: 'ball', 4: 'erase', 5: 'snow', 6: 'magic', 7: 'light' };

const hints = {
  draw: ['按住并拖动，在雪上写字。', '捏合落笔，松开抬笔。一只或两只手都可直接写。'],
  stamp: ['选中图案，点击雪面盖章。', '选中图案，食指定位后捏合盖章。'],
  ball: ['在空雪地按住拖动抓雪，来回揉圆，松开放下。按住雪球可推滚。', '双手慢慢靠拢抓雪，反复合拢和分开揉大，张开双手向外分开便可放下。单手捏合可推滚。'],
  erase: ['按住并扫过笔迹或印章。', '在雪地上张开手掌横扫，使用任何工具时都可触发。'],
  snow: ['拖动滑块或在雪地拖动，调整雪势。', '在雪花工具里比 V，上下调雪量，左右调风向，移动快慢改变雪速。'],
  magic: ['按住拖动仙女棒，在雪地上方画出光轨。', '捏合点亮仙女棒，挥动留下闪烁星屑，松开熄灭。']
};

let field, live, initialBounds;
let journal = [];
let recordingSince = null;
let latest = loadRecording();
let playback = null;
let exporter = null;
let mode = 'draw';
let panel = null;
let stamp = 'cat';
let brushWidth = 1;
let sweepWidth = 1;
const toolWidth = tool => tool === 'erase' ? sweepWidth : brushWidth;
let hoverPoint = null;
let handCursors = [];
let mouse = null;
let cameraState = 'off';
let previewOpen = true;
let rangeOpen = false;
let cameraArea = DEFAULT_HAND_RANGE;
let lastHandStatus = '';
let statusTimer = 0;
let noticeTimer = 0;
let lastTick = null;
let spareTime = 0;
let rendered = false;
let cachedBallCount = -1;

const hands = new HandInput({
  begin: (id, point, tool = mode) => actionAt('begin', id, point, { mode: tool, key: stamp, width: toolWidth(tool) }),
  move: (id, point) => actionAt('move', id, point),
  end: (id) => finishLine('end', id),
  gather: (point) => actionAt('gather', null, point),
  knead: (point, force) => actionAt('knead', null, point, { force }),
  place: () => issue({ t: 'place' }),
  weather: (dx, dy) => changeWeatherByGesture(dx, dy),
  attract: (id, point) => actionAt('attract', id, point),
  release: (id) => finishLine('release', id)
});

const tracking = new CameraTracking(
  byId('hand-video'),
  (result, time, aspect) => {
    preview.draw(result.landmarks);
    updateHandStatus(result.landmarks);
    if (!playback && panel !== 'reset' && !mouse && errorMessage.hidden) {
      handCursors = hands.accept(result, time, aspect, mode, cameraArea);
      updateAim();
    }
  },
  () => {
    hands.reset();
    handCursors = [];
    lineGuides.clear();
    settledLines.clear();
    updateAim();
    preview.draw([]);
    updateHandStatus([]);
  },
  (error) => {
    setCameraState('off');
    sayCamera(error ? '手势追踪已中断，可以重新开启。' : '摄像头已断开，可以重新开启。');
  }
);

try {
  field = new SnowField(canvas);
  live = new World(field, effects);
  live.onSound = playSound;
  initialBounds = { ...live.bounds };
  connect();
  requestAnimationFrame(tick);
} catch (error) {
  renderError(error);
}

function issue(command) {
  if (playback || !live) return;
  live.handle(command);
  journal.push([live.frame, command]);
  syncHistory();
}

function emitPoint(t, id, point, options = {}) {
  const world = field.point(point.x, point.y);
  issue({ t, id, x: round(world.x), y: round(world.y), ...options });
}

function actionAt(t, id, point, options = {}) {
  if (t === 'begin') {
    lineGuides.delete(id);
    settledLines.delete(id);
    roundedPaths.delete(id);
  }

  const first = t === 'begin' && options.mode === 'draw' || t === 'attract' && !roundedPaths.has(id);
  if (first) {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const tool = t === 'attract' ? 'magic' : 'draw';
    const type = tool === 'magic' ? 'attract' : 'move';
    const geometry = new RoundedStroke(point, aspect, tool === 'magic' ? .17 : .57);
    const now = performance.now();
    roundedPaths.set(id, { geometry, type, updated: now, input: point, inputAt: now });
    if (assistEnabled[tool]) {
      const Guide = tool === 'draw' && id !== 'mouse' ? HandStraightStroke : StraightStroke;
      lineGuides.set(id, new Guide(point, aspect));
    }
    settledLines.delete(id);
    emitPoint(t, id, point, options);
    return;
  }

  const guide = lineGuides.get(id);
  const path = roundedPaths.get(id);
  if (path && t === path.type) {
    if (Math.hypot(point.x - path.input.x, point.y - path.input.y) >= .0017) {
      path.input = point;
      path.inputAt = performance.now();
    }
    for (const sample of guide ? guide.push(point) : [point]) extendRounded(id, path, sample);
    return;
  }
  emitPoint(t, id, point, options);
}

function extendRounded(id, path, point) {
  const points = path.geometry.push(point);
  if (!points) return;
  path.updated = performance.now();
  for (const sample of points) emitPoint(path.type, id, sample);
}

function flushRounded(id, path, settleGuide = false, final = false) {
  if (settleGuide) {
    const points = lineGuides.get(id)?.flush?.(final) ?? [];
    for (const sample of points) extendRounded(id, path, sample);
  }
  for (const point of path.geometry.flush()) emitPoint(path.type, id, point);
}

function finishLine(type, id) {
  const path = roundedPaths.get(id);
  if (path) flushRounded(id, path, true, true);
  roundedPaths.delete(id);
  const guide = lineGuides.get(id);
  if (guide && id !== 'mouse') settledLines.set(id, { guide, until: performance.now() + 125 });
  lineGuides.delete(id);
  issue({ t: type, id });
}

function alignHandCursor(cursor) {
  const active = lineGuides.get(cursor.id);
  if (active && (cursor.state === 'down' || cursor.state === 'lost')) return { ...cursor, ...active.point };
  const recent = settledLines.get(cursor.id);
  if (!recent || recent.until < performance.now()) return cursor;
  const gap = Math.hypot(cursor.x - recent.guide.lastPoint.x, cursor.y - recent.guide.lastPoint.y);
  return gap < .003 && cursor.state === 'ready' ? { ...cursor, ...recent.guide.point } : cursor;
}

function tick(time) {
  const elapsed = lastTick === null ? 0 : Math.min(132, time - lastTick);
  lastTick = time;
  if (document.hidden || !errorMessage.hidden) {
    spareTime = 0;
  } else if (!playback?.paused && !playback?.finished) {
    for (const [id, path] of roundedPaths) {
      if (time - path.updated > (path.type === 'attract' ? 76 : 52)) {
        flushRounded(id, path, time - path.inputAt > 110);
      }
    }
    spareTime += elapsed;
    while (spareTime >= STEP) {
      spareTime -= STEP;
      if (playback) {
        const current = playback;
        const { events, end } = current.record;
        while (current.index < events.length && events[current.index][0] <= current.world.frame) {
          current.world.handle(events[current.index++][1]);
        }
        if (current.world.frame >= end) {
          current.finished = true;
          spareTime = 0;
          break;
        }
        current.world.step();
      } else {
        live.step();
      }
    }
    (playback?.world ?? live).drawOverlay();
    syncFreezeButton();
    if (exporter) {
      if (field.frame) {
        cancelAnimationFrame(field.frame);
        field.frame = 0;
        field.render();
        playback.world.drawOverlay();
      }
      exporter.refresh();
      if (playback.finished) {
        const finished = exporter;
        exporter = null;
        finished.stop();
      }
    }
    syncClock();
    if (!rendered) {
      updateWeather();
      rendered = true;
    }
  }
  requestAnimationFrame(tick);
}

function connect() {
  buildStampPicker();
  for (const tool of toolButtons) {
    tool.type = 'button';
    tool.addEventListener('click', () => selectTool(tool.dataset.tool));
  }
  const switches = [...document.querySelectorAll('[data-line-assist]')];
  for (const toggle of switches) {
    toggle.addEventListener('change', () => {
      endInputs();
      assistEnabled[toggle.dataset.lineAssist] = toggle.checked;
    });
  }
  freezeButton.addEventListener('click', freezeLight);
  const width = byId('brush-width');
  width.addEventListener('input', () => {
    brushWidth = Number(width.value) / 100;
    width.parentElement.querySelector('output').value = width.value + '%';
    updateAim();
  });
  const sweep = byId('sweep-width');
  sweep.addEventListener('input', () => {
    sweepWidth = Number(sweep.value) / 100;
    sweep.parentElement.querySelector('output').value = sweep.value + '%';
    updateAim();
  });
  byId('effects-toggle').addEventListener('click', (event) => {
    sound.setEffects(!sound.effects);
    event.currentTarget.setAttribute('aria-pressed', String(sound.effects));
  });
  byId('music-toggle').addEventListener('click', (event) => {
    sound.setMusic(!sound.music);
    event.currentTarget.setAttribute('aria-pressed', String(sound.music));
  });
  for (const button of document.querySelectorAll('[data-light]')) {
    button.addEventListener('click', () => {
      issue({ t: 'light', key: button.dataset.light });
      for (const option of document.querySelectorAll('[data-light]')) {
        option.setAttribute('aria-pressed', String(option === button));
      }
      say(button.textContent.trim());
      setPanel(null);
    });
  }
  for (const input of weatherInputs) {
    input.addEventListener('input', () => setWeather(input.dataset.weather, Number(input.value)));
  }
  for (const button of document.querySelectorAll('[data-works]')) {
    button.addEventListener('click', () => selectWorks(button.dataset.works));
  }
  byId('undo').addEventListener('click', undo);
  byId('confirm-reset').addEventListener('click', () => {
    endInputs();
    issue({ t: 'reset' });
    setPanel(null);
    dock.querySelector('[data-tool="draw"]').focus();
  });
  connectCard();
  byId('save-image').addEventListener('click', () => {
    const theme = byId('card-frame').value;
    const snapshot = theme === 'none' && !frozenCard ? null : cardSource;
    if (!snapshot) {
      field.render();
      live.drawOverlay();
    }
    saveImage(field, effects, theme, byId('card-date').checked,
      () => say('保存图片失败，请重试。'), cardCrop, snapshot, () => say('已保存到下载文件夹'));
  });
  byId('record').addEventListener('click', toggleRecording);
  byId('record-indicator').addEventListener('click', toggleRecording);
  byId('replay').addEventListener('click', () => startPlayback(false));
  byId('video').addEventListener('click', () => startPlayback(true));
  byId('pause').addEventListener('click', togglePlayback);
  byId('replay-again').addEventListener('click', restartPlayback);
  byId('end-playback').addEventListener('click', endPlayback);
  cameraButton.addEventListener('click', () => cameraState === 'off' ? startCamera() : stopCamera());
  byId('preview-toggle').addEventListener('click', () => {
    previewOpen = !previewOpen;
    syncPreview();
  });
  byId('range-toggle').addEventListener('click', () => {
    rangeOpen = !rangeOpen;
    if (rangeOpen) previewOpen = true;
    syncPreview();
  });
  byId('hand-range').addEventListener('input', event => {
    endInputs();
    cameraArea = Number(event.currentTarget.value) / 100;
    syncCameraFrame();
  });
  syncCameraFrame();
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerleave', () => {
    hoverPoint = null;
    updateAim();
  });
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  canvas.addEventListener('lostpointercapture', pointerEnd);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (playback) endPlayback();
      else setPanel(null);
    }
    const typing = event.target.closest?.('input, select, textarea, [contenteditable]');
    const shortcut = TOOL_KEYS[event.key];
    if (shortcut && !typing && !playback && !event.metaKey && !event.ctrlKey && !event.altKey
        && errorMessage.hidden && !event.repeat) {
      selectTool(shortcut);
    }
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !playback) {
      event.preventDefault();
      undo();
    }
  });
  window.addEventListener('blur', endInputs);
  window.addEventListener('pointerdown', () => {
    if (sound.effects || sound.music) sound.enable();
  }, { passive: true, capture: true });
  window.addEventListener('pagehide', stopCamera);
  window.addEventListener('resize', () => {
    endInputs();
    if (!playback) {
      const dimensions = field.dimensions();
      if (Math.abs(live.bounds.width - dimensions.width) > .001 || Math.abs(live.bounds.height - dimensions.height) > .001) {
        issue({ t: 'bounds', value: dimensions });
      }
    }
    field.redraw();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) endInputs();
    lastTick = null;
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    if (playback) endPlayback();
    stopCamera();
    renderError();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      field = field.restore();
      live.field = field;
      errorMessage.hidden = true;
      cameraButton.disabled = false;
      for (const button of toolButtons) button.disabled = false;
      syncHistory();
    } catch (error) {
      renderError(error);
    }
  });

  try {
    if (!localStorage.getItem('winter-playground-welcomed')) {
      localStorage.setItem('winter-playground-welcomed', '1');
      setTimeout(() => say('按住雪地写字，按 1–7 切换工具', 6000), 700);
    }
  } catch {
    // Storage may be blocked; the hint simply shows every visit then.
  }
  for (const name of ['replay', 'video']) byId(name).disabled = !latest;
  if (latest) byId('record-label').textContent = '最近一次录制 ' + clockLabel(latest.end);
  setPanel(null);
  syncHints();
  syncHistory();
}

function buildStampPicker() {
  const picker = byId('stamp-options');
  for (const [name, info] of Object.entries(STAMPS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.stamp = name;
    button.setAttribute('aria-pressed', String(name === stamp));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', info.icon);
    svg.append(path);
    button.append(svg, document.createTextNode(info.label));
    button.addEventListener('click', () => {
      stamp = name;
      for (const sibling of picker.children) sibling.setAttribute('aria-pressed', String(sibling === button));
      setPanel(null);
      updateAim();
    });
    picker.append(button);
  }
}

function selectTool(tool) {
  endInputs();
  if (interactionTools.has(tool) && tool !== mode) {
    if (mode === 'magic') issue({ t: 'magic', value: false });
    mode = tool;
    canvas.dataset.tool = tool;
    if (mode === 'magic') issue({ t: 'magic', value: true });
  }
  setPanel(panel === tool ? null : tool);
  updateAim();
}

function setPanel(name) {
  panel = name;
  if (name !== 'works') frozenCard = false;
  if (name === 'works' && !byId('works-image').hidden) refreshCard(!frozenCard);
  syncFreezeButton();
  for (const element of panels) element.hidden = element.dataset.panel !== name;
  for (const button of toolButtons) {
    const tool = button.dataset.tool;
    button.setAttribute('aria-expanded', String(tool === name));
    if (interactionTools.has(tool)) button.setAttribute('aria-pressed', String(tool === mode));
  }
}

function selectWorks(type, redraw = true) {
  byId('works-image').hidden = type !== 'image';
  byId('works-record').hidden = type !== 'record';
  for (const option of document.querySelectorAll('[data-works]')) {
    option.setAttribute('aria-pressed', String(option.dataset.works === type));
  }
  if (redraw && type === 'image') refreshCard(!frozenCard);
}

function syncFreezeButton() {
  freezeButton.hidden = mode !== 'magic' || !!playback || !errorMessage.hidden
    || (panel !== null && panel !== 'magic') || !live.lightTrails.some(trail => trail.stars.length > 0);
}

function freezeLight() {
  if (freezeButton.hidden) return;
  field.render();
  live.drawOverlay();
  composite(cardSource, field, effects);
  endInputs();
  frozenCard = true;
  selectWorks('image', false);
  setPanel('works');
  say('光轨已定格，可以保存图片或制作许愿卡。');
}

function refreshCard(snapshot = true) {
  const card = byId('card-frame').value;
  byId('card-sample').hidden = card === 'none';
  if (snapshot) {
    field.render();
    live.drawOverlay();
    composite(cardSource, field, effects);
  }
  if (card === 'none') return;
  renderPostcard(cardPreview, cardSource, card, byId('card-date').checked ? today() : null, cardCrop, 320);
}

function connectCard() {
  byId('card-frame').addEventListener('change', () => refreshCard(cardSource.width <= 300));
  byId('card-date').addEventListener('change', () => refreshCard(false));
  cardPreview.addEventListener('pointerdown', event => {
    cardPreview.setPointerCapture(event.pointerId);
    cardDrag = { x: event.clientX, y: event.clientY };
  });
  cardPreview.addEventListener('pointermove', event => {
    if (!cardDrag) return;
    const { w, h } = cropBounds(cardSource);
    const bounds = cardPreview.getBoundingClientRect();
    const deltaX = (cardDrag.x - event.clientX) * w / (bounds.width * .916);
    const deltaY = (cardDrag.y - event.clientY) * h / (bounds.height * .765);
    if (cardSource.width - w > 1) cardCrop.x = clamp(cardCrop.x + deltaX / (cardSource.width - w));
    if (cardSource.height - h > 1) cardCrop.y = clamp(cardCrop.y + deltaY / (cardSource.height - h));
    cardDrag = { x: event.clientX, y: event.clientY };
    refreshCard(false);
  });
  cardPreview.addEventListener('lostpointercapture', () => { cardDrag = null; });
  cardPreview.addEventListener('keydown', event => {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = directions[event.key];
    if (!step) return;
    event.preventDefault();
    cardCrop.x = clamp(cardCrop.x + step[0] * .075);
    cardCrop.y = clamp(cardCrop.y + step[1] * .075);
    refreshCard(false);
  });
}

function syncHints() {
  for (const element of document.querySelectorAll('[data-hint]')) {
    element.textContent = hints[element.dataset.hint][cameraState === 'on' ? 1 : 0];
  }
}

function updateAim() {
  if (!field) return;
  const blocked = playback || panel === 'reset' || panel === 'works' || panel === 'light';
  const selected = mode === 'erase' ? (mouse?.point ?? hoverPoint) : null;
  const cursors = handCursors.length ? handCursors.map(alignHandCursor) : selected ? [{ ...selected, state: 'sweep' }] : [];
  const now = performance.now();
  for (const [id, entry] of settledLines) if (entry.until < now) settledLines.delete(id);
  const footprint = field.sweepFootprint(SWEEP_RADIUS * sweepWidth);
  aim.hands(playback ? [] : cursors, brushWidth, mode === 'draw', footprint);
  const primary = handCursors.find(cursor => cursor.primary && cursor.state === 'ready');
  const point = mode === 'stamp' && !blocked && !mouse ? (primary ?? hoverPoint) : null;
  aim.stamp(field, point, stamp);
}

function syncHistory() {
  if (!live) return;
  byId('undo').disabled = !live.canUndo || !errorMessage.hidden;
  byId('reset').disabled = !live.canReset || !errorMessage.hidden;
  if (live.balls.length !== cachedBallCount) {
    cachedBallCount = live.balls.length;
    byId('ball-count').textContent = '雪地上有 ' + cachedBallCount + ' 个雪球';
  }
}

function undo() {
  endInputs();
  issue({ t: 'undo' });
  setPanel(null);
}

function renderError(error) {
  if (error) console.error(error);
  errorMessage.hidden = false;
  cameraButton.disabled = true;
  for (const button of dock.querySelectorAll('button')) button.disabled = true;
}

function say(message, delay = 3000) {
  clearTimeout(noticeTimer);
  const notice = byId('notice');
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, delay);
}

function sayCamera(message, delay = 6300) {
  clearTimeout(statusTimer);
  cameraStatus.textContent = message;
  cameraStatus.hidden = !message;
  if (message) statusTimer = setTimeout(() => { cameraStatus.hidden = true; }, delay);
}

function setCameraState(state) {
  cameraState = state;
  cameraButton.setAttribute('aria-pressed', String(state === 'on'));
  cameraButton.querySelector('span').textContent =
    state === 'loading' ? '正在开启…' : state === 'on' ? '关闭手势' : '开启手势';
  byId('camera-preview').hidden = state !== 'on';
  syncHints();
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    sayCamera('当前窗口无法使用摄像头，可以用鼠标或触控书写。');
    return;
  }
  endInputs();
  if (sound.effects || sound.music) sound.enable();
  setCameraState('loading');
  sayCamera('');
  try {
    if (!await tracking.start()) return;
    previewOpen = true;
    rangeOpen = false;
    syncPreview();
    setCameraState('on');
    updateHandStatus([]);
    sayCamera('食指定位，捏合落笔，松开抬笔。');
  } catch (error) {
    if (cameraState !== 'loading') return;
    setCameraState('off');
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      sayCamera('摄像头权限尚未开启。允许访问后可重试。');
    } else if (error.name === 'NotFoundError' || error.name === 'NotReadableError') {
      sayCamera('摄像头暂时不可用，可以继续用鼠标或触控书写。');
    } else {
      console.error(error);
      sayCamera('手势识别加载失败，可以重试或用鼠标书写。');
    }
  }
}

function stopCamera() {
  tracking.stop();
  setCameraState('off');
  sayCamera('');
}

function updateHandStatus(landmarks) {
  const count = landmarks.length;
  const { width, height } = handRange(cameraArea);
  const inside = landmarks.filter(hand => {
    const tip = hand[8];
    return tip && Math.abs(tip.x - .5) < width / 2 && Math.abs(tip.y - .5) < height / 2;
  }).length;
  const status = count === 0 ? '等待手部进入画面' : inside === count
    ? '已识别 ' + count + ' 只手' : '把指尖移入参考框';
  if (status === lastHandStatus) return;
  lastHandStatus = status;
  byId('hands-status').textContent = status;
  byId('camera-frame').dataset.state = count === 0 ? 'waiting' : inside === count ? 'ready' : 'edge';
}

function syncCameraFrame() {
  const { width, height } = handRange(cameraArea);
  const frame = byId('camera-frame');
  frame.style.width = width * 100 + '%';
  frame.style.height = height * 100 + '%';
  document.querySelector('output[for="hand-range"]').value = Math.round(cameraArea * 100) + '%';
}

function syncPreview() {
  byId('camera-feed').hidden = !previewOpen;
  byId('camera-range').hidden = !rangeOpen || !previewOpen;
  byId('range-toggle').setAttribute('aria-expanded', String(rangeOpen && previewOpen));
  const toggle = byId('preview-toggle');
  toggle.setAttribute('aria-expanded', String(previewOpen));
  toggle.setAttribute('aria-label', previewOpen ? '收起摄像头画面' : '展开摄像头画面');
}

function normalized(event) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return { x: clamp((event.clientX - left) / width), y: clamp((event.clientY - top) / height) };
}

function pointerDown(event) {
  if (event.button !== 0 || mouse || playback || !errorMessage.hidden) return;
  if (panel === 'reset') {
    setPanel(null);
    return;
  }
  setPanel(null);
  hands.reset();
  const point = normalized(event);
  hoverPoint = point;
  handCursors = [];
  const world = field.point(point.x, point.y);
  canvas.setPointerCapture(event.pointerId);
  mouse = { id: event.pointerId, mode, start: point, point, forming: false, energy: 0, direction: null };
  if (mode === 'magic') actionAt('attract', 'mouse', point);
  else if (mode === 'ball') {
    mouse.grabbing = !!field.hitBall(world.x, world.y);
    if (mouse.grabbing) actionAt('begin', 'mouse', point, { mode });
  } else if (mode !== 'snow') {
    actionAt('begin', 'mouse', point, { mode, key: stamp, width: toolWidth(mode) });
  }
  updateAim();
}

function pointerMove(event) {
  hoverPoint = event.pointerType === 'touch' ? null : normalized(event);
  if (event.pointerId !== mouse?.id) {
    updateAim();
    return;
  }
  const events = event.getCoalescedEvents?.();
  for (const sample of events?.length ? events : [event]) tracePointer(normalized(sample));
  if (mouse.mode === 'erase') updateAim();
}

function tracePointer(point) {
  const dx = point.x - mouse.point.x, dy = point.y - mouse.point.y;
  const delta = Math.hypot(dx, dy);
  if (mouse.mode === 'snow') changeWeatherByGesture(dx, dy);
  else if (mouse.mode === 'magic') actionAt('attract', 'mouse', point);
  else if (mouse.mode === 'ball' && !mouse.grabbing) {
    if (!mouse.forming && Math.hypot(point.x - mouse.start.x, point.y - mouse.start.y) > .026) {
      mouse.forming = true;
      actionAt('gather', 'mouse', point);
    } else if (mouse.forming) {
      mouse.energy += delta;
      const direction = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : Math.sign(dy);
      const turning = mouse.direction !== null && direction !== mouse.direction && delta > .005;
      const force = turning && mouse.energy > .027 ? 1 : mouse.energy > .083 ? .45 : 0;
      if (force) mouse.energy = 0;
      if (delta > .003) mouse.direction = direction;
      if (delta > .0014) actionAt('knead', 'mouse', point, { force });
    }
  } else if (mouse.mode !== 'stamp') {
    actionAt('move', 'mouse', point);
  }
  mouse.point = point;
}

function pointerEnd(event) {
  if (event.pointerId !== mouse?.id) return;
  if (event.type === 'pointerup') tracePointer(normalized(event));
  endPointer();
  updateAim();
}

function endPointer() {
  if (!mouse) return;
  const current = mouse;
  mouse = null;
  if (canvas.hasPointerCapture(current.id)) canvas.releasePointerCapture(current.id);
  if (current.mode === 'magic') finishLine('release', 'mouse');
  else if (current.forming) issue({ t: 'place' });
  else finishLine('end', 'mouse');
}

function endInputs() {
  hands.reset();
  handCursors = [];
  endPointer();
  lineGuides.clear();
  roundedPaths.clear();
  settledLines.clear();
  updateAim();
}

function setWeather(key, value) {
  if (Math.abs(live.weather[key] - value) < .001) return;
  issue({ t: 'weather', key, value: round(value) });
  updateWeather();
}

function updateWeather() {
  for (const input of weatherInputs) {
    const key = input.dataset.weather;
    const value = Math.round(live.weather[key]);
    input.value = String(value);
    input.parentElement.querySelector('output').value = key === 'wind'
      ? value === 0 ? '无风' : (value < 0 ? '左 ' : '右 ') + Math.abs(value)
      : String(value);
  }
}

function changeWeatherByGesture(dx, dy) {
  const gain = Math.hypot(dx, dy);
  if (gain < .0016 || gain > .24) return;
  const { amount, wind, speed } = live.weather;
  if (Math.abs(dy) > .002) setWeather('amount', clamp(amount - dy * 172, 0, 100));
  if (Math.abs(dx) > .002) setWeather('wind', clamp(wind + dx * 240, -100, 100));
  setWeather('speed', clamp(speed * .9 + gain * 225, 0, 100));
}

function toggleRecording() {
  if (recordingSince === null) {
    recordingSince = live.frame;
    setPanel(null);
    say('已开始录制');
  } else {
    endInputs();
    const firstEvent = journal.find(([frame, command]) => command.t !== 'bounds' && frame <= recordingSince);
    const offset = firstEvent ? firstEvent[0] : recordingSince;
    let initial = initialBounds;
    for (const [frame, command] of journal) {
      if (frame >= offset) break;
      if (command.t === 'bounds') initial = command.value;
    }
    const events = journal.filter(([frame]) => frame >= offset).map(([frame, command]) => [frame - offset, command]);
    latest = { version: 2, initial, end: Math.max(1, live.frame - offset) + 7, events };
    const saved = saveRecording(latest);
    recordingSince = null;
    byId('record-label').textContent = '最近一次录制 ' + clockLabel(latest.end);
    say(saved ? '录制已保存' : '录制已保留在当前页面');
  }
  const active = recordingSince !== null;
  byId('record-indicator').hidden = !active;
  byId('record').textContent = active ? '停止录制' : '开始录制';
  byId('replay').disabled = active || !latest;
  byId('video').disabled = active || !latest;
  syncClock();
}

function startPlayback(video) {
  if (!latest || playback) return;
  endInputs();
  setPanel(null);
  const pixels = field.pixels;
  field.pixels = new Uint8Array(pixels.length);
  playback = {
    record: latest, pixels, world: new World(field, effects), index: 0, paused: false, finished: false,
    light: live.light, snowfall: live.snowLoad
  };
  playback.world.onSound = playSound;
  updateAim();
  restartPlayback();
  byId('playback').hidden = false;
  dock.hidden = true;
  if (video) {
    try {
      field.render();
      playback.world.drawOverlay();
      exporter = new VideoExport(field, effects, (complete, cancelled) => {
        if (cancelled) return;
        byId('playback-label').textContent = '作品回放';
        byId('replay-again').disabled = false;
        byId('end-playback').textContent = '退出回放';
        say(complete ? '视频已导出' : '视频导出失败，请重试。');
      }, sound.context?.state === 'running' ? sound.capture?.stream : null);
      byId('playback-label').textContent = '正在导出视频';
      byId('pause').disabled = true;
      byId('replay-again').disabled = true;
      byId('end-playback').textContent = '退出 / 取消导出';
    } catch (error) {
      console.error(error);
      endPlayback();
      say('当前浏览器不能录制雪地视频，可以继续回放和保存图片。', 5300);
    }
  }
}

function restartPlayback() {
  if (!playback || exporter) return;
  playback.world.clear(playback.record.initial);
  playback.index = 0;
  playback.paused = false;
  playback.finished = false;
  spareTime = 0;
  lastTick = null;
  syncClock();
}

function togglePlayback() {
  if (!playback || exporter || playback.finished) return;
  playback.paused = !playback.paused;
  lastTick = null;
  syncClock();
}

function endPlayback() {
  if (!playback) return;
  if (exporter) {
    exporter.stop(true);
    exporter = null;
  }
  field.replaceTerrain(playback.pixels);
  field.illumination = LIGHTS[playback.light];
  field.snowfall = Math.min(1, playback.snowfall);
  live.syncBalls();
  playback = null;
  spareTime = 0;
  lastTick = null;
  dock.hidden = false;
  byId('playback').hidden = true;
  byId('playback-label').textContent = '作品回放';
  byId('replay-again').disabled = false;
  byId('end-playback').textContent = '退出回放';
}

function syncClock() {
  if (recordingSince !== null) {
    const time = clockLabel(live.frame - recordingSince);
    if (byId('record-time').textContent !== time) byId('record-time').textContent = time;
  }
  if (!playback) return;
  const progress = byId('playback-progress');
  progress.max = Math.max(1, playback.record.end);
  progress.value = Math.min(playback.world.frame, playback.record.end);
  const time = clockLabel(playback.world.frame) + ' / ' + clockLabel(playback.record.end);
  if (byId('playback-time').textContent !== time) byId('playback-time').textContent = time;
  const pause = byId('pause');
  pause.disabled = !!exporter || playback.finished;
  pause.textContent = playback.paused ? '继续' : '暂停';
}
