import { notFound } from "next/navigation";
import { RouteImportVerification } from "@/components/route-import/route-import-verification";

export default function RouteImportVerificationPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <RouteImportVerification />;
}
