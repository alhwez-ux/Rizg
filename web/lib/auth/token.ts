import { AUTH_VERSION, SESSION_COOKIE, SESSION_DAYS } from "./config";
import { signValue, verifySigned } from "./crypto";

export function sessionCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.VERCEL === "1" || process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export function serializeSessionCookie(token: string, maxAge: number): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function parseSessionClaims(value: string): { expires: number; epoch: number } | null {
  const prefix = `ok.${AUTH_VERSION}.`;
  if (!value.startsWith(prefix)) return null;
  const parts = value.slice(prefix.length).split(".");
  if (parts.length !== 1 && parts.length !== 2) return null;
  const expires = Number(parts[0]);
  if (!Number.isFinite(expires)) return null;
  const epoch = parts.length === 2 ? Number(parts[1]) : 0;
  if (!Number.isInteger(epoch) || epoch < 0) return null;
  return { expires, epoch };
}

export async function issueSessionToken(epoch: number): Promise<string> {
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  const generation = Number.isInteger(epoch) && epoch >= 0 ? epoch : 0;
  return signValue(`ok.${AUTH_VERSION}.${expires}.${generation}`);
}

export async function readSessionClaims(
  token: string | undefined,
): Promise<{ expires: number; epoch: number } | null> {
  if (!token) return null;
  const raw = token.trim().replace(/^"|"$/g, "");
  const value = await verifySigned(raw);
  if (!value) return null;
  const claims = parseSessionClaims(value);
  if (!claims || claims.expires <= Date.now()) return null;
  return claims;
}

export async function readSessionToken(token: string | undefined, epoch?: number | null): Promise<boolean> {
  const claims = await readSessionClaims(token);
  if (!claims) return false;
  if (epoch == null) return true;
  return claims.epoch === epoch;
}

export function sessionCookieFromRequest(cookies: { get(name: string): { value: string } | undefined; getAll(): { name: string; value: string }[] }): string | undefined {
  const direct = cookies.get(SESSION_COOKIE)?.value;
  if (direct) return direct;
  const chunked = cookies
    .getAll()
    .filter((cookie) => cookie.name === SESSION_COOKIE || cookie.name.startsWith(`${SESSION_COOKIE}.`))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((cookie) => cookie.value)
    .join("");
  return chunked || undefined;
}
