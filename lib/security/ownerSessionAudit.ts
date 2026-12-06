import { sha256Hex } from "./personalAccess";

/**
 * A device fingerprint made on the server from request headers that stay the same on one browser
 * and change across browsers and devices: user-agent, language, client hints. It is a hash, never
 * a unique identifier, and says "this looks like a device already seen" or not.
 */
export async function deviceFingerprint(headers: Pick<Headers, "get">): Promise<string> {
  const parts = ["user-agent", "accept-language", "sec-ch-ua", "sec-ch-ua-platform", "sec-ch-ua-mobile"]
    .map((name) => (headers.get(name) || "").trim().toLowerCase());
  return sha256Hex(`owner-device:v1|${parts.join("|")}`);
}
