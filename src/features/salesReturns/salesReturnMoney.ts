import { ApprovalError } from '../../rules/approvalWorkflow';
import type { Invoice } from '../../types';
import type { CreditComponents } from './salesReturnTypes';

export function invalidSalesReturn(message: string): never {
  throw new ApprovalError('invalid', message);
}

interface Decimal { coefficient: bigint; denominator: bigint }

function decimal(value: unknown, label: string): Decimal {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return invalidSalesReturn(label + ' must be a finite non-negative amount.');
  }
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const precision = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return precision < 0
    ? { coefficient: digits * 10n ** BigInt(-precision), denominator: 1n }
    : { coefficient: digits, denominator: 10n ** BigInt(precision) };
}

function combined(values: Decimal[]): Decimal {
  const denominator = values.reduce((highest, value) => value.denominator > highest ? value.denominator : highest, 1n);
  return { denominator, coefficient: values.reduce((sum, value) =>
    sum + value.coefficient * (denominator / value.denominator), 0n) };
}

const rounded = (numerator: bigint, denominator: bigint) => (2n * numerator + denominator) / (2n * denominator);
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);

function safeNumber(value: bigint, label: string) {
  if (value < 0n || value > maxSafe) return invalidSalesReturn(label + ' is outside the supported range.');
  return Number(value);
}

export function integerPaise(value: unknown, label: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return invalidSalesReturn(label + ' must be non-negative whole paise.');
  }
  return value;
}

export function rupeeToPaise(value: unknown, label: string) {
  const { coefficient, denominator } = decimal(value, label);
  return safeNumber(rounded(coefficient * 100n, denominator), label);
}

export function quantityUnits(value: unknown, label: string) {
  const { coefficient, denominator } = decimal(value, label);
  const adjusted = coefficient * 1_000_000n;
  if (adjusted % denominator !== 0n || adjusted / denominator > maxSafe) {
    return invalidSalesReturn(label + ' must fit six exact decimal places.');
  }
  return adjusted / denominator;
}

export function quantityValue(units: bigint) {
  const result = safeNumber(units, 'Quantity') / 1_000_000;
  if (quantityUnits(result, 'Quantity') !== units) return invalidSalesReturn('Quantity cannot be stored exactly.');
  return result;
}

export function paiseSum(values: Iterable<number>) {
  let total = 0n;
  for (const value of values) total += BigInt(integerPaise(value, 'Ledger amount'));
  return safeNumber(total, 'Ledger amount');
}

function components(parts: number[]): CreditComponents {
  const [taxablePaise, cgstPaise, sgstPaise, igstPaise] = parts;
  return { taxablePaise, cgstPaise, sgstPaise, igstPaise, totalPaise: paiseSum(parts) };
}

export function collectCreditComponents(lines: readonly CreditComponents[]): CreditComponents {
  return components([
    paiseSum(lines.map(row => row.taxablePaise)), paiseSum(lines.map(row => row.cgstPaise)),
    paiseSum(lines.map(row => row.sgstPaise)), paiseSum(lines.map(row => row.igstPaise))
  ]);
}

const componentKeys = ['taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise'] as const;

/** Allocate the original invoice's rounded gross across its recorded line components deterministically. */
export function invoiceComponentBudgets(invoice: Invoice): CreditComponents[] {
  if (!invoice.lines?.length) return invalidSalesReturn('This invoice has no recorded line-level tax evidence.');
  const rawLines = invoice.lines.map(line => {
    if (typeof line.gstRate !== 'number' || !Number.isFinite(line.gstRate) || line.gstRate < 0 || line.gstRate > 100) {
      return invalidSalesReturn('An invoice line lacks a supported recorded GST rate.');
    }
    if (line.igst > 0 && (line.cgst > 0 || line.sgst > 0)) {
      return invalidSalesReturn('An invoice line contains conflicting tax jurisdictions.');
    }
    const parts = [line.taxableAmount, line.cgst, line.sgst, line.igst].map(value => decimal(value, 'Invoice line component'));
    const exact = combined(parts);
    if (safeNumber(rounded(exact.coefficient * 100n, exact.denominator), 'Line total') !== rupeeToPaise(line.lineTotal, 'Invoice line total')) {
      return invalidSalesReturn('Recorded invoice line amounts do not reconcile.');
    }
    return parts;
  });
  const raw = rawLines.flat();
  const exact = combined(raw);
  const gross = BigInt(rupeeToPaise(invoice.totalAmount, 'Invoice total'));
  if (rounded(exact.coefficient * 100n, exact.denominator) !== gross) {
    return invalidSalesReturn('Recorded invoice components do not match its total.');
  }
  const quotas = raw.map((value, index) => {
    const scaled = value.coefficient * 100n;
    return { index, units: scaled / value.denominator, remainder: scaled % value.denominator, denominator: value.denominator };
  });
  const residue = gross - quotas.reduce((sum, value) => sum + value.units, 0n);
  const eligible = quotas.filter(row => row.remainder > 0n).sort((a, b) => {
    const delta = b.remainder * a.denominator - a.remainder * b.denominator;
    return delta > 0n ? 1 : delta < 0n ? -1 : a.index - b.index;
  });
  if (residue > BigInt(eligible.length)) return invalidSalesReturn('Invoice tax rounding is unsupported.');
  for (const row of eligible.slice(0, Number(residue))) row.units++;
  return rawLines.map((_, index) => components(quotas.slice(index * 4, index * 4 + 4).map(row => safeNumber(row.units, 'Tax component'))));
}

/** Use cumulative rounding so many partial returns produce exactly the same final credit as a full return. */
export function proportionalCredit(budget: CreditComponents, prior: bigint, through: bigint, ordered: bigint): CreditComponents {
  if (ordered <= 0n || prior < 0n || through < prior || through > ordered) {
    return invalidSalesReturn('The return exceeds the original invoice quantity.');
  }
  return components(componentKeys.map(key => {
    const amount = BigInt(budget[key]);
    return safeNumber(rounded(amount * through, ordered) - rounded(amount * prior, ordered), 'Credit component');
  }));
}
