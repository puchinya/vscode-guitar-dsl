import * as vm from 'vm';

type Listener = (event: any) => unknown;

class FakeClassList {
  private readonly values = new Set<string>();

  add(...names: string[]): void {
    for (const name of names) this.values.add(name);
  }

  remove(...names: string[]): void {
    for (const name of names) this.values.delete(name);
  }

  contains(name: string): boolean {
    return this.values.has(name);
  }

  toggle(name: string, force?: boolean): boolean {
    const next = force ?? !this.values.has(name);
    if (next) this.values.add(name);
    else this.values.delete(name);
    return next;
  }
}

class FakeElement {
  readonly classList = new FakeClassList();
  readonly style: Record<string, any> = {};
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  textContent = '';
  innerHTML = '';
  title = '';
  parentNode: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  rectTop = 200;
  readonly tagName: string;

  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.style.setProperty = (name: string, value: string): void => {
      this.style[name] = value;
    };
  }

  addEventListener(type: string, listener: Listener): void {
    const values = this.listeners.get(type) ?? [];
    values.push(listener);
    this.listeners.set(type, values);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
      this.dataset[key] = String(value);
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this;
    while (current) {
      if (selector.startsWith('.') && (current.getAttribute('class') ?? '').split(/\s+/).includes(selector.slice(1))) return current;
      current = current.parentNode;
    }
    return null;
  }

  contains(element: unknown): boolean {
    let current = element instanceof FakeElement ? element : null;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, before: FakeElement | null): FakeElement {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }

  removeChild(child: FakeElement): FakeElement {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  getBoundingClientRect(): { top: number; bottom: number; height: number } {
    return { top: this.rectTop, bottom: this.rectTop + 100, height: 100 };
  }

  async dispatch(type: string): Promise<void> {
    const event = { target: this, currentTarget: this };
    for (const listener of this.listeners.get(type) ?? []) await listener(event);
  }
}

class FakeAudioParam {
  value = 0;
  readonly events: Array<{ kind: string; value: number; time: number }> = [];

  setValueAtTime(value: number, time: number): void {
    this.value = value;
    this.events.push({ kind: 'set', value, time });
  }

  cancelScheduledValues(time: number): void {
    for (let index = this.events.length - 1; index >= 0; index--) {
      if (this.events[index].time >= time) this.events.splice(index, 1);
    }
    this.events.push({ kind: 'cancel', value: 0, time });
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.value = value;
    this.events.push({ kind: 'ramp', value, time });
  }
}

class FakeGainNode {
  readonly gain = new FakeAudioParam();
  connectedTo: unknown;
  disconnected = false;

  connect(destination: unknown): void {
    this.connectedTo = destination;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeOscillatorNode {
  readonly frequency = new FakeAudioParam();
  type = 'sine';
  startAt: number | undefined;
  stopAt: number | undefined;
  readonly stopCalls: number[] = [];
  connectedTo: unknown;
  disconnected = false;
  ended = false;
  onended: (() => void) | null = null;

  constructor(private readonly now: () => number) {}

  connect(destination: unknown): void {
    this.connectedTo = destination;
  }

  start(when = this.now()): void {
    this.startAt = when;
  }

  stop(when = this.now()): void {
    this.stopCalls.push(when);
    this.stopAt = Math.min(this.stopAt ?? Number.POSITIVE_INFINITY, when);
  }

  disconnect(): void {
    this.disconnected = true;
  }

  advanceTo(time: number): void {
    if (this.ended || this.stopAt === undefined || this.stopAt > time) return;
    this.finish();
  }

  finish(): void {
    if (this.ended) return;
    this.ended = true;
    this.onended?.();
  }
}

interface FakeInterval {
  callback: () => void;
  delay: number;
}

export interface FakePlaybackWebview {
  readonly body: FakeElement;
  readonly playbackData: Record<string, any>;
  readonly progressionData: Record<string, any> | undefined;
  readonly postedMessages: Record<string, unknown>[];
  click(id: string): Promise<void>;
  setRange(id: string, value: number): void;
  setChecked(id: string, value: boolean): void;
  change(id: string): Promise<void>;
  advanceAudioTime(seconds: number): void;
  runSchedulerTicks(): void;
  fireWindowEvent(name: string, event?: unknown): Promise<void>;
  windowListenerCount(name: string): number;
  sendPlaybackAction(action: string): Promise<void>;
  clickDisplayMode(mode: 'single' | 'spread' | 'web'): Promise<void>;
  runAnimationFrames(): void;
  readonly pendingAnimationFrameCount: number;
  setAnchorRectTop(top: number): void;
  setScrollHeight(height: number): void;
  manualScrollTo(y: number): void;
  scoreOverlayElementCount(mode?: 'page' | 'web'): number;
  activeOscillators(): FakeOscillatorNode[];
  scheduledOscillators(): FakeOscillatorNode[];
  readonly audioContextCount: number;
  readonly audioContextCloseCount: number;
  readonly intervalCount: number;
  readonly scrollY: number;
  readonly savedWebviewState: unknown;
  element(id: string): FakeElement;
  playbackAnchor(measureIndex: number): FakeElement | undefined;
  playbackPlayheadX(): number | null;
}

export function createFakePlaybackWebview(html: string, restoredState?: unknown): FakePlaybackWebview {
  const scripts = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
  const dataScript = scripts.find((match) => /\bid=["']playback-data["']/.test(match[1]));
  const progressionDataScript = scripts.find((match) => /\bid=["']progression-assistant-data["']/.test(match[1]));
  const executableScripts = scripts.filter((match) => !/\btype=["']application\/json["']/.test(match[1]));
  if (!dataScript || executableScripts.length === 0) throw new Error('Preview HTML must contain playback JSON and an executable inline script');

  const playbackData = JSON.parse(dataScript[2]) as Record<string, any>;
  const progressionData = progressionDataScript
    ? JSON.parse(progressionDataScript[2]) as Record<string, any>
    : undefined;
  const elements = new Map<string, FakeElement>();
  const playbackDataElement = new FakeElement();
  playbackDataElement.textContent = dataScript[2];
  elements.set('playback-data', playbackDataElement);
  if (progressionDataScript) {
    const progressionDataElement = new FakeElement();
    progressionDataElement.textContent = progressionDataScript[2];
    elements.set('progression-assistant-data', progressionDataElement);
  }

  const windowListeners = new Map<string, Array<(event?: unknown) => unknown>>();
  const documentListeners = new Map<string, Listener[]>();
  const intervals = new Map<number, FakeInterval>();
  const contexts: Array<InstanceType<typeof FakeAudioContext>> = [];
  let nextIntervalId = 1;
  let savedWebviewState = restoredState;
  let nextAnimationFrameId = 1;
  let scrollY = 0;
  let scrollHeight = 4000;
  const animationFrames = new Map<number, (time: number) => unknown>();

  class FakeAudioContext {
    currentTime = 0;
    state = 'running';
    readonly destination = {};
    readonly oscillators: FakeOscillatorNode[] = [];
    closeCalls = 0;

    constructor() {
      contexts.push(this);
    }

    createOscillator(): FakeOscillatorNode {
      const oscillator = new FakeOscillatorNode(() => this.currentTime);
      this.oscillators.push(oscillator);
      return oscillator;
    }

    createGain(): FakeGainNode {
      return new FakeGainNode();
    }

    async resume(): Promise<void> {
      this.state = 'running';
    }

    async close(): Promise<void> {
      this.closeCalls++;
      this.state = 'closed';
      for (const oscillator of this.oscillators) oscillator.finish();
    }

    advanceTo(time: number): void {
      this.currentTime = time;
      for (const oscillator of this.oscillators) oscillator.advanceTo(time);
    }
  }

  const body = new FakeElement();
  const bodyAttributes = /<body\b([^>]*)>/i.exec(html)?.[1] ?? '';
  for (const attribute of bodyAttributes.matchAll(/([\w:-]+)=["']([^"']*)["']/g)) {
    body.setAttribute(attribute[1], attribute[2]);
  }
  body.setAttribute('data-page-size', body.getAttribute('data-page-size') ?? 'A4');
  body.setAttribute('data-orientation', body.getAttribute('data-orientation') ?? 'portrait');
  const displayMode = /<body\b[^>]*\bdata-display-mode=["']([^"']+)["']/i.exec(html)?.[1] ?? 'single';
  body.setAttribute('data-display-mode', displayMode);
  const modeButtons: FakeElement[] = [];
  for (const match of html.matchAll(/<button\b([^>]*\bdata-mode=["']([^"']+)["'][^>]*)>/gi)) {
    const button = new FakeElement('button');
    for (const attribute of match[1].matchAll(/([\w:-]+)=["']([^"']*)["']/g)) {
      button.setAttribute(attribute[1], attribute[2]);
      if (attribute[1] === 'class') {
        for (const name of attribute[2].split(/\s+/)) if (name) button.classList.add(name);
      }
    }
    modeButtons.push(button);
  }
  const previewUiModeButtons: FakeElement[] = [];
  for (const match of html.matchAll(/<button\b([^>]*\bclass=["'][^"']*\bpreview-mode-choice\b[^"']*["'][^>]*)>/gi)) {
    const button = new FakeElement('button');
    for (const attribute of match[1].matchAll(/([\w:-]+)=["']([^"']*)["']/g)) {
      button.setAttribute(attribute[1], attribute[2]);
      if (attribute[1] === 'class') {
        for (const name of attribute[2].split(/\s+/)) if (name) button.classList.add(name);
      }
      if (attribute[1] === 'disabled') button.disabled = true;
      if (attribute[1] === 'id') elements.set(attribute[2], button);
    }
    previewUiModeButtons.push(button);
  }
  const modeSelect = new FakeElement('select');
  const modeSelectMatch = /<select\b([^>]*\bid=["']preview-mode-select["'][^>]*)>/i.exec(html);
  if (modeSelectMatch) {
    for (const attribute of modeSelectMatch[1].matchAll(/([\w:-]+)=["']([^"']*)["']/g)) {
      modeSelect.setAttribute(attribute[1], attribute[2]);
      if (attribute[1] === 'id') elements.set(attribute[2], modeSelect);
    }
  }
  const selectedMode = /<option\b[^>]*value=["'](normal|edit|practice)["'][^>]*selected[^>]*>/i.exec(html)?.[1];
  if (selectedMode) modeSelect.value = selectedMode;
  const anchors: FakeElement[] = [];
  const pageAnchors: FakeElement[] = [];
  const webAnchors: FakeElement[] = [];
  const systemElements: Array<{ mode: 'page' | 'web'; system: FakeElement }> = [];
  const webContainerStart = html.indexOf('<div class="web-score-container">');
  for (const match of html.matchAll(/<rect\b([^>]*\bclass=["']playback-measure-anchor["'][^>]*)\/?\s*>/gi)) {
    const anchor = new FakeElement('rect');
    const attributes = match[1];
    for (const attribute of attributes.matchAll(/([\w:-]+)=["']([^"']*)["']/g)) {
      anchor.setAttribute(attribute[1], attribute[2]);
    }
    const system = new FakeElement('g');
    system.setAttribute('class', 'system');
    system.appendChild(anchor);
    anchors.push(anchor);
    const mode = webContainerStart >= 0 && (match.index ?? -1) > webContainerStart ? 'web' : 'page';
    (mode === 'web' ? webAnchors : pageAnchors).push(anchor);
    systemElements.push({ mode, system });
  }
  const scrollRoot = { get scrollHeight() { return scrollHeight; } };
  const document = {
    body,
    scrollingElement: scrollRoot,
    documentElement: scrollRoot,
    getElementById(id: string): FakeElement {
      let element = elements.get(id);
      if (!element) {
        element = new FakeElement();
        elements.set(id, element);
      }
      return element;
    },
    querySelectorAll(selector: string): FakeElement[] {
      if (selector.includes('playback-measure-anchor')) {
        return selector.includes('.web-score-container') ? webAnchors : pageAnchors;
      }
      if (selector.includes('[data-mode]')) return modeButtons;
      return [];
    },
    querySelector(selector: string): FakeElement | null {
      if (selector === 'label[for="preview-edit-target"]') return new FakeElement('label');
      return null;
    },
    createElementNS(_namespace: string, tagName: string): FakeElement {
      return new FakeElement(tagName);
    },
    addEventListener(type: string, listener: Listener): void {
      const values = documentListeners.get(type) ?? [];
      values.push(listener);
      documentListeners.set(type, values);
    }
  };
  const window = {
    AudioContext: FakeAudioContext,
    innerHeight: 800,
    get scrollY() { return scrollY; },
    scrollTo(_x: number, y: number): void {
      scrollY = Math.max(0, Math.min(Math.max(0, scrollHeight - this.innerHeight), y));
      for (const listener of windowListeners.get('scroll') ?? []) listener({});
    },
    requestAnimationFrame(callback: (time: number) => unknown): number {
      const id = nextAnimationFrameId++;
      animationFrames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id: number): void {
      animationFrames.delete(id);
    },
    setInterval(callback: () => void, delay: number): number {
      const id = nextIntervalId++;
      intervals.set(id, { callback, delay });
      return id;
    },
    clearInterval(id: number): void {
      intervals.delete(id);
    },
    addEventListener(name: string, listener: (event?: unknown) => unknown): void {
      const values = windowListeners.get(name) ?? [];
      values.push(listener);
      windowListeners.set(name, values);
    },
    removeEventListener(name: string, listener: (event?: unknown) => unknown): void {
      const values = windowListeners.get(name) ?? [];
      windowListeners.set(name, values.filter(value => value !== listener));
    }
  };
  const postedMessages: Record<string, unknown>[] = [];
  const vscode = {
    getState: () => savedWebviewState,
    setState: (state: unknown) => { savedWebviewState = state; },
    postMessage: (message: Record<string, unknown>) => { postedMessages.push(message); return undefined; }
  };

  const runtimeContext = { window, document, acquireVsCodeApi: () => vscode };
  for (const script of executableScripts) {
    vm.runInNewContext(script[2], runtimeContext, { timeout: 1000 });
  }

  const allOscillators = () => contexts.flatMap((context) => context.oscillators);
  const getElement = (id: string) => document.getElementById(id);
  const applyModeRequestsSince = async (start: number): Promise<void> => {
    for (const message of postedMessages.slice(start)) {
      if (message.command !== 'previewUiModeRequest') continue;
      const response = {
        command: 'previewUiModeResult', success: true, mode: message.mode,
        documentUri: message.documentUri, documentVersion: message.documentVersion,
        previewGeneration: message.previewGeneration
      };
      for (const listener of windowListeners.get('message') ?? []) await listener({ data: response });
    }
  };

  return {
    body,
    playbackData,
    progressionData,
    postedMessages,
    click: async (id) => {
      const start = postedMessages.length;
      await getElement(id).dispatch('click');
      await applyModeRequestsSince(start);
    },
    setRange: (id, value) => { getElement(id).value = String(value); },
    setChecked: (id, value) => { getElement(id).checked = value; },
    change: async (id) => { await getElement(id).dispatch('change'); },
    advanceAudioTime: (seconds) => {
      for (const context of contexts) context.advanceTo(context.currentTime + seconds);
    },
    runSchedulerTicks: () => {
      for (const interval of Array.from(intervals.values())) interval.callback();
    },
    fireWindowEvent: async (name, event) => {
      for (const listener of windowListeners.get(name) ?? []) await listener(event);
    },
    windowListenerCount: (name) => windowListeners.get(name)?.length ?? 0,
    sendPlaybackAction: async (action) => {
      const start = postedMessages.length;
      for (const listener of windowListeners.get('message') ?? []) await listener({ data: { command: 'playbackAction', action } });
      await applyModeRequestsSince(start);
    },
    clickDisplayMode: async (mode) => {
      const button = modeButtons.find(candidate => candidate.getAttribute('data-mode') === mode);
      if (!button) throw new Error(`Missing display mode button: ${mode}`);
      await button.dispatch('click');
    },
    runAnimationFrames: () => {
      const frames = Array.from(animationFrames.values());
      animationFrames.clear();
      for (const callback of frames) callback(0);
    },
    setAnchorRectTop: (top) => {
      for (const anchor of anchors) anchor.rectTop = top;
    },
    setScrollHeight: (height) => { scrollHeight = height; },
    manualScrollTo: (y) => {
      scrollY = Math.max(0, Math.min(Math.max(0, scrollHeight - window.innerHeight), y));
      for (const listener of windowListeners.get('scroll') ?? []) listener({});
    },
    scoreOverlayElementCount: (mode) => systemElements.reduce((count, entry) => count + (mode && entry.mode !== mode ? 0 : entry.system.children.filter(child => {
      const className = child.getAttribute('class') ?? '';
      return className === 'playback-highlight' || className === 'playback-playhead';
    }).length), 0),
    playbackAnchor: (measureIndex) => anchors.find(anchor => Number(anchor.getAttribute('data-measure-index')) === measureIndex),
    playbackPlayheadX: () => {
      const playhead = systemElements.flatMap(entry => entry.system.children).find(child => child.getAttribute('class') === 'playback-playhead');
      const x = playhead?.getAttribute('x1');
      return x === null || x === undefined ? null : Number(x);
    },
    activeOscillators: () => allOscillators().filter((oscillator) => !oscillator.disconnected && !oscillator.ended),
    scheduledOscillators: allOscillators,
    get audioContextCount() { return contexts.length; },
    get audioContextCloseCount() { return contexts.reduce((count, context) => count + context.closeCalls, 0); },
    get intervalCount() { return intervals.size; },
    get scrollY() { return scrollY; },
    get pendingAnimationFrameCount() { return animationFrames.size; },
    get savedWebviewState() { return savedWebviewState; },
    element: getElement
  };
}
