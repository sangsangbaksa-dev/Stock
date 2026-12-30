// Provider bar timestamps are UTC, with an optional fractional second.
// Reject dates JavaScript silently normalizes (e.g. Nov 31).
export function barTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const ms=Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const expected=value.replace(/(?:\.(\d{1,3}))?Z$/,(_,fraction='')=>'.'+fraction.padEnd(3,'0')+'Z');
  return new Date(ms).toISOString()===expected?ms:null;
}
