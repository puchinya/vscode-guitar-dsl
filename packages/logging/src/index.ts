export const LOG_LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type LogLevel = typeof LOG_LEVELS[number];

export const LOG_CATEGORIES = [
  'App', 'Workspace', 'Storage', 'Compiler', 'Preview', 'Playback', 'Inspector', 'PDF', 'AudioMIR', 'PWA', 'System',
  'DriveOAuth', 'DriveSession', 'DrivePicker', 'DriveFiles', 'DriveAppData', 'DriveHTTP', 'Logger'
] as const;
export type LogCategory = typeof LOG_CATEGORIES[number];

export const SAFE_OPERATIONS = [
  'app.start', 'app.version', 'workspace.start', 'workspace.resume', 'workspace.suspend', 'storage.open', 'storage.read',
  'storage.write', 'storage.clear', 'compiler.parse', 'preview.render', 'playback.start', 'playback.stop', 'inspector.update',
  'pdf.export', 'audiomir.process', 'pwa.update', 'oauth.connect', 'oauth.account-lookup', 'session.restore',
  'picker.open', 'picker.select', 'picker.cancel', 'session.disconnect', 'file.list', 'file.read', 'file.create', 'file.update', 'file.delete',
  'file.move', 'file.rename', 'file.duplicate', 'file.open-web', 'appdata.read', 'appdata.write', 'appdata.restore',
  'http.request', 'logger.flush'
] as const;
export type SafeOperation = typeof SAFE_OPERATIONS[number];

export const SAFE_OUTCOMES = [
  'started', 'success', 'failure', 'cancelled', 'blocked', 'unavailable', 'stale', 'committed', 'discarded', 'skipped', 'timeout', 'retry'
] as const;
export type SafeOutcome = typeof SAFE_OUTCOMES[number];

export const SAFE_ERROR_CODES = [
  'aborted', 'not-configured', 'expired', 'insufficient-scope', 'permission-denied', 'network', 'timeout', 'http-4xx', 'http-5xx',
  'quota', 'storage-unavailable', 'transaction-aborted', 'generation-mismatch', 'invalid-response', 'conflict', 'unknown'
] as const;
export type SafeErrorCode = typeof SAFE_ERROR_CODES[number];
export const SAFE_DRIVE_APPDATA_STAGES = ['compare', 'decision', 'notification', 'selection', 'recovery'] as const;
export type SafeDriveAppDataStage = typeof SAFE_DRIVE_APPDATA_STAGES[number];
export const SAFE_DRIVE_APPDATA_RETRY_REASONS = ['http-failure', 'version-drift'] as const;
export type SafeDriveAppDataRetryReason = typeof SAFE_DRIVE_APPDATA_RETRY_REASONS[number];
export const SAFE_DRIVE_NOTICE_KINDS = ['none', 'info-toast', 'warning-toast', 'error-toast', 'conflict-dialog'] as const;
export type SafeDriveNoticeKind = typeof SAFE_DRIVE_NOTICE_KINDS[number];
export const SAFE_DRIVE_APPDATA_NOTICE_DECISIONS = ['displayed', 'duplicate-cause', 'not-due', 'recovered', 'stale', 'cancelled'] as const;
export type SafeDriveAppDataNoticeDecision = typeof SAFE_DRIVE_APPDATA_NOTICE_DECISIONS[number];
export const SAFE_DRIVE_APPDATA_CHOICES = ['local', 'remote'] as const;
export type SafeDriveAppDataChoice = typeof SAFE_DRIVE_APPDATA_CHOICES[number];
export const SAFE_DRIVE_FILE_CHOICES = ['reload', 'save-as', 'cancel'] as const;
export type SafeDriveFileChoice = typeof SAFE_DRIVE_FILE_CHOICES[number];
export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface SafeLogInput {
  event: 'app.started' | 'system.lifecycle' | 'drive.connect.start' | 'drive.connect.result' | 'drive.session.result'
    | 'drive.picker.result' | 'drive.file.result' | 'drive.appdata.result' | 'drive.http.result' | 'workspace.operation.result'
    | 'storage.failure' | 'logger.persistence.failure' | 'pwa.update.flush' | 'preview.operation.result'
    | 'playback.operation.result' | 'compiler.operation.result' | 'inspector.operation.result' | 'pdf.operation.result'
    | 'audiomir.operation.result';
  level: LogLevel;
  operation?: SafeOperation;
  method?: HttpMethod;
  status?: number;
  durationMs?: number;
  retries?: number;
  readAttempt?: number;
  retryReason?: SafeDriveAppDataRetryReason;
  outcome?: SafeOutcome;
  code?: SafeErrorCode;
  generation?: number;
  operationNumber?: number;
  count?: number;
  dropped?: number;
  version?: string;
  stage?: SafeDriveAppDataStage;
  noticeKind?: SafeDriveNoticeKind;
  noticeDecision?: SafeDriveAppDataNoticeDecision;
  appDataChoice?: SafeDriveAppDataChoice;
  driveFileChoice?: SafeDriveFileChoice;
  equalDesired?: boolean;
  equalBaseline?: boolean;
  equalLastPossiblySent?: boolean;
  pending?: boolean;
  unknownOutcome?: boolean;
  correlationId?: string;
}

export interface LogRecord {
  id: string;
  timestamp: string;
  level: LogLevel;
  category: LogCategory;
  event: SafeLogInput['event'];
  message: string;
  sessionId: string;
  correlationId?: string;
  operation?: SafeOperation;
  method?: HttpMethod;
  status?: number;
  durationMs?: number;
  retries?: number;
  readAttempt?: number;
  retryReason?: SafeDriveAppDataRetryReason;
  outcome?: SafeOutcome;
  code?: SafeErrorCode;
  generation?: number;
  operationNumber?: number;
  count?: number;
  dropped?: number;
  version?: string;
  stage?: SafeDriveAppDataStage;
  noticeKind?: SafeDriveNoticeKind;
  noticeDecision?: SafeDriveAppDataNoticeDecision;
  appDataChoice?: SafeDriveAppDataChoice;
  driveFileChoice?: SafeDriveFileChoice;
  equalDesired?: boolean;
  equalBaseline?: boolean;
  equalLastPossiblySent?: boolean;
  pending?: boolean;
  unknownOutcome?: boolean;
  sequence?: number;
}

export interface DeveloperLogger {
  readonly sessionId: string;
  emit(input: SafeLogInput): void;
}

export interface LogOperationContext {
  correlationId: string;
  generation?: number;
  operationNumber?: number;
  readAttempt?: number;
}

export const MAX_LOG_RECORD_CHARACTERS = 4096;

const CATEGORY_BY_EVENT: Record<SafeLogInput['event'], LogCategory> = {
  'app.started': 'App',
  'system.lifecycle': 'System',
  'drive.connect.start': 'DriveOAuth',
  'drive.connect.result': 'DriveOAuth',
  'drive.session.result': 'DriveSession',
  'drive.picker.result': 'DrivePicker',
  'drive.file.result': 'DriveFiles',
  'drive.appdata.result': 'DriveAppData',
  'drive.http.result': 'DriveHTTP',
  'workspace.operation.result': 'Workspace',
  'storage.failure': 'Storage',
  'logger.persistence.failure': 'Logger',
  'pwa.update.flush': 'PWA',
  'preview.operation.result': 'Preview',
  'playback.operation.result': 'Playback',
  'compiler.operation.result': 'Compiler',
  'inspector.operation.result': 'Inspector',
  'pdf.operation.result': 'PDF',
  'audiomir.operation.result': 'AudioMIR'
};
const operations = new Set<string>(SAFE_OPERATIONS);
const outcomes = new Set<string>(SAFE_OUTCOMES);
const errorCodes = new Set<string>(SAFE_ERROR_CODES);
const levels = new Set<string>(LOG_LEVELS);
const methods = new Set<string>(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

function makeId(): string {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    if (globalThis.crypto?.getRandomValues) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* Continue with a non-identifying fallback in restricted runtimes. */ }
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 18)}`;
}

function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function validCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32}|s[a-z0-9]{12,40})$/iu.test(value);
}

function messageFor(input: SafeLogInput, category: LogCategory): string {
  const parts = [input.event, `category=${category}`, `level=${input.level}`];
  if (input.operation) parts.push(`operation=${input.operation}`);
  if (input.method) parts.push(`method=${input.method}`);
  if (input.status !== undefined) parts.push(`status=${input.status}`);
  if (input.durationMs !== undefined) parts.push(`duration_ms=${input.durationMs}`);
  if (input.retries !== undefined) parts.push(`retries=${input.retries}`);
  if (input.readAttempt !== undefined) parts.push(`read_attempt=${input.readAttempt}`);
  if (input.retryReason) parts.push(`retry_reason=${input.retryReason}`);
  if (input.outcome) parts.push(`outcome=${input.outcome}`);
  if (input.code) parts.push(`code=${input.code}`);
  if (input.generation !== undefined) parts.push(`generation=${input.generation}`);
  if (input.operationNumber !== undefined) parts.push(`operation_number=${input.operationNumber}`);
  if (input.count !== undefined) parts.push(`count=${input.count}`);
  if (input.dropped !== undefined) parts.push(`dropped=${input.dropped}`);
  if (input.version) parts.push(`version=${input.version}`);
  if (input.stage) parts.push(`stage=${input.stage}`);
  if (input.noticeKind) parts.push(`notice_kind=${input.noticeKind}`);
  if (input.noticeDecision) parts.push(`notice_decision=${input.noticeDecision}`);
  if (input.appDataChoice) parts.push(`appdata_choice=${input.appDataChoice}`);
  if (input.driveFileChoice) parts.push(`drive_file_choice=${input.driveFileChoice}`);
  if (input.equalDesired !== undefined) parts.push(`equal_desired=${input.equalDesired}`);
  if (input.equalBaseline !== undefined) parts.push(`equal_baseline=${input.equalBaseline}`);
  if (input.equalLastPossiblySent !== undefined) parts.push(`equal_last_possibly_sent=${input.equalLastPossiblySent}`);
  if (input.pending !== undefined) parts.push(`pending=${input.pending}`);
  if (input.unknownOutcome !== undefined) parts.push(`unknown_outcome=${input.unknownOutcome}`);
  return parts.join(' ').replace(/[\r\n\u2028\u2029]+/gu, ' ').slice(0, MAX_LOG_RECORD_CHARACTERS);
}

export function createSafeLogRecord(input: SafeLogInput, sessionId: string, now = Date.now()): LogRecord | undefined {
  if (!input || !levels.has(input.level) || !CATEGORY_BY_EVENT[input.event]) return undefined;
  if (!validCorrelationId(sessionId)) return undefined;
  if (input.operation !== undefined && !operations.has(input.operation)) return undefined;
  if (input.method !== undefined && !methods.has(input.method)) return undefined;
  if (input.status !== undefined && !boundedInteger(input.status, 0, 599)) return undefined;
  if (input.durationMs !== undefined && !boundedInteger(input.durationMs, 0, 3_600_000)) return undefined;
  if (input.retries !== undefined && !boundedInteger(input.retries, 0, 100)) return undefined;
  if (input.readAttempt !== undefined && !boundedInteger(input.readAttempt, 0, 2)) return undefined;
  if (input.retryReason !== undefined && !SAFE_DRIVE_APPDATA_RETRY_REASONS.includes(input.retryReason)) return undefined;
  if (input.outcome !== undefined && !outcomes.has(input.outcome)) return undefined;
  if (input.code !== undefined && !errorCodes.has(input.code)) return undefined;
  if (input.generation !== undefined && !boundedInteger(input.generation, 0, 2_147_483_647)) return undefined;
  if (input.operationNumber !== undefined && !boundedInteger(input.operationNumber, 0, 2_147_483_647)) return undefined;
  if (input.count !== undefined && !boundedInteger(input.count, 0, 100_000)) return undefined;
  if (input.dropped !== undefined && !boundedInteger(input.dropped, 0, 2_147_483_647)) return undefined;
  if (input.version !== undefined && (typeof input.version !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){0,2}$/u.test(input.version))) return undefined;
  if (input.stage !== undefined && !SAFE_DRIVE_APPDATA_STAGES.includes(input.stage)) return undefined;
  if (input.noticeKind !== undefined && !SAFE_DRIVE_NOTICE_KINDS.includes(input.noticeKind)) return undefined;
  if (input.noticeDecision !== undefined && !SAFE_DRIVE_APPDATA_NOTICE_DECISIONS.includes(input.noticeDecision)) return undefined;
  if (input.appDataChoice !== undefined && !SAFE_DRIVE_APPDATA_CHOICES.includes(input.appDataChoice)) return undefined;
  if (input.driveFileChoice !== undefined && !SAFE_DRIVE_FILE_CHOICES.includes(input.driveFileChoice)) return undefined;
  if ([input.equalDesired, input.equalBaseline, input.equalLastPossiblySent, input.pending, input.unknownOutcome]
    .some(value => value !== undefined && typeof value !== 'boolean')) return undefined;
  if (input.correlationId !== undefined && !validCorrelationId(input.correlationId)) return undefined;

  const category = CATEGORY_BY_EVENT[input.event];
  const record: LogRecord = {
    id: makeId(), timestamp: new Date(Number.isFinite(now) ? now : Date.now()).toISOString(), level: input.level,
    category, event: input.event, message: messageFor(input, category), sessionId
  };
  for (const key of ['operation', 'method', 'status', 'durationMs', 'retries', 'readAttempt', 'retryReason', 'outcome', 'code', 'generation', 'operationNumber', 'count', 'dropped', 'version', 'stage', 'noticeKind', 'noticeDecision', 'appDataChoice', 'driveFileChoice', 'equalDesired', 'equalBaseline', 'equalLastPossiblySent', 'pending', 'unknownOutcome', 'correlationId'] as const) {
    const value = input[key];
    if (value !== undefined) Object.assign(record, { [key]: value });
  }
  return record;
}

export function createDeveloperLogger(append: (record: LogRecord) => void, options: { sessionId?: string; now?: () => number } = {}): DeveloperLogger {
  const sessionId = validCorrelationId(options.sessionId) ? options.sessionId : makeId();
  return {
    sessionId,
    emit(input) {
      try {
        const record = createSafeLogRecord(input, sessionId, options.now?.() ?? Date.now());
        if (record) append(record);
      } catch { /* Logging must never affect the host operation. */ }
    }
  };
}

export function createCorrelationId(): string { return makeId(); }

export function serializeLogRecord(record: LogRecord): string {
  const line = `${record.timestamp} ${record.level} [${record.category}] session=${record.sessionId}${record.correlationId ? ` correlation=${record.correlationId}` : ''} ${record.message}`;
  return line.replace(/[\r\n\u2028\u2029]+/gu, ' ').slice(0, MAX_LOG_RECORD_CHARACTERS);
}
