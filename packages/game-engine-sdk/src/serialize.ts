/**
 * Canonical JSON: recursively key-sorted, so state hashes are stable regardless of
 * property insertion order. This is the single serializer behind golden masters and
 * state checksums (retires lockstep-engine's divergent Checksum per STANDARDS §3).
 */
export function canonicalSerialize(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}
