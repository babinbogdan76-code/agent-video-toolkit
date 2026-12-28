/** Контрольна цифра EAN-13, EAN-8, UPC-A та GTIN-14. */
export function gtinCheckDigit(digitsWithoutCheck: string): number {
  let total = 0;
  for (let i = 0; i < digitsWithoutCheck.length; i++) {
    const digit = Number(digitsWithoutCheck[digitsWithoutCheck.length - 1 - i]);
    total += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (total % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  return /^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code) && gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Єдиний запис штрихкоду. UPC-A з 12 цифр і той самий код у вигляді EAN-13 з нулем на початку є одним товаром,
 * а різні сканери повертають то одне, то інше.
 */
export function normalizeBarcode(input: string): string {
  const code = input.replace(/\s+/g, "").trim();
  return /^\d{12}$/.test(code) && isValidGtin(code) ? `0${code}` : code;
}
