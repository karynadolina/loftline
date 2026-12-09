export type Rational = { numerator: bigint; denominator: bigint };

export function decimalRational(value: number): Rational {
  const [coefficient = '', exponentText = '0'] = value.toString().toLowerCase().split('e');
  const [whole = '', fraction = ''] = coefficient.split('.');
  const exponent = Number(exponentText) - fraction.length;
  const integer = BigInt(`${whole}${fraction}`);
  return exponent >= 0
    ? { numerator: integer * 10n ** BigInt(exponent), denominator: 1n }
    : { numerator: integer, denominator: 10n ** BigInt(-exponent) };
}

export function compareRational(left: Rational, right: Rational): number {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function roundedQuotient(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n || numerator < 0n) {
    throw new RangeError('Rounding requires a nonnegative numerator and a positive denominator');
  }
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function roundedCents(value: Rational): bigint {
  return roundedQuotient(value.numerator * 100n, value.denominator);
}

export function centsToNumber(cents: bigint): number {
  return Number(`${cents}e-2`);
}
