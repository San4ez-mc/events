/**
 * The visitor's IP address for the API, which this server calls directly on localhost: nginx puts the real address in
 * X-Real-IP, and the API trusts that header only from localhost. Used to credit invitations whose code got lost.
 */
export function visitorIpHeader(request: Request): Record<string, string> {
  const ip = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return ip ? { "X-Real-IP": ip } : {};
}
