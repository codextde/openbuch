/* Lesen des Bodys an den OAuth-Endpunkten; die Grenze je Adresse steht in oauth-rate-limit.ts */

export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** Body als Formular (RFC 6749), JSON wird ebenfalls angenommen */
export const formular = (request: Request, text: string) =>
  (request.headers.get("content-type") ?? "").includes("application/json")
    ? new URLSearchParams((parseJson(text) ?? {}) as Record<string, string>)
    : new URLSearchParams(text);
