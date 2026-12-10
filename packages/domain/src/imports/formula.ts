const FORMULA_PREFIXES = new Set(['=', '+', '-', '@']);

/**
 * Checks whether cell text begins with an Excel/CSV formula-trigger character (`=`, `+`, `-`, `@`)
 * even after leading ASCII whitespace or control tabs/CR/LF.
 */
export function hasFormulaInjectionPrefix(raw: string): boolean {
  const trimmedStart = raw.replace(/^[\t\r\n ]+/, '');
  if (trimmedStart.length === 0) {
    return false;
  }
  return FORMULA_PREFIXES.has(trimmedStart[0]!);
}

/**
 * Neutralizes exported text cells starting with `=`, `+`, `-`, or `@` by prefixing `'`
 * so spreadsheets treat them strictly as text (AGENTS.md / AT-23).
 */
export function neutralizeFormulaCellForExport(raw: string): string {
  if (hasFormulaInjectionPrefix(raw)) {
    return `'${raw}`;
  }
  return raw;
}
