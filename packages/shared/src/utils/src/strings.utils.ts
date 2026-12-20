// Shared layer contract response helpers
import { err, type LayerError } from "@vf/shared/contracts/index";

// Return a Validation error when a required string field is missing or blank
export function requireNonEmpty(
  value: string | undefined,
  message: string,
): { ok: false; error: LayerError } | null {
  if (!value || value.trim().length === 0) {
    return err("Validation", message);
  }
  return null;
}
