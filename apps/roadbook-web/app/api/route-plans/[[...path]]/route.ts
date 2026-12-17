import "server-only";
import { createRouteBackendProxy } from "@/infrastructure/identity-access/auth-backend-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handle = createRouteBackendProxy();
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
