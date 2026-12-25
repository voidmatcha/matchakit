import { compareMotion, fitLinear } from '@matchakit/motion-fit';
import { inspectCaptureTiming } from '@matchakit/capture-ready';
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const times = Array.from({ length: 49 }, (_, i) => i * 20);
const ease = (t) => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
const reference = (t) => 120 * ease(t / 600);
function candidate(t) {
  switch ($('scenario').value) {
    case 'easing':
      return 120 * Math.max(0, Math.min(1, t / 600));
    case 'duration':
      return 120 * ease(t / 720);
    case 'delay':
      return 120 * ease((t - 120) / 600);
    default:
      return reference(t);
  }
}
const x = (t) => 48 + (t / 960) * 828,
  y = (p) => 228 - (p / 120) * 204;
function element(name, attrs, text) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text) node.textContent = text;
  return node;
}
for (const ms of [0, 240, 480, 720, 960]) {
  $('grid').append(
    element('line', { x1: x(ms), x2: x(ms), y1: 20, y2: 228, class: 'grid' }),
    element('text', { x: x(ms), y: 254, 'text-anchor': 'middle', class: 'axis' }, ms + ' ms'),
  );
}
for (const px of [0, 40, 80, 120]) {
  $('grid').append(
    element('line', { x1: 48, x2: 876, y1: y(px), y2: y(px), class: 'grid' }),
    element('text', { x: 38, y: y(px) + 4, 'text-anchor': 'end', class: 'axis' }, px + ' px'),
  );
}
function track(fn) {
  return times.map((ms) => ({ ms, px: fn(ms), subjectKey: 'control' }));
}
function path(fn) {
  return times.map((t, i) => (i ? 'L' : 'M') + x(t).toFixed(2) + ',' + y(fn(t)).toFixed(2)).join(' ');
}
function renderTime() {
  const t = Number($('scrubber').value);
  $('clock').value = Math.round(t) + ' ms';
  $('cursor').setAttribute('x1', x(t));
  $('cursor').setAttribute('x2', x(t));
  for (const [key, fn] of [
    ['ref', reference],
    ['candidate', candidate],
  ]) {
    $(key + '-point').setAttribute('cx', x(t));
    $(key + '-point').setAttribute('cy', y(fn(t)));
    const lane = $(key + '-dot').parentElement;
    $(key + '-dot').style.transform = `translateX(${(fn(t) / 120) * Math.max(0, lane.clientWidth - 26)}px)`;
  }
}
function renderComparison() {
  const result = compareMotion(track(reference), track(candidate));
  $('max-error').textContent = result.maxErrorPx.toFixed(2);
  $('worst-time').textContent = result.worstMs;
  $('end-error').textContent = result.endErrorPx.toFixed(2);
  $('ref-path').setAttribute('d', path(reference));
  $('candidate-path').setAttribute('d', path(candidate));
  renderTime();
}
function renderFit() {
  const budget = Number($('budget').value);
  $('budget-value').value = budget.toFixed(1) + ' px';
  const fit = fitLinear(track(reference), { maxErrorPx: budget });
  $('fit-css').textContent = fit.css ?? fit.reason;
  $('fit-detail').textContent =
    fit.status === 'insufficient'
      ? 'Insufficient observations.'
      : `${fit.stops.length} CSS stops · ${fit.maxErrorPx.toFixed(3)} px largest residual on 49 supplied samples`;
  $('fit-css').dataset.status = fit.status;
}
function renderCapture() {
  const number = (id) => ($(id).value.trim() === '' ? null : Number($(id).value));
  const result = inspectCaptureTiming({
    requestedMs: 450,
    beforeMs: number('before'),
    afterMs: number('after'),
    earlyMs: 5,
    lateMs: 100,
  });
  $('capture-status').dataset.state = result.status;
  const labels = {
    'within-window': 'Within the timing window',
    'outside-window': 'Outside the timing window',
    inconclusive: 'Clock evidence is incomplete',
  };
  $('capture-title').textContent = labels[result.status];
  const reasons = {
    'late-finish': 'The screenshot finished after the 550 ms deadline.',
    'late-start': 'The screenshot started after the 550 ms deadline.',
    'early-start': 'The screenshot started before 445 ms.',
    'invalid-clock': 'Supply two finite timestamps in order, using the same clock.',
  };
  $('capture-reason').textContent =
    result.reasons.map((r) => reasons[r]).join(' ') ||
    `${result.durationMs.toFixed(0)} ms capture, starting ${result.startOffsetMs.toFixed(0)} ms after the requested time.`;
}
let playing = false,
  animation = 0,
  last = 0;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
function stop() {
  playing = false;
  cancelAnimationFrame(animation);
  $('play').textContent = 'Play';
  $('play').setAttribute('aria-pressed', 'false');
}
function tick(now) {
  if (!playing) return;
  if (last) {
    const t = Number($('scrubber').value) + (now - last);
    $('scrubber').value = Math.min(960, t);
    renderTime();
    if (t >= 960) {
      stop();
      return;
    }
  }
  last = now;
  animation = requestAnimationFrame(tick);
}
$('play').addEventListener('click', () => {
  if (playing) {
    stop();
    return;
  }
  if (motion.matches) {
    $('motion-message').textContent = 'Reduced motion is on. Use the time slider to inspect each position.';
    return;
  }
  if (Number($('scrubber').value) >= 960) $('scrubber').value = 0;
  playing = true;
  last = 0;
  $('play').textContent = 'Pause';
  $('play').setAttribute('aria-pressed', 'true');
  animation = requestAnimationFrame(tick);
});
motion.addEventListener('change', () => {
  if (motion.matches) stop();
  $('motion-message').textContent = motion.matches
    ? 'Reduced motion is on. The time slider remains available.'
    : '';
});
$('scrubber').addEventListener('input', () => {
  stop();
  renderTime();
});
$('scenario').addEventListener('change', () => {
  stop();
  renderComparison();
});
$('budget').addEventListener('input', renderFit);
window.addEventListener('resize', renderTime);
for (const id of ['before', 'after']) $(id).addEventListener('input', renderCapture);
for (const [id, before, after] of [
  ['on-time', '460', '480'],
  ['late', '460', '580'],
  ['invalid', '', '480'],
])
  $(id).addEventListener('click', () => {
    $('before').value = before;
    $('after').value = after;
    renderCapture();
  });
if (motion.matches)
  $('motion-message').textContent = 'Reduced motion is on. The time slider remains available.';
renderComparison();
renderFit();
renderCapture();
