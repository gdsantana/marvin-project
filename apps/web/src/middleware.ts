import { NextResponse, type NextRequest } from "next/server";
import { initialTargetHeader } from "@/components/workspace-route-data";

/** Layouts do not receive the URL, and the workspace layout prepares the first load of the requested screen. */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(initialTargetHeader, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/", "/(settings|new|accounts|investments|cards|entries|statements|reports)/:path*"] };
