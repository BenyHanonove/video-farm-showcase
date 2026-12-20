// External ID generator
import { ulid } from "ulid";

// Strict Crockford base32 ULID pattern
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

// Generate a new sortable ULID
export function newId(): string {
  return ulid();
}

// Validate whether a string is a valid ULID
export function isValidUlid(value: string): boolean {
  return ULID_PATTERN.test(value);
}
