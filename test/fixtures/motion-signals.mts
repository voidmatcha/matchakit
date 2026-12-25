// Objects of unknown shape from the page, such as a GSAP tween.
interface Foreign {
  (...args: unknown[]): Foreign;
  [key: string]: Foreign;
}
type Time = number | { value: unknown; unit: unknown } | null;
type Target = { tag: string; selector: string | null; issue?: string; selectorScope?: string } | null;
type Fields<T> = { [key: string]: T };
type Item = {
  target: Target;
  kind: string | null;
  playState: string | null;
  pending: boolean | null;
  currentTime: Time;
  startTime: Time;
  playbackRate: number | null;
  timeline: { kind: string | null; currentTime: Time; source: Target; subject: Target; axis: string | null };
  timing: Fields<Time | string | boolean>;
  computedTiming: Fields<Time>;
  keyframes: { [key: string]: unknown; computedOffset?: number | null; values: Fields<unknown> }[];
  keyframesTruncated: boolean;
};

/** Read-only, single-sample diagnostics. All helpers stay inside for page.evaluate serialization. */
export function collectMotionSignals() {
  const limits = { animations: 128, keyframes: 16, gsap: 128, triggers: 128,
    nodes: 1500, media: 32, canvases: 32, scrollers: 64, targets: 8 };
  const issues: string[] = [];
  const read = <T,>(fn: () => T, fallback: NonNullable<T> | null = null, label = 'read'): NonNullable<T> | null => {
    try { return fn() ?? fallback; } catch { if (issues.length < 32) issues.push(label); return fallback; }
  };
  const bool = (value: unknown) => typeof value === 'boolean' ? value : null;
  const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const word = (value: unknown) => typeof value === 'string' ? value.slice(0, 100).replace(/[^\w\s.,%()\-+:/]/g, '') : null;
  const time = (value: unknown): Time => num(value) ?? (value && num((value as Foreign).value) !== null &&
    ['percent', 'ms', 's', 'px'].includes((value as { unit: string }).unit) ? { value: (value as Foreign).value, unit: (value as Foreign).unit } : null);
  const target = (element: Element | null): Target => {
    if (!element || typeof element.tagName !== 'string') return null;
    const parts = [];
    let node: Element | null = element;
    for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
      const tag = String(node.tagName || '').toLowerCase();
      if (!/^[a-z][a-z0-9-]*$/.test(tag)) break;
      let nth = 1, previous = node.previousElementSibling, scanned = 0;
      while (previous && scanned++ < 256) {
        if (previous.tagName === node.tagName) nth++;
        previous = previous.previousElementSibling;
      }
      if (previous) return { tag: element.tagName.toLowerCase(), selector: null, issue: 'sibling-limit' };
      parts.unshift(`${tag}:nth-of-type(${nth})`);
    }
    return { tag: element.tagName.toLowerCase(), selector: parts.join(' > '),
      selectorScope: element.isConnected === false ? 'detached' : node ? 'suffix-not-unique' : 'document' };
  };
  const describe = (element: unknown) => read(() => target(element as Element | null), null, 'target');
  const fields = <T = number | null,>(object: unknown, keys: string[], convert: (value: unknown) => T = num as (value: unknown) => T): Fields<T | null> => Object.fromEntries(keys.map(key =>
    [key, read(() => convert((object as Foreign | null)?.[key]), null, key)]));
  const call = (object: unknown, key: string): unknown => read(() => typeof (object as Foreign | null)?.[key] === 'function' ? (object as Foreign)[key]() : null, null, key);
  const out = { schemaVersion: 1, diagnosticOnly: true, sampledAtMs: num(performance.now()),
    semantics: 'Single read-only sample; timings are not proof of displayed pixels or original author configuration.',
    viewport: fields(window, ['innerWidth', 'innerHeight', 'scrollX', 'scrollY']), limits,
    waapi: { status: 'unavailable', items: [] as Item[], staggerGroups: [] as object[], truncated: false },
    gsap: { status: 'not-exposed', items: [] as object[], scrollTriggers: [] as object[], truncated: false },
    lenis: { status: 'not-exposed', instances: [] as object[] },
    framerMotion: { status: 'not-observed', evidence: [] as object[],
      uncertainty: 'DOM markers indicate Framer-generated markup only, not an active Framer Motion runtime or its timing.' },
    media: [] as object[], scrollers: [] as object[], canvases: [] as object[], dom: { scanned: 0, truncated: false, truncatedCollections: [] as string[] }, issues };
  const properties = ['transform', 'translate', 'rotate', 'scale', 'opacity', 'offsetDistance'];
  const animations = read(() => document.getAnimations(), null, 'document.getAnimations');
  if (Array.isArray(animations)) {
    out.waapi.status = 'observed';
    out.waapi.truncated = animations.length > limits.animations;
    for (const animation of animations.slice(0, limits.animations)) {
      const effect = read(() => animation.effect);
      const timing = call(effect, 'getTiming');
      const computed = call(effect, 'getComputedTiming');
      const keyframes = call(effect, 'getKeyframes') as ComputedKeyframe[] | null;
      const timeline = read(() => animation.timeline);
      const item: Item = {
        target: describe(read(() => (effect as KeyframeEffect | null)?.target)),
        kind: read(() => typeof (animation as CSSAnimation).animationName === 'string' ? 'css-animation' :
          typeof (animation as CSSTransition).transitionProperty === 'string' ? 'css-transition' : 'animation'),
        playState: read(() => word(animation.playState)), pending: read(() => Boolean(animation.pending)),
        currentTime: read(() => time(animation.currentTime)), startTime: read(() => time(animation.startTime)),
        playbackRate: read(() => num(animation.playbackRate)),
        timeline: { kind: read(() => word(timeline?.constructor?.name)),
          currentTime: read(() => time(timeline?.currentTime)), source: describe(read(() => (timeline as ScrollTimeline | null)?.source)),
          subject: describe(read(() => (timeline as ViewTimeline | null)?.subject)), axis: read(() => word((timeline as ScrollTimeline | null)?.axis)) },
        timing: { ...fields(timing, ['duration', 'delay', 'endDelay', 'iterations', 'iterationStart'], time),
          ...fields(timing, ['easing', 'direction', 'fill'], word),
          infiniteIterations: read(() => (timing as EffectTiming | null)?.iterations === Infinity) },
        computedTiming: fields(computed, ['progress', 'currentIteration', 'activeDuration', 'endTime', 'localTime'], time),
        keyframes: [], keyframesTruncated: Array.isArray(keyframes) && keyframes.length > limits.keyframes,
      };
      if (Array.isArray(keyframes)) for (const frame of keyframes.slice(0, limits.keyframes)) {
        const values: Fields<unknown> = {};
        for (const property of properties) {
          const value = read(() => frame[property]);
          if ((typeof value === 'string' && !/url\s*\(/i.test(value)) || typeof value === 'number')
            values[property] = typeof value === 'number' ? num(value) : word(value);
        }
        item.keyframes.push({ ...fields(frame, ['offset', 'computedOffset']), easing: read(() => word(frame.easing)), values });
      }
      out.waapi.items.push(item);
    }
    const groups = new Map<string, { index: number; onsetMs: number }[]>();
    out.waapi.items.forEach((item, index) => {
      if (typeof item.startTime !== 'number' || typeof item.timing.delay !== 'number' ||
          item.timeline.kind !== 'DocumentTimeline') return;
      const signature = JSON.stringify([item.target?.tag, item.timing.duration, item.timing.easing,
        item.keyframes.map(frame => Object.keys(frame.values).sort())]);
      const group = groups.get(signature) || [];
      group.push({ index, onsetMs: item.startTime + item.timing.delay }); groups.set(signature, group);
    });
    for (const items of groups.values()) if (items.length > 1 && new Set(items.map(item => item.onsetMs)).size > 1) {
      const first = Math.min(...items.map(item => item.onsetMs));
      out.waapi.staggerGroups.push({ inferred: true,
        uncertainty: 'Similar timing/property signatures can belong to unrelated animations; offsets do not establish authored stagger.',
        animationIndices: items.map(item => item.index), offsetsMs: items.map(item => item.onsetMs - first) });
    }
  }
  const gsap = read(() => (window as Window & { gsap?: Foreign }).gsap, null, 'gsap-handle');
  const children = read(() => gsap?.globalTimeline?.getChildren(true, true, true), null, 'gsap.getChildren') as Foreign[] | null;
  if (Array.isArray(children)) {
    out.gsap.status = 'observed'; out.gsap.truncated = children.length > limits.gsap;
    for (const tween of children.slice(0, limits.gsap)) {
      const targets = call(tween, 'targets');
      out.gsap.items.push({ kind: read(() => typeof tween.getChildren === 'function' ? 'timeline' : 'tween'),
        targets: Array.isArray(targets) ? targets.slice(0, limits.targets).map(describe) : [],
        seconds: Object.fromEntries(['duration', 'totalDuration', 'delay', 'startTime', 'time', 'totalTime']
          .map(key => [key, num(call(tween, key))])),
        progress: num(call(tween, 'progress')), totalProgress: num(call(tween, 'totalProgress')),
        timeScale: num(call(tween, 'timeScale')), paused: bool(call(tween, 'paused')),
        isActive: bool(call(tween, 'isActive')), repeat: num(call(tween, 'repeat')),
        ease: read(() => typeof tween.vars?.ease === 'function' ? 'function-not-inspected' : word(tween.vars?.ease)),
        stagger: read(() => num(tween.vars?.stagger)) });
    }
  }
  const triggers = read(() => ((window as Window & { ScrollTrigger?: Foreign }).ScrollTrigger || gsap?.plugins?.ScrollTrigger)?.getAll(), null, 'ScrollTrigger.getAll') as Foreign[] | null;
  if (Array.isArray(triggers)) {
    out.gsap.truncated ||= triggers.length > limits.triggers;
    for (const trigger of triggers.slice(0, limits.triggers)) out.gsap.scrollTriggers.push({
      trigger: describe(read(() => trigger.trigger)), pin: describe(read(() => trigger.pin)),
      ...fields(trigger, ['start', 'end', 'progress', 'direction']),
      isActive: read(() => Boolean(trigger.isActive)),
      scrub: read(() => typeof trigger.vars?.scrub === 'boolean' ? trigger.vars.scrub : num(trigger.vars?.scrub)),
    });
  }
  if (issues.includes('gsap.getChildren') || (gsap === null && issues.includes('gsap-handle'))) out.gsap.status = 'unavailable';
  const seen = new Set();
  // Only conventional public instance slots; never enumerate arbitrary globals or private framework internals.
  for (const name of ['lenis', 'Lenis']) {
    const instance = read(() => (window as object as Record<string, Record<string, Foreign> | undefined>)[name]);
    if (!instance || typeof instance !== 'object' || seen.has(instance) ||
      !read(() => typeof instance.scrollTo === 'function')) continue;
    seen.add(instance); out.lenis.status = 'observed';
    out.lenis.instances.push({ source: `window.${name}`,
      ...fields(instance, ['animatedScroll', 'targetScroll', 'actualScroll', 'velocity', 'direction', 'progress', 'limit']),
      isScrolling: read(() => typeof instance.isScrolling === 'string' ? word(instance.isScrolling) :
        typeof instance.isScrolling === 'boolean' ? instance.isScrolling : null),
      ...fields(instance, ['isStopped', 'isLocked'], (value: unknown) => typeof value === 'boolean' ? value : null),
      options: { ...fields(read(() => instance.options), ['lerp', 'duration', 'wheelMultiplier', 'touchMultiplier']),
        ...fields(read(() => instance.options), ['orientation', 'gestureOrientation'], word),
        ...fields(read(() => instance.options), ['smoothWheel', 'syncTouch', 'infinite', 'autoRaf'],
          (value: unknown) => typeof value === 'boolean' ? value : null) } });
  }
  read(() => {
    const walker = document.createTreeWalker(document.documentElement, 1);
    let element = walker.currentNode as HTMLElement;
    while (element && out.dom.scanned < limits.nodes) {
      out.dom.scanned++;
      read(() => {
        const tag = element.tagName?.toLowerCase();
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
          rect.top < window.innerHeight && rect.left < window.innerWidth &&
          style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
        const bounds = fields(rect, ['x', 'y', 'width', 'height']);
        if (out.framerMotion.evidence.length < 8 && (element.hasAttribute('data-framer-name') ||
            element.hasAttribute('data-framer-component-type'))) {
          out.framerMotion.status = 'inferred'; out.framerMotion.evidence.push({ target: describe(element), kind: 'framer-dom-marker' });
        }
        if (['video', 'audio'].includes(tag) && out.media.length >= limits.media && !out.dom.truncatedCollections.includes('media')) out.dom.truncatedCollections.push('media');
        if (tag === 'canvas' && visible && out.canvases.length >= limits.canvases && !out.dom.truncatedCollections.includes('canvases')) out.dom.truncatedCollections.push('canvases');
        if (['video', 'audio'].includes(tag) && out.media.length < limits.media) {
          const quality = tag === 'video' ? call(element, 'getVideoPlaybackQuality') : null;
          out.media.push({ target: describe(element), kind: tag, visible, bounds,
            ...fields(element, ['currentTime', 'duration', 'playbackRate', 'readyState', 'networkState', 'videoWidth', 'videoHeight']),
            ...fields(element, ['paused', 'ended', 'seeking'], (value: unknown) => typeof value === 'boolean' ? value : null),
            frameCounters: fields(quality, ['totalVideoFrames', 'droppedVideoFrames', 'corruptedVideoFrames', 'creationTime']),
            frameClockUncertainty: 'currentTime is the media clock, not a presented-frame timestamp; counters do not prove pixel presentation.' });
        }
        if (tag === 'canvas' && visible && out.canvases.length < limits.canvases)
          out.canvases.push({ target: describe(element), visible, bounds, ...fields(element, ['width', 'height']),
            contextKind: 'unknown', uncertainty: 'No context acquisition or pixel read; visible bounds do not establish drawing or animation.' });
        if (((element.scrollHeight > element.clientHeight && /auto|scroll|overlay/.test(style.overflowY)) ||
           (element.scrollWidth > element.clientWidth && /auto|scroll|overlay/.test(style.overflowX)))) {
          if (out.scrollers.length >= limits.scrollers) {
            if (!out.dom.truncatedCollections.includes('scrollers')) out.dom.truncatedCollections.push('scrollers');
          } else out.scrollers.push({ target: describe(element), visible, bounds,
            ...fields(element, ['scrollTop', 'scrollLeft', 'scrollHeight', 'scrollWidth', 'clientHeight', 'clientWidth']),
            overflowX: word(style.overflowX), overflowY: word(style.overflowY) });
        }
      }, null, 'dom-element');
      element = walker.nextNode() as HTMLElement;
    }
    out.dom.truncated = Boolean(element);
  }, null, 'dom-scan');
  return out;
}
