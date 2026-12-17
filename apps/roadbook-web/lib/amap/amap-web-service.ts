import { createHash } from "node:crypto";

interface AmapWebServiceResult {
  data: unknown;
  ok: boolean;
}

interface AmapErrorPayload {
  info?: unknown;
  infocode?: unknown;
}

type AmapAuthenticationMode = "jscode" | "signature";

interface AmapCredentials {
  key: string;
  securityCode: string;
}

let preferredAuthenticationMode: AmapAuthenticationMode = "jscode";

export function getAmapJsCredentials(): AmapCredentials {
  const key = process.env.NEXT_PUBLIC_AMAP_KEY;
  const securityCode = process.env.AMAP_SK;
  if (!key) throw new Error("缺少 NEXT_PUBLIC_AMAP_KEY");
  if (!securityCode) throw new Error("缺少 AMAP_SK");
  return { key, securityCode };
}

export function createAmapAuthenticatedUrl(
  origin: string,
  path: string,
  params: URLSearchParams,
  mode: AmapAuthenticationMode,
  credentials: AmapCredentials = getAmapJsCredentials(),
) {
  const { key, securityCode } = credentials;
  const url = new URL(path, origin);
  for (const [name, value] of params) {
    if (!["key", "jscode", "sig"].includes(name)) url.searchParams.append(name, value);
  }
  url.searchParams.set("key", key);
  if (mode === "jscode") {
    url.searchParams.set("jscode", securityCode);
    return url;
  }
  const signatureSource = [...url.searchParams.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  url.searchParams.set(
    "sig",
    createHash("md5").update(`${signatureSource}${securityCode}`, "utf8").digest("hex"),
  );
  return url;
}

export function hasInvalidAmapSignature(payload: unknown) {
  if (!payload || typeof payload !== "object") return false;
  const result = payload as AmapErrorPayload;
  return result.info === "INVALID_USER_SIGNATURE" || String(result.infocode) === "10007";
}

type ServiceParams = Record<string, string | undefined>;
type ServicePath =
  | "/v3/geocode/regeo"
  | "/v3/assistant/coordinate/convert"
  | "/v3/ip"
  | "/v3/config/district"
  | "/v3/place/text"

  | "/v3/assistant/inputtips"
  | "/v3/direction/driving"
  | "/v3/direction/walking"
  | "/v4/direction/bicycling";

export async function requestAmapWebService(
  path: ServicePath,
  params: ServiceParams,
): Promise<AmapWebServiceResult> {
  const searchParams = new URLSearchParams();
  for (const [name, value] of Object.entries({
    ...params,
    output: "json",
  })) {
    if (typeof value === "string") searchParams.set(name, value);
  }
  const request = async (mode: AmapAuthenticationMode) => {
    const url = createAmapAuthenticatedUrl("https://restapi.amap.com", path, searchParams, mode);
    const response = await fetch(url, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return { data: await response.json(), ok: response.ok };
  };
  const mode = preferredAuthenticationMode;
  const result = await request(mode);
  if (mode === "jscode" && hasInvalidAmapSignature(result.data)) {
    const signedResult = await request("signature");
    if (!hasInvalidAmapSignature(signedResult.data)) preferredAuthenticationMode = "signature";
    return signedResult;
  }
  return result;
}
