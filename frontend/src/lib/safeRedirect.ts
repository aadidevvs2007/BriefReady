const FIXED_INTERNAL_ORIGIN = "https://briefready.invalid";
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const MAX_DECODE_PASSES = 5;

function hasForbiddenCharactersOrPrefix(value: string): boolean {
  if (!value || CONTROL_CHAR_REGEX.test(value)) {
    return true;
  }
  if (value.includes("\\")) {
    return true;
  }
  if (!value.startsWith("/") || value.startsWith("//")) {
    return true;
  }
  return false;
}

/**
 * Validate and normalize an internal application redirect path.
 *
 * Rejects external origins, protocol-relative URLs, backslash normalization tricks,
 * raw or percent-encoded control characters, double-encoded bypasses, and malformed
 * percent-encoding, always falling back to an internal default route.
 */
export function sanitizeInternalRedirect(
  raw: string | null | undefined,
  fallback = "/projects"
): string {
  const safeFallback =
    typeof fallback === "string" &&
    fallback.startsWith("/") &&
    !fallback.startsWith("//") &&
    !fallback.includes("\\")
      ? fallback
      : "/projects";

  if (typeof raw !== "string" || hasForbiddenCharactersOrPrefix(raw)) {
    return safeFallback;
  }

  let current = raw;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      // Malformed percent encoding (including malformed multi-encoded payloads)
      return safeFallback;
    }

    if (hasForbiddenCharactersOrPrefix(decoded)) {
      return safeFallback;
    }

    if (decoded === current) {
      break;
    }
    if (pass === MAX_DECODE_PASSES - 1) {
      // Excessive multi-pass encoding layers are rejected safely
      return safeFallback;
    }
    current = decoded;
  }

  try {
    const parsedRaw = new URL(raw, FIXED_INTERNAL_ORIGIN);
    const parsedDecoded = new URL(current, FIXED_INTERNAL_ORIGIN);

    for (const parsed of [parsedRaw, parsedDecoded]) {
      if (
        parsed.origin !== FIXED_INTERNAL_ORIGIN ||
        parsed.protocol !== "https:" ||
        parsed.username !== "" ||
        parsed.password !== "" ||
        parsed.pathname.startsWith("//") ||
        parsed.pathname.includes("\\")
      ) {
        return safeFallback;
      }
    }

    const normalized = `${parsedRaw.pathname}${parsedRaw.search}${parsedRaw.hash}`;
    if (hasForbiddenCharactersOrPrefix(normalized)) {
      return safeFallback;
    }
    return normalized;
  } catch {
    return safeFallback;
  }
}
