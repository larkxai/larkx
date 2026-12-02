export type Json = null | string | number | boolean | Json[] | { readonly [key: string]: Json };

export function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asJson(value: unknown): Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("JSON numbers must be finite.");
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => asJson(item));
  }
  if (isRecord(value)) {
    const out: { [key: string]: Json } = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = asJson(item);
    }
    return out;
  }
  throw new Error("Value is not JSON.");
}
