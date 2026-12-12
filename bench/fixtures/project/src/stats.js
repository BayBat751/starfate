export function parseNumbers(text) {
  // BUG: empty parts (trailing/duplicate commas) become NaN.
  return text.split(",").map((part) => Number(part.trim()));
}

export function mean(values) {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(values) {
  // BUG: sorts the caller's array in place.
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  // BUG: for an even count it ignores the lower middle value.
  return values.length % 2 ? values[mid] : values[mid];
}

export function mode(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0];
  let bestCount = 0;
  for (const [value, count] of counts) {
    // BUG: ties should go to the smaller value, but this keeps the larger one.
    if (count > bestCount || (count === bestCount && value > best)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

export function summarize(text) {
  const values = parseNumbers(text);
  return { count: values.length, mean: mean(values), median: median(values), mode: mode(values) };
}