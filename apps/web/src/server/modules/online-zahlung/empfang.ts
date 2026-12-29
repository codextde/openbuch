import { z } from "zod";
import { readBodyLimited } from "../../body-limit.ts";
import { ZAHLUNGSANBIETER } from "../../db/openbuch/online-zahlung.ts";
import { schreibsperre } from "../../nur-lesen.ts";
import { anfrageIp, GRENZE_MELDUNG, versuchZaehlen } from "../kundenlinks/index.ts";
import { nachfragen } from "./lauf.ts";
import { zahlungMit } from "./zahlungen.ts";
import { ladeZugang } from "./zugaenge.ts";

/*
 * Meldungen der Zahlungsdienstleister, ohne Anmeldung von außen erreichbar. Eine Meldung nennt nur, nach welcher Zahlung OpenBuch
 * fragen soll; den Stand holt es danach selbst beim Anbieter. Antworten haben keinen Inhalt und verraten nicht, ob es eine Zahlung
 * gibt. Bei einem Fehler auf unserer Seite antwortet OpenBuch mit 503, dann meldet sich der Anbieter noch einmal.
 */

const MAX_BODY = 512 * 1024;

const antwort = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function empfangeZahlungsmeldung(request: Request, name: string): Promise<Response> {
  const provider = z.enum(ZAHLUNGSANBIETER).safeParse(name).data;
  if (!provider) return antwort(404);
  if (!(await versuchZaehlen(GRENZE_MELDUNG, `${provider}:${anfrageIp(request)}`))) return antwort(429);
  if (schreibsperre()) return antwort(503);
  const bytes = await readBodyLimited(request, MAX_BODY);
  if (!bytes) return antwort(413);
  const zugang = await ladeZugang(provider);
  if (!zugang?.adapter.meldungen(zugang.zugang)) return antwort(404);
  try {
    const meldung = await zugang.adapter.meldung(
      zugang.zugang,
      request.headers,
      new TextDecoder().decode(bytes),
      async (ref) => (await zahlungMit(provider, ref)) !== null,
    );
    if (meldung.art === "ungueltig") return antwort(400);
    const zahlung = meldung.art === "zahlung" ? await zahlungMit(provider, meldung.ref) : null;
    if (zahlung) await nachfragen(zahlung);
    return antwort(200);
  } catch (error) {
    console.error(`Meldung von ${zugang.adapter.name}`, error);
    return antwort(503);
  }
}
