/**
 * Where a Steam sign-in may come back to, besides the start page: the Claude app's consent screen
 * (7.6) and a friend link (7.7). Only these paths on this site, never another site.
 */
const BACK = ["/oauth/authorize?", "/friends?add="];

export const returnPath = (next: string | null | undefined): string | null =>
  next && BACK.some((p) => next.startsWith(p)) ? next : null;
