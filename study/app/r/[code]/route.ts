import { createServerClient } from "@supabase/ssr";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { captureReferralAttribution } from "@/lib/referrals";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

function studyRedirect(request: NextRequest): NextResponse {
  const destination = new URL("/", request.url);
  const response = NextResponse.redirect(destination, {
    status: 303,
  });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function referralUserClient(
  request: NextRequest,
  response: NextResponse,
) {
  return createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) {
          request.cookies.set(name, value);
        }
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const { code } = await context.params;
  const response = studyRedirect(request);
  const userClient = referralUserClient(request, response);
  const attribution = await captureReferralAttribution({
    code,
    cookieStore: request.cookies,
    userClient,
  });
  if (!attribution) return response;

  response.cookies.set(
    attribution.name,
    attribution.value,
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: attribution.expires,
    },
  );
  return response;
}
