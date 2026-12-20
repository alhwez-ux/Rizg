export const DEFAULT_BRIDGE_TOKEN = "rizg-tc-bridge-2026";

export function bridgeToken(): string {
  const fromEnv = process.env.RIZG_BRIDGE_TOKEN?.trim();
  return fromEnv || DEFAULT_BRIDGE_TOKEN;
}

export function readBridgeToken(request: Request): string {
  const header = request.headers.get("x-rizg-bridge-token")?.trim();
  if (header) return header;
  const auth = request.headers.get("authorization")?.trim() ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  try {
    return new URL(request.url).searchParams.get("token")?.trim() ?? "";
  } catch {
    return "";
  }
}

export function bridgeTokenMatches(request: Request, bodyToken?: unknown): boolean {
  const expected = bridgeToken();
  if (!expected) return false;
  const offered = readBridgeToken(request) || String(bodyToken ?? "").trim();
  return offered.length > 0 && offered === expected;
}
