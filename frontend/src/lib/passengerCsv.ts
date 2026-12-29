export type DemandPeriod = 'morning' | 'offpeak' | 'evening';

export type SyntheticDemandTable = Record<DemandPeriod, Record<string, number>>;

export interface PassengerCsvRow {
  line: number;
  stop: string;
  direction: string;
  time: string;
  boardings: number;
  period: DemandPeriod | null;
  synthetic: number | null;
  delta: number | null;
  unmatchedStop: boolean;
}

export interface AggregatedCsvRow {
  stop: string;
  direction: string;
  period: DemandPeriod | null;
  observed: number;
  synthetic: number | null;
  delta: number | null;
  rowCount: number;
  unmatchedStop: boolean;
}

export interface PassengerCsvResult {
  rows: PassengerCsvRow[];
  aggregated: AggregatedCsvRow[];
  unmatchedStops: string[];
  errors: string[];
}

export const SAMPLE_PASSENGER_CSV = [
  'stop,direction,time,boardings',
  'KR Market,inbound,07:30,22',
  'KR Market,inbound,08:15,33',
  'Majestic,outbound,morning,70',
  'KR Market,inbound,13:00,18',
  'KR Market,outbound,evening,45',
].join('\n');

const REQUIRED_COLUMNS = ['stop', 'direction', 'time', 'boardings'] as const;

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/** Maps a validated HH:MM time or period label to the matching synthetic demand window. */
export function resolveDemandPeriod(time: string): DemandPeriod | null {
  const lower = time.trim().toLowerCase();
  if (lower === 'morning' || lower === 'offpeak' || lower === 'evening') {
    return lower;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(lower);
  if (!match) return null;
  const hour = Number(match[1]);
  if (hour >= 7 && hour < 10) return 'morning';
  if (hour >= 12 && hour < 15) return 'offpeak';
  if (hour >= 17 && hour < 20) return 'evening';
  return null;
}

function isValidTimeOrPeriod(value: string): boolean {
  const lower = value.trim().toLowerCase();
  if (lower === 'morning' || lower === 'offpeak' || lower === 'evening') return true;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(lower);
}

/**
 * Parses and validates observed passenger-count CSV text against required columns:
 * stop, direction, time, boardings. Sums rows with the same (stop, direction, period)
 * before comparing against the provided read-only synthetic demand table.
 */
export function parsePassengerCsv(
  text: string,
  syntheticDemand: SyntheticDemandTable,
): PassengerCsvResult {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rawLines = cleaned.split(/\r?\n/);
  const nonEmpty: Array<{ lineNo: number; content: string }> = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length > 0) nonEmpty.push({ lineNo: i + 1, content: trimmed });
  }

  if (nonEmpty.length === 0) {
    return {
      rows: [],
      aggregated: [],
      unmatchedStops: [],
      errors: ['CSV file is empty. Expected header: stop,direction,time,boardings.'],
    };
  }

  const headerFields = splitCsvLine(nonEmpty[0].content).map((h) => h.toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((col) => !headerFields.includes(col));
  if (missing.length > 0) {
    return {
      rows: [],
      aggregated: [],
      unmatchedStops: [],
      errors: [`Missing required column(s): ${missing.join(', ')}. Expected: stop,direction,time,boardings.`],
    };
  }

  const idxStop = headerFields.indexOf('stop');
  const idxDirection = headerFields.indexOf('direction');
  const idxTime = headerFields.indexOf('time');
  const idxBoardings = headerFields.indexOf('boardings');

  const knownStops = new Set<string>([
    ...Object.keys(syntheticDemand.morning ?? {}),
    ...Object.keys(syntheticDemand.offpeak ?? {}),
    ...Object.keys(syntheticDemand.evening ?? {}),
  ]);

  const rows: PassengerCsvRow[] = [];
  const errors: string[] = [];
  const unmatchedSet = new Set<string>();
  const aggMap = new Map<string, AggregatedCsvRow>();

  for (let i = 1; i < nonEmpty.length; i++) {
    const { lineNo, content } = nonEmpty[i];
    const fields = splitCsvLine(content);
    if (fields.length < headerFields.length) {
      errors.push(`Line ${lineNo}: expected ${headerFields.length} columns, found ${fields.length}.`);
      continue;
    }

    const stop = fields[idxStop] ?? '';
    const direction = fields[idxDirection] ?? '';
    const time = fields[idxTime] ?? '';
    const boardingsRaw = fields[idxBoardings] ?? '';

    const rowErrors: string[] = [];
    if (!stop) rowErrors.push('stop is required');
    if (!direction) rowErrors.push('direction is required');
    if (!isValidTimeOrPeriod(time)) {
      rowErrors.push(`invalid time "${time}" (use HH:MM or morning/offpeak/evening)`);
    }
    const boardings = Number(boardingsRaw);
    if (boardingsRaw === '' || !Number.isInteger(boardings) || boardings < 0) {
      rowErrors.push(`invalid boardings "${boardingsRaw}" (must be a non-negative integer)`);
    }

    if (rowErrors.length > 0) {
      errors.push(`Line ${lineNo}: ${rowErrors.join('; ')}.`);
      continue;
    }

    const period = resolveDemandPeriod(time);
    const periodMap = period ? syntheticDemand[period] : undefined;
    const hasSynthetic = Boolean(periodMap && Object.prototype.hasOwnProperty.call(periodMap, stop));
    const synthetic = hasSynthetic ? periodMap![stop] : null;
    const delta = synthetic !== null ? boardings - synthetic : null;
    const unmatchedStop = !knownStops.has(stop);
    if (unmatchedStop) unmatchedSet.add(stop);

    rows.push({
      line: lineNo,
      stop,
      direction,
      time,
      boardings,
      period,
      synthetic,
      delta,
      unmatchedStop,
    });

    const aggKey = `${stop}|${direction.toLowerCase()}|${period ?? 'none'}`;
    const existing = aggMap.get(aggKey);
    if (existing) {
      existing.observed += boardings;
      existing.rowCount += 1;
      if (existing.synthetic !== null) {
        existing.delta = existing.observed - existing.synthetic;
      }
    } else {
      aggMap.set(aggKey, {
        stop,
        direction,
        period,
        observed: boardings,
        synthetic,
        delta: synthetic !== null ? boardings - synthetic : null,
        rowCount: 1,
        unmatchedStop,
      });
    }
  }

  return {
    rows,
    aggregated: [...aggMap.values()],
    unmatchedStops: [...unmatchedSet].sort(),
    errors,
  };
}
