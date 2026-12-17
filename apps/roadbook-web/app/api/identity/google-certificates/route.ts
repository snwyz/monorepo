import { createGoogleCertificateRelay } from "@/infrastructure/identity-access/google-certificate-relay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const relay = createGoogleCertificateRelay();

export function GET() {
  return relay(process.env.GOOGLE_CERTIFICATE_SIGNING_KEY);
}
