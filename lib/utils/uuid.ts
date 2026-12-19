const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID string; used to reject malformed ids in routes before they reach the database. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
