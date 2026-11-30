import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

// Keeps the Supabase session fresh and sends signed-out visitors to /login.
// API routes do their own checks (the webhook must stay public for Meta).
export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  const sb = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );
  // getClaims checks the session token locally when the project uses signing keys, so most
  // page loads skip a round trip to Supabase Auth (it falls back to the Auth server otherwise).
  const { data } = await sb.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;
  const path = req.nextUrl.pathname;
  if (!user && path !== "/login") {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return res;
}

export const config = {
  matcher: ["/((?!api/|_next/|sw.js|manifest.webmanifest|icon|apple-icon|badge|favicon).*)"],
};
