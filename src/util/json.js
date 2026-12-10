/** Marker for a fact or field that is absent or null. */
export const MISSING = Symbol('MISSING');

/**
 * Reads a dotted path such as "customer.id".
 * Returns the value, or MISSING if it is absent or null. Array elements cannot be addressed.
 */
export function getPath(obj, path) {
  let current = obj;
  for (const part of path.split('.')) {
    if (!isPlainObject(current) || !Object.hasOwn(current, part)) return MISSING;
    current = current[part];
  }
  return current === null || current === undefined ? MISSING : current;
}

/** Returns the JSON type name of a value: 'null', 'array', 'object', 'string', 'number' or 'boolean'. */
export function jsonType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Returns true if the value is a JSON object (not an array, not null). */
export function isPlainObject(value) {
  return jsonType(value) === 'object';
}

/** Returns true if the value is a string, number or boolean. */
export function isPrimitive(value) {
  return ['string', 'number', 'boolean'].includes(typeof value);
}

/** Strict JSON equality for primitives: same JSON type and same value. */
export function sameValue(a, b) {
  const type = jsonType(a);
  if (type !== jsonType(b) || type === 'object' || type === 'array') return false;
  return a === b;
}

/** JSON.stringify with object keys sorted recursively. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (!isPlainObject(value)) return JSON.stringify(value);
  const entries = Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${entries.join(',')}}`;
}

/** Deterministic string of an event for duplicate detection; ignores `received_at`. */
export function canonicalKey(event) {
  const { received_at: _ignored, ...rest } = event;
  return stableStringify(rest);
}
