import type { NextFunction, Request, Response } from "express";

// Lets browsers and the Cloudflare edge reuse a public GET answer for a few seconds.
// Only anonymous requests are cached: anything carrying a cookie or an Authorization header
// (a signed-in customer, a shop owner, an admin) is marked private, so nobody ever sees someone else's data.
export function publicCache(seconds: number, staleSeconds = seconds * 3) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET") return next();
    res.setHeader("Vary", "Authorization, Cookie");
    const signedIn = Boolean(req.headers.authorization || req.headers.cookie);
    res.setHeader(
      "Cache-Control",
      signedIn ? "private, no-store" : `public, max-age=${seconds}, stale-while-revalidate=${staleSeconds}`,
    );
    next();
  };
}
