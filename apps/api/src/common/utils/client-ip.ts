import type { Request } from "express";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The visitor's IP address. The API sits behind nginx (and the website's server calls it on localhost), so the socket
 * address is always the loopback: the real one is in X-Real-IP, which is only trusted when the request came from there.
 */
export function clientIp(req: Request): string | undefined {
  const socketIp = req.socket?.remoteAddress ?? req.ip;
  const forwarded = req.headers["x-real-ip"];
  if (socketIp && LOOPBACK.has(socketIp) && typeof forwarded === "string" && forwarded.trim()) return forwarded.trim();
  return socketIp ?? undefined;
}
