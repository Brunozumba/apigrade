import { redactSensitiveData } from './crypto.ts';

export type LogSeverity = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogSeverity | 'silent', number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

export interface StructuredLogEntry {
  timestamp: string;
  severity: LogSeverity;
  service: string;
  message: string;
  requestId?: string;
  endpoint?: string;
  method?: string;
  statusCode?: number;
  durationMs?: number;
  errorCategory?: string;
  meta?: Record<string, unknown>;
}

function getConfiguredWeight(): number {
  const raw = (process.env['LOG_LEVEL'] || 'info').trim().toLowerCase() as LogSeverity | 'silent';
  return LEVEL_WEIGHT[raw] ?? LEVEL_WEIGHT.info;
}

export function writeLog(
  severity: LogSeverity,
  message: string,
  fields: Omit<StructuredLogEntry, 'timestamp' | 'severity' | 'service' | 'message'> = {}
): StructuredLogEntry | null {
  if (LEVEL_WEIGHT[severity] < getConfiguredWeight()) {
    return null;
  }

  const safeMeta = fields.meta
    ? (redactSensitiveData(fields.meta) as Record<string, unknown>)
    : undefined;

  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    severity,
    service: 'apigrade',
    message: String(redactSensitiveData(message)),
    ...(fields.requestId ? { requestId: fields.requestId } : {}),
    ...(fields.endpoint ? { endpoint: fields.endpoint } : {}),
    ...(fields.method ? { method: fields.method } : {}),
    ...(typeof fields.statusCode === 'number' ? { statusCode: fields.statusCode } : {}),
    ...(typeof fields.durationMs === 'number' ? { durationMs: fields.durationMs } : {}),
    ...(fields.errorCategory ? { errorCategory: fields.errorCategory } : {}),
    ...(safeMeta && Object.keys(safeMeta).length > 0 ? { meta: safeMeta } : {}),
  };

  const line = JSON.stringify(entry);
  if (severity === 'error') {
    console.error(line);
  } else if (severity === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
  return entry;
}

export const logger = {
  debug: (message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'severity' | 'service' | 'message'>) =>
    writeLog('debug', message, fields),
  info: (message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'severity' | 'service' | 'message'>) =>
    writeLog('info', message, fields),
  warn: (message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'severity' | 'service' | 'message'>) =>
    writeLog('warn', message, fields),
  error: (message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'severity' | 'service' | 'message'>) =>
    writeLog('error', message, fields),
};
