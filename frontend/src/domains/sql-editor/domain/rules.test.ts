import { describe, expect, it } from 'vitest';
import { buildCsv, formatCellValue, formatDurationMs, isLabelColumn, isNumericCell, isQueryError, qualifiedTableName } from './rules';

describe('isQueryError', () => {
  it('discriminates on the error key', () => {
    expect(isQueryError({ error: 'boom' })).toBe(true);
    expect(isQueryError({ columns: [], rows: [], rowCount: 0, durationMs: 1, truncated: false })).toBe(false);
  });
});

describe('formatCellValue', () => {
  it('labels NULL explicitly and renders scalars', () => {
    expect(formatCellValue(null)).toBe('NULL');
    expect(formatCellValue(undefined)).toBe('NULL');
    expect(formatCellValue(true)).toBe('true');
    expect(formatCellValue('x')).toBe('x');
    expect(formatCellValue({ a: 1 })).toBe('{"a":1}');
  });
  it('rounds numbers to at most 6 decimals', () => {
    expect(formatCellValue(1.23456789)).toBe((1.23456789).toLocaleString(undefined, { maximumFractionDigits: 6 }));
  });
  it('never rounds a small number to zero', () => {
    expect(formatCellValue(0.00012345678)).toBe((0.000123457).toLocaleString(undefined, { maximumSignificantDigits: 6 }));
    expect(formatCellValue(-0.00000001)).toBe('-1e-8');
    expect(formatCellValue(0)).toBe('0');
  });
  it('writes years and ids without separators', () => {
    expect(formatCellValue(2023, 'year')).toBe('2023');
    expect(formatCellValue(10048213, 'order_id')).toBe('10048213');
    expect(formatCellValue(10048213, 'orders')).toBe((10048213).toLocaleString());
  });
  it('knows a label column by its name', () => {
    for (const c of ['year', 'Birth_Year', 'id', 'customer_id', 'customerId', 'zip', 'area_code']) expect(isLabelColumn(c), c).toBe(true);
    for (const c of ['amount', 'paid', 'years', 'rows', 'encoded', 'grid']) expect(isLabelColumn(c), c).toBe(false);
  });
  it('isNumericCell only accepts numbers', () => {
    expect(isNumericCell(1)).toBe(true);
    expect(isNumericCell('1')).toBe(false);
  });
});

describe('buildCsv', () => {
  it('quotes fields with commas, quotes and newlines and uses CRLF', () => {
    const csv = buildCsv(['a', 'b,c'], [['plain', 'has "quote"'], [null, 'multi\nline']]);
    expect(csv).toBe('a,"b,c"\r\nplain,"has ""quote"""\r\n,"multi\nline"');
  });
  it('keeps raw numbers unrounded', () => {
    expect(buildCsv(['n'], [[1.23456789]])).toBe('n\r\n1.23456789');
  });
});

describe('formatDurationMs / qualifiedTableName', () => {
  it('formats durations', () => {
    expect(formatDurationMs(12)).toBe('12ms');
    expect(formatDurationMs(1500)).toBe('1.50s');
  });
  it('leaves public unqualified', () => {
    expect(qualifiedTableName('public', 't')).toBe('t');
    expect(qualifiedTableName('control_plane', 'job_runs')).toBe('control_plane.job_runs');
  });
});
