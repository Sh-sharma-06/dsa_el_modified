import { describe, expect, it } from 'vitest';
import { parsePassengerCsv, type SyntheticDemandTable } from './passengerCsv';

const SYNTHETIC: SyntheticDemandTable = {
  morning: { 'KR Market': 40, 'Majestic': 85 },
  offpeak: { 'KR Market': 18 },
  evening: { 'KR Market': 52 },
};

describe('passengerCsv import & validation', () => {
  it('parses valid rows and compares observed boardings against synthetic demand without mutating it', () => {
    const csv = [
      'stop,direction,time,boardings',
      'KR Market,inbound,08:15,55',
      'Majestic,outbound,morning,70',
      'KR Market,inbound,13:00,18',
      'Unknown Stop,inbound,18:00,12',
    ].join('\n');

    const result = parsePassengerCsv(csv, SYNTHETIC);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(4);

    expect(result.rows[0]).toMatchObject({
      stop: 'KR Market',
      period: 'morning',
      boardings: 55,
      synthetic: 40,
      delta: 15,
    });
    expect(result.rows[1]).toMatchObject({
      stop: 'Majestic',
      period: 'morning',
      boardings: 70,
      synthetic: 85,
      delta: -15,
    });
    expect(result.rows[2]).toMatchObject({
      stop: 'KR Market',
      period: 'offpeak',
      boardings: 18,
      synthetic: 18,
      delta: 0,
    });
    expect(result.rows[3]).toMatchObject({
      stop: 'Unknown Stop',
      period: 'evening',
      boardings: 12,
      synthetic: null,
      delta: null,
    });

    // Synthetic demand table must remain unchanged.
    expect(SYNTHETIC.morning['KR Market']).toBe(40);
    expect(SYNTHETIC.morning['Majestic']).toBe(85);
  });

  it('rejects empty files and missing required columns with clear errors', () => {
    expect(parsePassengerCsv('   \n  ', SYNTHETIC).errors[0]).toContain('empty');

    const missing = parsePassengerCsv('stop,time,boardings\nKR Market,08:00,10', SYNTHETIC);
    expect(missing.rows).toEqual([]);
    expect(missing.errors[0]).toContain('direction');
  });

  it('reports row-level validation errors for bad time or boardings values', () => {
    const csv = [
      'stop,direction,time,boardings',
      'KR Market,inbound,25:00,10',
      'KR Market,inbound,08:30,-5',
      'KR Market,inbound,08:30,abc',
      ',inbound,08:30,10',
      'KR Market,inbound,09:00,25',
    ].join('\n');

    const result = parsePassengerCsv(csv, SYNTHETIC);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].boardings).toBe(25);
    expect(result.errors).toHaveLength(4);
    expect(result.errors[0]).toContain('Line 2');
    expect(result.errors[1]).toContain('Line 3');
    expect(result.errors[2]).toContain('Line 4');
    expect(result.errors[3]).toContain('Line 5');
  });
});
