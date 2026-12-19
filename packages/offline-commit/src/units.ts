/** Stellar assets use 7 decimal places. */
export const STELLAR_DECIMALS = 7;

/** 35000000n -> "3.5" */
export function formatAmount(baseUnits: bigint, decimals = STELLAR_DECIMALS): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** "3.5" -> 35000000n. Rejects more decimals than the asset has. */
export function parseAmount(text: string, decimals = STELLAR_DECIMALS): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new RangeError(`not an amount: ${text}`);
  const [, whole, frac = ""] = match as unknown as [string, string, string?];
  if (frac.length > decimals) throw new RangeError(`more than ${decimals} decimal places: ${text}`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}
