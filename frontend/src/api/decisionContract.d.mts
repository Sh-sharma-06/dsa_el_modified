import type { ValidationResult } from './validators';
export function decisionContract(
  path: string,
  method: string,
  value: unknown,
): ValidationResult | undefined;
