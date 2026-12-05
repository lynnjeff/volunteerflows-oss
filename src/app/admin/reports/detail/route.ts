import { reportResponse } from "@/lib/report-files";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return reportResponse("detail", new URL(req.url));
}
