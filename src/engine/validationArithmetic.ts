// Interpret the serialized decimal, independent of generator rounding.
// The supported domains emit amounts on a four-decimal grid and integral quantities.
export function decimalMicros(value: number): number {
  const [coefficient, exponent = '0'] = Math.abs(value).toString().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const digits = BigInt(whole + fraction);
  const scale = Number(exponent) + 4 - fraction.length;
  let magnitude: bigint;
  if (scale >= 0) {
    magnitude = digits * 10n ** BigInt(scale);
  } else {
    const divisor = 10n ** BigInt(-scale);
    magnitude = (digits + divisor / 2n) / divisor;
  }
  const result = Number(magnitude);
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount exceeds the supported micro-unit range.');
  return value < 0 && result !== 0 ? -result : result;
}

export function microsToCents(micros: number): number {
  const absolute = Math.abs(micros);
  const rounded = Math.floor(absolute / 100) + (absolute % 100 >= 50 ? 1 : 0);
  return micros < 0 && rounded !== 0 ? -rounded : rounded;
}

export function roundedMoney(micros: number): number {
  return microsToCents(micros) / 100;
}
