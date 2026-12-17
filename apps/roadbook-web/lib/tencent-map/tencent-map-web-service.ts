import { createHash } from "node:crypto";

interface TencentMapWebServiceResult {
  data: unknown;
  ok: boolean;
}

type ServiceParams = Record<string, string | undefined>;
type ServicePath =
  | "/ws/geocoder/v1"
  | "/ws/coord/v1/translate"
  | "/ws/location/v1/ip"
  | "/ws/weather/v1/"

  | "/ws/place/v1/suggestion"
  | "/ws/direction/v1/driving/"
  | "/ws/direction/v1/walking/"
  | "/ws/direction/v1/bicycling/";

export async function requestTencentMapWebService(
  path: ServicePath,
  params: ServiceParams,
): Promise<TencentMapWebServiceResult> {
  const key = process.env.TENCENT_MAP_KEY ?? process.env.NEXT_PUBLIC_TENCENT_MAP_KEY;
  const secretKey = process.env.TENCENT_MAP_SK;
  if (!key) throw new Error("缺少 TENCENT_MAP_KEY");

  const entries = Object.entries({ ...params, key })
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .sort(([left], [right]) => left.localeCompare(right));
  const rawQuery = entries.map(([name, value]) => `${name}=${value}`).join("&");
  const url = new URL(`https://apis.map.qq.com${path}`);
  for (const [name, value] of entries) url.searchParams.set(name, value);

  if (secretKey) {
    const signature = createHash("md5")
      .update(`${path}?${rawQuery}${secretKey}`)
      .digest("hex");
    url.searchParams.set("sig", signature);
  }

  const response = await fetch(url, {
    redirect: "error",
    cache: "no-store",
    headers: { "x-legacy-url-decode": "no" },
    signal: AbortSignal.timeout(10_000),
  });
  return { data: await response.json(), ok: response.ok };
}
