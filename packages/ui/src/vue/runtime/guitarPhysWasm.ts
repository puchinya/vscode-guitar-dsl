/**
 * soraotoDSL Plugin ABI 1.0 (`soraoto.plugin.v1`) TypeScript host wrapper for `guitar-phys.wasm`.
 * Works identically in browsers, VS Code webviews, opaque-origin iframes, and Node.js.
 */

export const SORAOTO_ABI_VERSION = 0x00010000;
export const SORAOTO_OK = 0;

const SORAOTO_CONTROL_CONFIGURE = 2;
const SORAOTO_CONTROL_GET_PARAMETER_SNAPSHOT = 4;
const SORAOTO_CONTROL_LOAD_FACTORY_PRESET = 10;

const SORAOTO_EVENT_NOTE_ON = 1;
const SORAOTO_EVENT_NOTE_OFF = 2;
const SORAOTO_EVENT_NOTE_EXPRESSION = 3;
const SORAOTO_EVENT_CONTROLLER = 4;
const SORAOTO_EVENT_NOTE_EXPRESSION_INT = 11;

export const SORAOTO_EXPR_PITCH = 1;
export const SORAOTO_EXPR_PRESSURE = 2;
export const SORAOTO_EXPR_TIMBRE = 3;
export const SORAOTO_EXPR_BRIGHTNESS = 6;
export const SORAOTO_EXPR_VIBRATO = 7;

const EXPR_GUITAR_STRING = 0x00010001;
const EXPR_GUITAR_FRET = 0x00010002;
const EXPR_PICK_DIRECTION = 0x00010003;
const EXPR_HARMONIC_NODE = 0x00010004;

export const CC_PALM_MUTE = 1;
export const CC_LET_RING = 2;
export const CC_DAMPER = 3;
export const CC_PICK_POSITION = 4;

export const enum GuitarArticulation {
  Normal = 1,
  Hammer = 2,
  Pull = 3,
  Slide = 4,
  Gliss = 5,
  Bend = 6,
  Vibrato = 7,
  Mute = 8,
  PalmMute = 9,
  Harmonic = 10,
  DeadNote = 11,
  Brush = 12,
  LetRing = 13,
  Staccato = 14,
  Accent = 15
}

export const enum GuitarPickDirection {
  Auto = 0,
  Down = 1,
  Up = 2,
  Finger = 3,
  Thumb = 4
}

export const enum GuitarFactoryPreset {
  SteelDreadnought = 1,
  SteelFingerstyle = 2,
  SteelBrightPick = 3
}

export const enum GuitarPhysTuningPreset {
  Standard = 0,
  DropD = 1,
  Dadgad = 2,
  OpenG = 3,
  OpenD = 4
}

export const enum GuitarParamId {
  MasterGain = 1,
  GuitarModel = 2,
  StringMode = 3,
  TuningPreset = 4,
  Capo = 5,
  PickPosition = 6,
  PickHardness = 7,
  PickNoise = 8,
  FingerMix = 9,
  FretBuzz = 10,
  SqueakLevel = 11,
  StringDamping = 12,
  Inharmonicity = 13,
  PalmMuteDepth = 14,
  PitchGlide = 15,
  SympatheticLevel = 16,
  TuningDrift = 17,
  PolarizationCoupling = 18,
  BodySize = 19,
  BodyMix = 20,
  BodyAirResonance = 21,
  BodyBrightness = 22,
  StereoWidth = 23,
  MicBlend = 24,
  VibratoRate = 25,
  VibratoDepth = 26
}

export interface ResolvedGuitarPhysTuning {
  readonly preset: GuitarPhysTuningPreset;
  readonly isCustom: boolean;
}

const PRESET_OPEN_MIDI: ReadonlyArray<{ readonly preset: GuitarPhysTuningPreset; readonly name: string; readonly openMidi: readonly number[] }> = [
  { preset: GuitarPhysTuningPreset.Standard, name: 'standard', openMidi: [40, 45, 50, 55, 59, 64] },
  { preset: GuitarPhysTuningPreset.DropD, name: 'drop d', openMidi: [38, 45, 50, 55, 59, 64] },
  { preset: GuitarPhysTuningPreset.Dadgad, name: 'dadgad', openMidi: [38, 45, 50, 55, 57, 62] },
  { preset: GuitarPhysTuningPreset.OpenG, name: 'open g', openMidi: [38, 43, 50, 55, 59, 62] },
  { preset: GuitarPhysTuningPreset.OpenD, name: 'open d', openMidi: [38, 45, 50, 54, 57, 62] }
];

/**
 * Maps a GuitarDSL tuning descriptor (preset name and/or 6-string open MIDI array `[s6..s1]`)
 * onto `guitar-phys` v0.1.3's `TuningPreset` enum. Non-preset custom tunings are explicitly
 * flagged with `isCustom: true` so the engine does not silently resonate in an unrelated tuning.
 */
export function resolveGuitarPhysTuningPreset(
  tuning?: { readonly preset?: string; readonly openMidi?: readonly number[] }
): ResolvedGuitarPhysTuning {
  if (!tuning) return { preset: GuitarPhysTuningPreset.Standard, isCustom: false };
  if (typeof tuning.preset === 'string') {
    const normalized = tuning.preset.trim().replace(/\s+/g, ' ').toLowerCase();
    const byName = PRESET_OPEN_MIDI.find(entry => entry.name === normalized);
    if (byName) return { preset: byName.preset, isCustom: false };
  }
  if (Array.isArray(tuning.openMidi) && tuning.openMidi.length === 6) {
    const byPitches = PRESET_OPEN_MIDI.find(entry =>
      entry.openMidi.every((midi, index) => tuning.openMidi![index] === midi)
    );
    if (byPitches) return { preset: byPitches.preset, isCustom: false };
    return { preset: GuitarPhysTuningPreset.Standard, isCustom: true };
  }
  return { preset: GuitarPhysTuningPreset.Standard, isCustom: false };
}

export type GuitarParamSpec = {
  readonly id: GuitarParamId;
  readonly plainValue: number;
};

export type GuitarPhysRealtimeEvent =
  | {
    readonly kind: 'noteOn';
    readonly sampleOffset: number;
    readonly eventId: number;
    readonly pitchSemitones: number;
    readonly velocity: number;
    readonly articulation: GuitarArticulation;
    readonly string?: number;
    readonly fret?: number;
    readonly pickDirection?: GuitarPickDirection;
    readonly harmonicNode?: number;
  }
  | {
    readonly kind: 'noteOff';
    readonly sampleOffset: number;
    readonly eventId: number;
    readonly releaseVelocity?: number;
  }
  | {
    readonly kind: 'vibrato';
    readonly sampleOffset: number;
    readonly eventId: number;
    readonly depthNorm: number;
  }
  | {
    readonly kind: 'controller';
    readonly sampleOffset: number;
    readonly controllerId: number;
    readonly value: number;
  };

interface GuitarPhysExports {
  readonly memory: WebAssembly.Memory;
  soraoto_plugin_abi_version(): number;
  soraoto_plugin_init(hostAbi: number): number;
  soraoto_plugin_terminate(): void;
  soraoto_alloc(size: number, align: number): number;
  soraoto_free(ptr: number, size: number, align: number): void;
  soraoto_plugin_control(opcode: number, reqPtr: number, reqLen: number, resPtr: number, resCap: number): number;
  soraoto_plugin_activate(): number;
  soraoto_plugin_deactivate(): void;
  soraoto_plugin_start_processing(): number;
  soraoto_plugin_stop_processing(): void;
  soraoto_plugin_process(processBlockPtr: number): number;
  soraoto_plugin_reset(): void;
  soraoto_plugin_latency_samples(): number;
  soraoto_plugin_tail_samples(): bigint;
}

const QUANTUM_FRAMES = 128;
const MAX_RAW_EVENTS_PER_QUANTUM = 512;
const MAX_PARAMS_PER_BLOCK = 32;
const EVENT_SIZE = 64;
const PARAM_SIZE = 24;

function cborHead(major: number, value: number): Uint8Array {
  if (value < 24) return Uint8Array.from([(major << 5) | value]);
  if (value <= 0xff) return Uint8Array.from([(major << 5) | 24, value]);
  if (value <= 0xffff) return Uint8Array.from([(major << 5) | 25, value >> 8, value & 0xff]);
  throw new RangeError(`CBOR value out of range: ${value}`);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, item) => sum + item.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const item of arrays) {
    out.set(item, offset);
    offset += item.length;
  }
  return out;
}

function cborText(value: string): Uint8Array {
  const encoded = new TextEncoder().encode(value);
  return concatBytes(cborHead(3, encoded.length), encoded);
}

function cborFloat64(value: number): Uint8Array {
  const out = new Uint8Array(9);
  out[0] = 0xfb;
  new DataView(out.buffer).setFloat64(1, value, false);
  return out;
}

function encodeConfigure(sampleRate: number, maxFrames: number): Uint8Array {
  return concatBytes(
    cborHead(5, 2),
    cborText('max_frames'),
    cborHead(0, maxFrames),
    cborText('sample_rate'),
    cborFloat64(sampleRate)
  );
}

function encodePresetRequest(presetId: GuitarFactoryPreset): Uint8Array {
  return concatBytes(cborHead(5, 1), cborText('preset_id'), cborHead(0, presetId));
}

export function paramPlainToNormalized(id: GuitarParamId, plain: number): number {
  // Enum / Int parameters in guitar-phys-wasm decode via floor(norm * count); use bucket centers.
  switch (id) {
    case GuitarParamId.GuitarModel: {
      const idx = Math.max(0, Math.min(2, Math.round(plain)));
      return (idx + 0.5) / 3;
    }
    case GuitarParamId.StringMode: {
      const idx = Math.max(0, Math.min(1, Math.round(plain)));
      return (idx + 0.5) / 2;
    }
    case GuitarParamId.TuningPreset: {
      const idx = Math.max(0, Math.min(4, Math.round(plain)));
      return (idx + 0.5) / 5;
    }
    case GuitarParamId.Capo: {
      const idx = Math.max(0, Math.min(12, Math.round(plain)));
      return (idx + 0.5) / 13;
    }
    default:
      break;
  }
  let min = 0;
  let max = 1;
  switch (id) {
    case GuitarParamId.PickPosition:
      min = 0.05;
      max = 0.50;
      break;
    case GuitarParamId.TuningDrift:
      min = 0.0;
      max = 15.0;
      break;
    case GuitarParamId.VibratoRate:
      min = 1.0;
      max = 10.0;
      break;
    case GuitarParamId.VibratoDepth:
      min = 0.0;
      max = 80.0;
      break;
    default:
      min = 0.0;
      max = 1.0;
      break;
  }
  const normalized = (plain - min) / (max - min);
  return Number.isFinite(normalized) ? Math.max(0, Math.min(1, normalized)) : 0;
}

/** Decode the canonical CBOR parameter snapshot emitted by `soraoto_plugin_control(4)`. */
function decodeParameterSnapshotCbor(bytes: Uint8Array): Map<number, number> {
  const result = new Map<number, number>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const decoder = new TextDecoder();

  const readUint = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) return bytes[pos++]!;
    if (ai === 25) { const v = view.getUint16(pos, false); pos += 2; return v; }
    if (ai === 26) { const v = view.getUint32(pos, false); pos += 4; return v; }
    throw new Error(`Unsupported CBOR uint ai=${ai}`);
  };
  const readValue = (): unknown => {
    const head = bytes[pos++]!;
    const major = head >> 5;
    const ai = head & 0x1f;
    if (major === 0) return readUint(ai);
    if (major === 3) {
      const len = readUint(ai);
      const text = decoder.decode(bytes.subarray(pos, pos + len));
      pos += len;
      return text;
    }
    if (major === 4) {
      const len = readUint(ai);
      const arr: unknown[] = [];
      for (let i = 0; i < len; i++) arr.push(readValue());
      return arr;
    }
    if (major === 5) {
      const len = readUint(ai);
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < len; i++) {
        const key = String(readValue());
        obj[key] = readValue();
      }
      return obj;
    }
    if (head === 0xfb) {
      const val = view.getFloat64(pos, false);
      pos += 8;
      return val;
    }
    if (head === 0xf6) return null;
    throw new Error(`Unsupported CBOR head=0x${head.toString(16)}`);
  };

  const root = readValue() as { values?: Array<{ parameter_id?: number; value?: { normalized?: number } }> };
  for (const entry of root?.values ?? []) {
    if (typeof entry?.parameter_id === 'number' && typeof entry?.value?.normalized === 'number') {
      result.set(entry.parameter_id, entry.value.normalized);
    }
  }
  return result;
}

let cachedModule: WebAssembly.Module | undefined;
let loadingModulePromise: Promise<WebAssembly.Module> | undefined;
let pendingBytes: Uint8Array | undefined;
let bytesWaiters: Array<{ resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void }> = [];

/** Inject raw `guitar-phys.wasm` bytes (used by opaque Web Preview iframes and Node unit tests). */
export function setGuitarPhysWasmBytes(source: ArrayBuffer | Uint8Array): void {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  if (bytes.byteLength === 0) return;
  pendingBytes = bytes;
  const waiters = bytesWaiters;
  bytesWaiters = [];
  for (const waiter of waiters) waiter.resolve(bytes);
}

/** Reset the cached WASM module (intended for automated tests). */
export function resetGuitarPhysWasmCacheForTests(): void {
  cachedModule = undefined;
  loadingModulePromise = undefined;
  pendingBytes = undefined;
  const waiters = bytesWaiters;
  bytesWaiters = [];
  for (const waiter of waiters) waiter.reject(new Error('GuitarPhys WASM cache reset'));
}

function resolveWasmUrl(): string | undefined {
  const globalWindow = typeof window !== 'undefined'
    ? (window as Window & { guitarDslSynthWasmUrl?: string; guitarDslSynthWasmViaPostMessage?: boolean })
    : undefined;
  if (globalWindow?.guitarDslSynthWasmViaPostMessage) return undefined;
  if (typeof globalWindow?.guitarDslSynthWasmUrl === 'string' && globalWindow.guitarDslSynthWasmUrl.length > 0) {
    return globalWindow.guitarDslSynthWasmUrl;
  }
  if (typeof globalThis.fetch === 'function' && typeof globalWindow?.location?.protocol === 'string'
    && (globalWindow.location.protocol === 'http:' || globalWindow.location.protocol === 'https:')) {
    return '/guitar-phys.wasm';
  }
  return undefined;
}

function waitForInjectedBytes(timeoutMs = 5000): Promise<Uint8Array> {
  if (pendingBytes) return Promise.resolve(pendingBytes);
  return new Promise<Uint8Array>((resolve, reject) => {
    const entry = {
      resolve: (bytes: Uint8Array) => {
        clearTimeout(timer);
        resolve(bytes);
      },
      reject: (error: Error) => {
        clearTimeout(timer);
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      bytesWaiters = bytesWaiters.filter(item => item !== entry);
      reject(new Error('Timed out waiting for guitar-phys.wasm bytes'));
    }, timeoutMs);
    bytesWaiters.push(entry);
    if (typeof window !== 'undefined') {
      const host = window as Window & { guitarDslPostHostMessage?: (msg: unknown) => unknown };
      host.guitarDslPostHostMessage?.({ command: 'requestSynthWasm' });
    }
  });
}

/** Load and compile the standalone `guitar-phys.wasm` module once per realm. */
export async function loadGuitarPhysWasmModule(): Promise<WebAssembly.Module> {
  if (cachedModule) return cachedModule;
  if (loadingModulePromise) return loadingModulePromise;
  const load = (async () => {
    if (typeof WebAssembly === 'undefined' || typeof WebAssembly.compile !== 'function') {
      throw new Error('WebAssembly is unavailable');
    }
    let bytes: Uint8Array;
    if (pendingBytes) {
      bytes = pendingBytes;
    } else {
      const url = resolveWasmUrl();
      if (url && typeof globalThis.fetch === 'function') {
        const response = await globalThis.fetch(url);
        if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
        pendingBytes = bytes;
      } else {
        bytes = await waitForInjectedBytes();
      }
    }
    const bufferCopy = new Uint8Array(bytes.byteLength);
    bufferCopy.set(bytes);
    const compiled = await WebAssembly.compile(bufferCopy);
    cachedModule = compiled;
    return compiled;
  })();
  loadingModulePromise = load;
  try {
    return await load;
  } catch (error) {
    if (loadingModulePromise === load) loadingModulePromise = undefined;
    throw error;
  }
}

/** Synchronous check for an already compiled or injected WASM module. */
export function hasGuitarPhysWasmSource(): boolean {
  return cachedModule !== undefined || pendingBytes !== undefined || resolveWasmUrl() !== undefined
    || Boolean(typeof window !== 'undefined' && (window as Window & { guitarDslSynthWasmViaPostMessage?: boolean }).guitarDslSynthWasmViaPostMessage);
}

/**
 * One isolated 6-string `GuitarPhys` engine instance backed by `guitar-phys.wasm`.
 */
export class GuitarPhysInstance {
  private readonly ex: GuitarPhysExports;
  private readonly pbPtr: number;
  private readonly outBusPtr: number;
  private readonly chTablePtr: number;
  private readonly outLPtr: number;
  private readonly outRPtr: number;
  private readonly evPtr: number;
  private readonly paramPtr: number;
  private activeParams: GuitarParamSpec[];
  private disposed = false;
  private silent = true;

  constructor(
    module: WebAssembly.Module,
    sampleRate: number,
    preset: GuitarFactoryPreset,
    initialParams: readonly GuitarParamSpec[] = []
  ) {
    const instance = new WebAssembly.Instance(module, {});
    this.ex = instance.exports as unknown as GuitarPhysExports;
    this.activeParams = [...initialParams];

    if ((this.ex.soraoto_plugin_abi_version() >>> 0) !== SORAOTO_ABI_VERSION) {
      throw new Error('Incompatible guitar-phys ABI version');
    }
    if (this.ex.soraoto_plugin_init(SORAOTO_ABI_VERSION) !== SORAOTO_OK) {
      throw new Error('Failed to initialize guitar-phys plugin');
    }

    const clampedRate = Math.max(8000, Math.min(192000, Number.isFinite(sampleRate) ? sampleRate : 48000));
    const cfg = encodeConfigure(clampedRate, QUANTUM_FRAMES);
    const cfgPtr = this.ex.soraoto_alloc(cfg.length, 8) >>> 0;
    if (cfgPtr === 0) throw new Error('Failed to allocate configure buffer');
    this.mem().set(cfg, cfgPtr);
    const cfgResult = this.ex.soraoto_plugin_control(SORAOTO_CONTROL_CONFIGURE, cfgPtr, cfg.length, 0, 0);
    this.ex.soraoto_free(cfgPtr, cfg.length, 8);
    if (cfgResult !== SORAOTO_OK) throw new Error(`Failed to configure guitar-phys: ${cfgResult}`);

    const presetReq = encodePresetRequest(preset);
    const presetPtr = this.ex.soraoto_alloc(presetReq.length, 8) >>> 0;
    if (presetPtr === 0) throw new Error('Failed to allocate preset buffer');
    this.mem().set(presetReq, presetPtr);
    const presetResult = this.ex.soraoto_plugin_control(SORAOTO_CONTROL_LOAD_FACTORY_PRESET, presetPtr, presetReq.length, 0, 0);
    this.ex.soraoto_free(presetPtr, presetReq.length, 8);
    if (presetResult !== SORAOTO_OK) throw new Error(`Failed to load guitar-phys preset ${preset}: ${presetResult}`);

    this.pbPtr = this.ex.soraoto_alloc(176, 16) >>> 0;
    this.outBusPtr = this.ex.soraoto_alloc(32, 16) >>> 0;
    this.chTablePtr = this.ex.soraoto_alloc(8, 8) >>> 0;
    this.outLPtr = this.ex.soraoto_alloc(QUANTUM_FRAMES * 4, 16) >>> 0;
    this.outRPtr = this.ex.soraoto_alloc(QUANTUM_FRAMES * 4, 16) >>> 0;
    this.evPtr = this.ex.soraoto_alloc(MAX_RAW_EVENTS_PER_QUANTUM * EVENT_SIZE, 16) >>> 0;
    this.paramPtr = this.ex.soraoto_alloc(MAX_PARAMS_PER_BLOCK * PARAM_SIZE, 16) >>> 0;
    if (!this.pbPtr || !this.outBusPtr || !this.chTablePtr || !this.outLPtr || !this.outRPtr || !this.evPtr || !this.paramPtr) {
      throw new Error('Failed to allocate guitar-phys processing arena');
    }

    if (this.ex.soraoto_plugin_activate() !== SORAOTO_OK) {
      throw new Error('Failed to activate guitar-phys plugin');
    }
    if (this.ex.soraoto_plugin_start_processing() !== SORAOTO_OK) {
      throw new Error('Failed to start guitar-phys processing');
    }

    const dv = this.dv();
    dv.setUint32(this.chTablePtr, this.outLPtr, true);
    dv.setUint32(this.chTablePtr + 4, this.outRPtr, true);
    dv.setUint32(this.outBusPtr, 2, true);
    dv.setUint32(this.outBusPtr + 4, 2, true);
    dv.setUint32(this.outBusPtr + 8, this.chTablePtr, true);
    dv.setUint32(this.outBusPtr + 12, 0, true);

    this.applyActiveParams();
  }

  get isSilent(): boolean {
    return this.silent;
  }

  /** Render `frameCount` stereo samples into `outL`/`outR` starting at `outOffset`. */
  renderFrames(
    frameCount: number,
    events: readonly GuitarPhysRealtimeEvent[],
    outL: Float32Array,
    outR: Float32Array,
    outOffset = 0
  ): boolean {
    if (this.disposed || frameCount <= 0) return true;
    if (this.silent && events.length === 0) {
      outL.fill(0, outOffset, outOffset + frameCount);
      outR.fill(0, outOffset, outOffset + frameCount);
      return true;
    }

    const sortedEvents = events.length > 1
      ? [...events].sort((left, right) => left.sampleOffset - right.sampleOffset)
      : events;

    let eventCursor = 0;
    let rendered = 0;
    let allSilent = true;

    while (rendered < frameCount) {
      const quantum = Math.min(QUANTUM_FRAMES, frameCount - rendered);
      const qEnd = rendered + quantum;
      let rawCount = 0;

      while (eventCursor < sortedEvents.length && sortedEvents[eventCursor]!.sampleOffset < qEnd) {
        const ev = sortedEvents[eventCursor]!;
        eventCursor++;
        const localOffset = Math.max(0, Math.min(quantum - 1, Math.trunc(ev.sampleOffset - rendered)));
        rawCount = this.writeEvent(ev, localOffset, rawCount);
      }

      if (this.silent && rawCount === 0) {
        outL.fill(0, outOffset + rendered, outOffset + qEnd);
        outR.fill(0, outOffset + rendered, outOffset + qEnd);
        rendered = qEnd;
        continue;
      }

      const mem = this.mem();
      const dv = this.dv();
      mem.fill(0, this.pbPtr, this.pbPtr + 176);
      dv.setUint32(this.pbPtr, 176, true);
      dv.setUint32(this.pbPtr + 4, SORAOTO_ABI_VERSION, true);
      dv.setUint32(this.pbPtr + 8, quantum, true);
      dv.setUint32(this.pbPtr + 24, this.outBusPtr, true);
      dv.setUint32(this.pbPtr + 28, 1, true);
      if (rawCount > 0) {
        dv.setUint32(this.pbPtr + 32, this.evPtr, true);
        dv.setUint32(this.pbPtr + 36, rawCount, true);
      }

      const status = this.ex.soraoto_plugin_process(this.pbPtr);
      if (status !== SORAOTO_OK) {
        throw new Error(`guitar-phys process error: ${status}`);
      }

      const statusFlags = this.dv().getUint32(this.pbPtr + 152, true);
      this.silent = (statusFlags & 1) !== 0;
      if (!this.silent) allSilent = false;

      const blockL = new Float32Array(this.ex.memory.buffer, this.outLPtr, quantum);
      const blockR = new Float32Array(this.ex.memory.buffer, this.outRPtr, quantum);
      outL.set(blockL, outOffset + rendered);
      outR.set(blockR, outOffset + rendered);
      rendered = qEnd;
    }

    return allSilent;
  }

  /** Update stored parameters and apply them immediately via a 0-frame process block. */
  setParameters(params: readonly GuitarParamSpec[]): void {
    if (this.disposed) return;
    const merged = new Map<GuitarParamId, number>();
    for (const spec of this.activeParams) merged.set(spec.id, spec.plainValue);
    for (const spec of params) merged.set(spec.id, spec.plainValue);
    this.activeParams = Array.from(merged, ([id, plainValue]) => ({ id, plainValue }));
    this.applyActiveParams();
  }

  /** Query the WASM engine's current normalized parameter snapshot via ABI control opcode 4. */
  readParameterSnapshot(): ReadonlyMap<number, number> {
    if (this.disposed) return new Map();
    this.ex.soraoto_plugin_stop_processing();
    try {
      const nullPtr = this.ex.soraoto_alloc(1, 8) >>> 0;
      if (!nullPtr) throw new Error('Failed to allocate snapshot request');
      this.mem()[nullPtr] = 0xf6;
      const need = this.ex.soraoto_plugin_control(SORAOTO_CONTROL_GET_PARAMETER_SNAPSHOT, nullPtr, 1, 0, 0);
      if (need <= 0) {
        this.ex.soraoto_free(nullPtr, 1, 8);
        throw new Error(`Parameter snapshot size query failed: ${need}`);
      }
      const resPtr = this.ex.soraoto_alloc(need, 8) >>> 0;
      if (!resPtr) {
        this.ex.soraoto_free(nullPtr, 1, 8);
        throw new Error('Failed to allocate snapshot response');
      }
      const written = this.ex.soraoto_plugin_control(SORAOTO_CONTROL_GET_PARAMETER_SNAPSHOT, nullPtr, 1, resPtr, need);
      const copy = written > 0 ? this.mem().slice(resPtr, resPtr + written) : new Uint8Array(0);
      this.ex.soraoto_free(resPtr, need, 8);
      this.ex.soraoto_free(nullPtr, 1, 8);
      return decodeParameterSnapshotCbor(copy);
    } finally {
      this.ex.soraoto_plugin_start_processing();
    }
  }

  /** Reset internal string waveguides, body convolver, and room tail cleanly. */
  reset(): void {
    if (this.disposed) return;
    this.ex.soraoto_plugin_stop_processing();
    this.ex.soraoto_plugin_reset();
    this.ex.soraoto_plugin_start_processing();
    this.applyActiveParams();
    this.silent = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.ex.soraoto_plugin_stop_processing();
      this.ex.soraoto_plugin_reset();
      this.ex.soraoto_plugin_deactivate();
      this.ex.soraoto_plugin_terminate();
    } catch { /* already terminated */ }
  }

  private mem(): Uint8Array {
    return new Uint8Array(this.ex.memory.buffer);
  }

  private dv(): DataView {
    return new DataView(this.ex.memory.buffer);
  }

  private applyActiveParams(): void {
    if (this.activeParams.length === 0) return;
    const count = Math.min(MAX_PARAMS_PER_BLOCK, this.activeParams.length);
    const mem = this.mem();
    const dv = this.dv();
    for (let i = 0; i < count; i++) {
      const spec = this.activeParams[i]!;
      const base = this.paramPtr + i * PARAM_SIZE;
      mem.fill(0, base, base + PARAM_SIZE);
      dv.setUint32(base, spec.id, true);
      dv.setUint32(base + 4, 0, true);
      dv.setFloat64(base + 8, paramPlainToNormalized(spec.id, spec.plainValue), true);
      dv.setBigUint64(base + 16, 0n, true);
    }
    mem.fill(0, this.pbPtr, this.pbPtr + 176);
    dv.setUint32(this.pbPtr, 176, true);
    dv.setUint32(this.pbPtr + 4, SORAOTO_ABI_VERSION, true);
    dv.setUint32(this.pbPtr + 8, 0, true);
    dv.setUint32(this.pbPtr + 24, this.outBusPtr, true);
    dv.setUint32(this.pbPtr + 28, 1, true);
    dv.setUint32(this.pbPtr + 56, this.paramPtr, true);
    dv.setUint32(this.pbPtr + 60, count, true);
    this.ex.soraoto_plugin_process(this.pbPtr);
  }

  private writeEvent(ev: GuitarPhysRealtimeEvent, sampleOffset: number, rawCount: number): number {
    const mem = this.mem();
    const dv = this.dv();
    const writeExprInt = (slot: number, eventId: number, exprId: number, value: number): number => {
      if (slot >= MAX_RAW_EVENTS_PER_QUANTUM) return slot;
      const base = this.evPtr + slot * EVENT_SIZE;
      mem.fill(0, base, base + EVENT_SIZE);
      dv.setUint16(base, SORAOTO_EVENT_NOTE_EXPRESSION_INT, true);
      dv.setUint32(base + 4, EVENT_SIZE, true);
      dv.setUint32(base + 8, 1, true);
      dv.setUint32(base + 12, sampleOffset, true);
      dv.setBigUint64(base + 16, BigInt(eventId), true);
      dv.setUint32(base + 24, exprId, true);
      dv.setBigInt64(base + 32, BigInt(Math.trunc(value)), true);
      return slot + 1;
    };

    if (ev.kind === 'noteOn') {
      const needed = 1
        + (ev.string !== undefined ? 1 : 0)
        + (ev.fret !== undefined ? 1 : 0)
        + (ev.pickDirection !== undefined ? 1 : 0)
        + (ev.harmonicNode !== undefined && ev.harmonicNode > 0 ? 1 : 0);
      if (rawCount + needed > MAX_RAW_EVENTS_PER_QUANTUM) return rawCount;
      const base = this.evPtr + rawCount * EVENT_SIZE;
      mem.fill(0, base, base + EVENT_SIZE);
      dv.setUint16(base, SORAOTO_EVENT_NOTE_ON, true);
      dv.setUint32(base + 4, EVENT_SIZE, true);
      dv.setUint32(base + 8, 1, true);
      dv.setUint32(base + 12, sampleOffset, true);
      dv.setBigUint64(base + 16, BigInt(ev.eventId), true);
      dv.setFloat64(base + 24, ev.pitchSemitones, true);
      dv.setFloat32(base + 32, Math.max(0.05, Math.min(1.0, ev.velocity)), true);
      dv.setUint32(base + 44, ev.articulation, true);
      let next = rawCount + 1;
      if (ev.string !== undefined) next = writeExprInt(next, ev.eventId, EXPR_GUITAR_STRING, ev.string);
      if (ev.fret !== undefined) next = writeExprInt(next, ev.eventId, EXPR_GUITAR_FRET, ev.fret);
      if (ev.pickDirection !== undefined) next = writeExprInt(next, ev.eventId, EXPR_PICK_DIRECTION, ev.pickDirection);
      if (ev.harmonicNode !== undefined && ev.harmonicNode > 0) {
        next = writeExprInt(next, ev.eventId, EXPR_HARMONIC_NODE, ev.harmonicNode);
      }
      return next;
    }

    if (rawCount >= MAX_RAW_EVENTS_PER_QUANTUM) return rawCount;
    const base = this.evPtr + rawCount * EVENT_SIZE;
    mem.fill(0, base, base + EVENT_SIZE);
    dv.setUint32(base + 4, EVENT_SIZE, true);
    dv.setUint32(base + 8, 1, true);
    dv.setUint32(base + 12, sampleOffset, true);

    if (ev.kind === 'noteOff') {
      dv.setUint16(base, SORAOTO_EVENT_NOTE_OFF, true);
      dv.setBigUint64(base + 16, BigInt(ev.eventId), true);
      dv.setFloat32(base + 32, ev.releaseVelocity ?? 0.45, true);
      return rawCount + 1;
    }

    if (ev.kind === 'vibrato') {
      dv.setUint16(base, SORAOTO_EVENT_NOTE_EXPRESSION, true);
      dv.setBigUint64(base + 16, BigInt(ev.eventId), true);
      dv.setUint32(base + 24, SORAOTO_EXPR_VIBRATO, true);
      dv.setFloat64(base + 32, Math.max(0, Math.min(1, ev.depthNorm)), true);
      return rawCount + 1;
    }

    dv.setUint16(base, SORAOTO_EVENT_CONTROLLER, true);
    dv.setBigUint64(base + 16, 0n, true);
    dv.setUint32(base + 24, ev.controllerId, true);
    dv.setFloat64(base + 32, Math.max(0, Math.min(1, ev.value)), true);
    return rawCount + 1;
  }
}
