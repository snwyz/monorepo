import "server-only";
import { createAuthBackendProxy } from "@/infrastructure/identity-access/auth-backend-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const handle = createAuthBackendProxy();
type Context = { params: Promise<{ action: string[] }> };
export async function GET(request: Request, context: Context) {
  return handle(request, (await context.params).action.join("/"));
}
export async function POST(request: Request, context: Context) {
  return handle(request, (await context.params).action.join("/"));
}
