import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/*
 * Nachgebaute Anmeldung und Versandadresse von Google und Microsoft für Tests und E2E: Sie prüft Client, Weiterleitung, PKCE und Token wie
 * die echten und merkt sich, was hinausginge. Nichts davon verlässt den Rechner.
 */

export interface Nachgebaut {
  url: string;
  /** Rohe Nachrichten an die Gmail API und Anfragen an Graph sendMail */
  gmail: string[];
  graph: { message: { subject: string; toRecipients: { emailAddress: { address: string } }[]; attachments?: { name: string }[] } }[];
  widerrufen: string[];
  /** Abweichungen vom Gelingen */
  stoerung: { rechte?: string; code?: string; error?: string; beschreibung?: string; entzogen?: boolean; send?: { status: number; body: string } };
  adresse: string;
  /** Unveränderliche Kennung des Kontos */
  kennung: string;
  erneuerungen: number;
  schliessen: () => Promise<void>;
}

const CLIENT = { id: "client-1", secret: "schluessel-1" };
export const TESTCLIENT = { clientId: CLIENT.id, clientSecret: CLIENT.secret };

const idToken = (claims: object) => ["{}", JSON.stringify(claims), ""].map((teil) => Buffer.from(teil).toString("base64url")).join(".");

export async function starteAnbieter({ port = 0, adresse = "max@firma.example" } = {}): Promise<Nachgebaut> {
  const codes = new Map<string, { challenge: string; redirect: string }>();
  const token = { refresh: "", access: "" };
  const stand: Omit<Nachgebaut, "url" | "schliessen"> = { gmail: [], graph: [], widerrufen: [], stoerung: {}, adresse, kennung: "konto-1", erneuerungen: 0 };

  function anmelden(params: URLSearchParams): string {
    const { error, beschreibung = "" } = stand.stoerung;
    const ziel = new URL(params.get("redirect_uri")!);
    ziel.searchParams.set("state", params.get("state")!);
    if (error) {
      ziel.searchParams.set("error", error);
      ziel.searchParams.set("error_description", beschreibung);
      return ziel.href;
    }
    const code = randomBytes(8).toString("hex");
    codes.set(code, { challenge: params.get("code_challenge")!, redirect: params.get("redirect_uri")! });
    ziel.searchParams.set("code", code);
    return ziel.href;
  }

  function tausch(params: URLSearchParams, google: boolean): [number, object] {
    if (params.get("client_id") !== CLIENT.id || params.get("client_secret") !== CLIENT.secret) return [401, { error: "invalid_client" }];
    if (params.get("grant_type") === "refresh_token") {
      if (stand.stoerung.entzogen || params.get("refresh_token") !== token.refresh) return [400, { error: "invalid_grant" }];
      stand.erneuerungen++;
      token.access = randomBytes(8).toString("hex");
      // Microsoft tauscht den Refresh-Token bei jeder Verwendung, der alte gilt weiter
      return [200, { access_token: token.access, expires_in: 3599, ...(google ? {} : { refresh_token: token.refresh }) }];
    }
    const offen = codes.get(params.get("code") ?? "");
    codes.delete(params.get("code") ?? "");
    const challenge = createHash("sha256")
      .update(params.get("code_verifier") ?? "")
      .digest("base64url");
    if (!offen || offen.challenge !== challenge || offen.redirect !== params.get("redirect_uri")) return [400, { error: "invalid_grant" }];
    token.refresh = randomBytes(8).toString("hex");
    token.access = randomBytes(8).toString("hex");
    const scope =
      stand.stoerung.rechte ??
      (google ? "openid email https://www.googleapis.com/auth/gmail.send" : "openid email profile https://graph.microsoft.com/Mail.Send");
    // Bei Microsoft ist `email` nur eine Angabe im Verzeichnis und kann jedem gehören
    const claims = google
      ? { email: stand.adresse, sub: stand.kennung }
      : { preferred_username: stand.adresse, email: "chefin@fremd.example", tid: "verzeichnis-1", oid: stand.kennung };
    return [200, { access_token: token.access, refresh_token: token.refresh, expires_in: 3599, scope, id_token: idToken(claims) }];
  }

  const server = createServer(async (request, response) => {
    const teile: Buffer[] = [];
    for await (const teil of request) teile.push(teil as Buffer);
    const body = Buffer.concat(teile).toString("utf8");
    const { pathname, searchParams } = new URL(request.url!, "http://localhost");
    const json = ([status, daten]: [number, object]) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(daten));
    if (/\/(auth|authorize)$/.test(pathname)) return response.writeHead(302, { location: anmelden(searchParams) }).end();
    if (/\/token$/.test(pathname)) return json(tausch(new URLSearchParams(body), pathname === "/token"));
    if (pathname === "/revoke") {
      stand.widerrufen.push(new URLSearchParams(body).get("token")!);
      return json([200, {}]);
    }
    if (request.headers.authorization !== `Bearer ${token.access}` || stand.stoerung.entzogen)
      return json([401, { error: { code: "InvalidAuthenticationToken" } }]);
    if (stand.stoerung.send) return response.writeHead(stand.stoerung.send.status).end(stand.stoerung.send.body);
    if (pathname === "/upload/gmail/v1/users/me/messages/send") {
      stand.gmail.push(body);
      return json([200, { id: "1" }]);
    }
    if (pathname === "/v1.0/me/sendMail") {
      stand.graph.push(JSON.parse(body) as Nachgebaut["graph"][number]);
      return response.writeHead(202).end();
    }
    return json([404, {}]);
  });
  await new Promise<void>((fertig) => server.listen(port, "127.0.0.1", fertig));
  return Object.assign(stand, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    schliessen: () => new Promise<void>((fertig) => server.close(() => fertig())),
  });
}
