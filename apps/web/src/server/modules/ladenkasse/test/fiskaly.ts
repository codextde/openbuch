import { createHash } from "node:crypto";
import { signiere, type Testaussteller, testaussteller, type Testschluessel, testschluessel, testzertifikat } from "./signieren.ts";

/*
 * Nachgebautes fiskaly SIGN DE nach der veröffentlichten Beschreibung der API (Version 2.2.3): Anmeldung, Lebenslauf einer
 * TSS, Kassen, Vorgänge und Export. Es signiert wirklich, jeder Beleg eines Tests lässt sich also nachrechnen. Was
 * fiskaly ablehnen würde, lehnt es auch ab. Mit der echten Testumgebung verglichen am 02.01.2027: Codes, Zähler, Wiederholungen
 * und dass fiskaly Belegdaten schon zum Beginn annimmt und in die Aufzeichnung schreibt; zu leeren Daten zwingt es also nicht.
 * Nur für Tests und Browsertests; echt verkauft damit niemand, den Aussteller seiner Zertifikate kennt OpenBuch nicht
 * (tse/aussteller.ts).
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** So viele Einträge hat eine TSE über sich selbst, bevor sie das erste Mal verkauft: Uhr gestellt, Selbsttest, Anmeldungen */
export const EIGENE_EINTRAEGE = 31;
const PUK = "TESTPUK234";
/** Kurve und Verfahren wie in der echten Testumgebung */
export const fiskalySchluessel = (): Testschluessel => testschluessel("secp256r1", "ecdsa-plain-SHA256");

interface Transaktion {
  nummer: number;
  kasse: string;
  seriennummer: string;
  state: "ACTIVE" | "FINISHED" | "CANCELLED";
  revision: number;
  start: number;
  ende?: number;
  raw?: { process_type: string; process_data: string };
  zaehler: number;
  signatur: string;
}

interface Tss {
  state: string;
  pin: string | null;
  admin: boolean;
  schluessel: Testschluessel;
  zertifikat: string;
  /** Ein anderer Schlüssel als der, den sie nennt */
  signiertMit?: Testschluessel;
  kassen: Map<string, string>;
  transaktionen: Map<string, Transaktion>;
  exporte: Map<string, { fragen: number; von: number; bis: number }>;
  zaehler: number;
}

/** Was eine Anfrage stört. `danach`: fiskaly verarbeitet sie, nur die Antwort kommt nicht an */
export type Stoerung = { art: "stumm" | "danach_stumm" } | { art: "langsam"; ms: number } | { art: "status"; status: number; code?: string; warten?: number };

export interface Anfrageinfo {
  method: string;
  pfad: string;
  revision: number | null;
  state: string | null;
  /** Die Anfrage trägt Art oder Daten eines Belegs */
  daten: boolean;
}

/** Vorgänge, die schon mit Belegdaten beginnen: Nach DSFinV-K, Anhang I, sind sie dort leer. fiskaly fiele es nicht auf */
export const beginntMitDaten = (anfragen: readonly Anfrageinfo[]) => anfragen.filter(({ revision, daten }) => revision === 1 && daten);

export interface TestFiskaly {
  /** Ein Schlüssel gehört bei fiskaly zu genau einer Umgebung; das Secret ist „test_secret“ */
  apiKey: string;
  fetch: (url: URL, init: RequestInit) => Promise<Response>;
  /** Stört jede Anfrage, zu der es etwas zurückgibt */
  stoere: (wahl: ((anfrage: Anfrageinfo) => Stoerung | undefined) | null) => void;
  anfragen: Anfrageinfo[];
  tss: Map<string, Tss>;
  /** Uhr der TSE */
  stelle: (uhr: () => Date) => void;
}

class Abgelehnt extends Error {
  constructor(
    readonly status: number,
    /** Bei der Anmeldung nennt fiskaly keinen */
    readonly code?: string,
  ) {
    super(code);
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Eine Datei in einem TAR, so wie das Finanzamt den Export bekommt */
function tar(name: string, inhalt: string): Buffer<ArrayBuffer> {
  const daten = Buffer.from(inhalt);
  const kopf = Buffer.alloc(512);
  kopf.write(name, 0);
  kopf.write("0000644\0", 100);
  kopf.write(`${daten.length.toString(8).padStart(11, "0")}\0`, 124);
  kopf.write("        0", 148);
  kopf.write("ustar\u000000", 257);
  const summe = kopf.reduce((a, b) => a + b, 0);
  kopf.write(`${summe.toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([kopf, daten, Buffer.alloc((512 - (daten.length % 512)) % 512), Buffer.alloc(1024)]);
}

export interface Fiskalyoptionen {
  umgebung?: "TEST" | "LIVE";
  zertifikatBis?: string;
  exportSofort?: boolean;
  aussteller?: Testaussteller;
}

export function testFiskaly({
  umgebung = "TEST",
  zertifikatBis = "20311231",
  exportSofort = false,
  aussteller = testaussteller(),
}: Fiskalyoptionen = {}): TestFiskaly {
  const apiKey = `key_${umgebung.toLowerCase()}`;
  const tss = new Map<string, Tss>();
  const anfragen: Anfrageinfo[] = [];
  const zustand = { stoerung: null as ((anfrage: Anfrageinfo) => Stoerung | undefined) | null, uhr: () => new Date() };
  const jetzt = () => Math.floor(zustand.uhr().getTime() / 1000);

  const seriennummer = (t: Tss) => createHash("sha256").update(Buffer.from(t.schluessel.oeffentlich, "base64")).digest("hex");
  const tssAntwort = (id: string, t: Tss) => ({
    _id: id,
    _type: "TSS",
    _env: umgebung,
    state: t.state,
    serial_number: seriennummer(t),
    public_key: t.schluessel.oeffentlich,
    certificate: t.zertifikat,
    signature_algorithm: t.schluessel.algorithmus,
    signature_timestamp_format: "unixTime",
    signature_counter: String(t.zaehler),
    bsi_certification_id: "0000-2026",
  });
  /** Den Zähler nennt fiskaly in der ersten Antwort als Zahl und danach als Text */
  const txAntwort = (t: Tss, tx: Transaktion, neu = false) => ({
    _type: "TRANSACTION",
    _env: umgebung,
    number: tx.nummer,
    state: tx.state,
    revision: tx.revision,
    latest_revision: tx.revision,
    client_id: tx.kasse,
    client_serial_number: tx.seriennummer,
    tss_serial_number: seriennummer(t),
    time_start: tx.start,
    ...(tx.ende ? { time_end: tx.ende } : {}),
    schema: tx.raw ? { raw: tx.raw } : {},
    log: { operation: tx.ende ? "Finish" : "Start", timestamp: tx.ende ?? tx.start, timestamp_format: "unixTime" },
    signature: {
      value: tx.signatur,
      algorithm: t.schluessel.algorithmus,
      counter: neu ? tx.zaehler : String(tx.zaehler),
      public_key: t.schluessel.oeffentlich,
    },
  });

  const hole = (id: string): Tss => {
    const t = tss.get(id);
    if (!t) throw new Abgelehnt(404, "E_TSS_NOT_FOUND");
    return t;
  };
  const bereit = (t: Tss) => {
    if (t.state === "DISABLED") throw new Abgelehnt(423, "E_TSS_DISABLED");
    if (t.state !== "INITIALIZED") throw new Abgelehnt(400, "E_TSS_NOT_INITIALIZED");
  };

  function schreibeTransaktion(t: Tss, id: string, revision: number, body: Record<string, unknown>): { tx: Transaktion; neu: boolean } {
    bereit(t);
    if (!UUID.test(id)) throw new Abgelehnt(400, "E_PARSER");
    const kasse = String(body.client_id);
    const serial = t.kassen.get(kasse);
    if (!serial) throw new Abgelehnt(400, "E_CLIENT_NOT_FOUND");
    const alt = t.transaktionen.get(id);
    const raw = (body.schema as { raw?: Transaktion["raw"] } | undefined)?.raw;
    // Dieselbe Anfrage noch einmal: dieselbe Antwort, keine neue Signatur
    const gleich = alt?.revision === revision && alt.state === body.state && JSON.stringify(alt.raw) === JSON.stringify(raw);
    if (gleich) return { tx: alt, neu: false };
    if (alt && !raw) throw new Abgelehnt(409, "E_TX_NO_TYPE_DEFINED");
    if (revision !== (alt?.revision ?? 0) + 1 || (alt && alt.state !== "ACTIVE")) throw new Abgelehnt(400, "E_TX_UPSERT");
    t.zaehler += 1;
    const zeit = jetzt();
    const beendet = raw && body.state !== "ACTIVE";
    const tx: Transaktion = {
      nummer: alt?.nummer ?? t.transaktionen.size + 1,
      kasse,
      seriennummer: serial,
      state: body.state as Transaktion["state"],
      revision,
      start: alt?.start ?? zeit,
      ...(raw ? { raw } : {}),
      ...(beendet ? { ende: zeit } : {}),
      zaehler: t.zaehler,
      signatur: Buffer.from("start").toString("base64"),
    };
    if (beendet)
      tx.signatur = signiere(
        t.signiertMit ?? t.schluessel,
        {
          kasse: serial,
          vorgangsdaten: Buffer.from(raw.process_data, "base64").toString("utf8"),
          transaktion: tx.nummer,
          zaehler: tx.zaehler,
          start: new Date(tx.start * 1000).toISOString(),
          ende: new Date(zeit * 1000).toISOString(),
          algorithmus: t.schluessel.algorithmus,
          zeitformat: "unixTime",
          schluessel: t.schluessel.oeffentlich,
        },
        raw.process_type,
      );
    t.transaktionen.set(id, tx);
    return { tx, neu: true };
  }

  function aendereTss(t: Tss, id: string, state: string): Response {
    if (state === "UNINITIALIZED" && t.state !== "CREATED") throw new Abgelehnt(400, "E_ILLEGAL_TSS_STATE_CHANGE");
    if (state !== "UNINITIALIZED" && !t.admin) throw new Abgelehnt(401, "E_UNAUTHORIZED");
    if (state === "INITIALIZED" && t.state !== "UNINITIALIZED") throw new Abgelehnt(400, "E_ILLEGAL_TSS_STATE_CHANGE");
    t.state = state;
    return json(200, tssAntwort(id, t));
  }

  function antworte(method: string, teile: string[], query: URLSearchParams, body: Record<string, unknown>): Response {
    const [art, id = "", unter, unterId = "", datei] = teile;
    if (art === "auth") {
      if (body.api_key !== apiKey || body.api_secret !== "test_secret") throw new Abgelehnt(401);
      return json(200, { access_token: "token", access_token_claims: { env: umgebung }, access_token_expires_at: Math.floor(Date.now() / 1000) + 3600 });
    }
    if (art !== "tss") throw new Abgelehnt(404, "E_ID_NOT_FOUND");
    if (!unter && method === "PUT") {
      const alt = tss.get(id);
      if (alt && alt.state !== "CREATED") throw new Abgelehnt(409, "E_TSS_CONFLICT");
      const schluessel = fiskalySchluessel();
      const neu: Tss = alt ?? {
        state: "CREATED",
        pin: null,
        admin: false,
        schluessel,
        zertifikat: testzertifikat(schluessel.oeffentlich, aussteller, { bis: zertifikatBis }),
        kassen: new Map(),
        transaktionen: new Map(),
        exporte: new Map(),
        zaehler: EIGENE_EINTRAEGE,
      };
      tss.set(id, neu);
      return json(200, { ...tssAntwort(id, neu), admin_puk: PUK });
    }
    const t = hole(id);
    if (!unter) return method === "PATCH" ? aendereTss(t, id, String(body.state)) : json(200, tssAntwort(id, t));
    if (unter === "admin" && method === "PATCH") {
      if (body.admin_puk !== PUK || String(body.new_admin_pin).length < 6) throw new Abgelehnt(400, "E_CHANGE_ADMIN_PIN_FAILED");
      t.pin = String(body.new_admin_pin);
      return json(200, {});
    }
    if (unter === "admin") {
      if (unterId === "auth" && (t.pin === null || body.admin_pin !== t.pin)) throw new Abgelehnt(401, "E_ADMIN_LOGIN_FAILED");
      t.admin = unterId === "auth";
      return json(200, {});
    }
    if (unter === "client") {
      // Dieselbe Kasse noch einmal angemeldet nimmt fiskaly an, auch ohne Admin
      if (method === "PUT" && t.kassen.get(unterId) !== body.serial_number) {
        if (!t.admin) throw new Abgelehnt(401, "E_UNAUTHORIZED");
        bereit(t);
        if (t.kassen.has(unterId)) throw new Abgelehnt(409, "E_CLIENT_CONFLICT");
        if ([...tss.values()].some((andere) => andere.kassen.has(unterId))) throw new Abgelehnt(403, "E_ACCESS_DENIED");
        t.kassen.set(unterId, String(body.serial_number));
      }
      const serial = t.kassen.get(unterId);
      if (!serial) throw new Abgelehnt(404, "E_CLIENT_NOT_FOUND");
      return json(200, { _id: unterId, serial_number: serial, state: "REGISTERED" });
    }
    if (unter === "tx") {
      if (method === "PUT") {
        const { tx, neu } = schreibeTransaktion(t, unterId, Number(query.get("tx_revision") ?? 0), body);
        return json(200, txAntwort(t, tx, neu));
      }
      const tx = t.transaktionen.get(unterId);
      if (!tx) throw new Abgelehnt(404, "E_TX_NOT_FOUND");
      return json(200, txAntwort(t, tx));
    }
    if (unter === "export") {
      if (datei) {
        const { von, bis } = t.exporte.get(unterId)!;
        const imAusschnitt = [...t.transaktionen.values()].filter((tx) => tx.zaehler >= von && tx.zaehler <= bis);
        const zeilen = imAusschnitt.map((tx) => `${tx.nummer};${tx.state};${tx.zaehler};${tx.signatur}`);
        return new Response(tar("transaktionen.csv", zeilen.join("\n")));
      }
      // Erst die zweite Frage meldet „fertig“, wie bei einem kleinen Export
      const alt = t.exporte.get(unterId) ?? { fragen: 0, von: Number(query.get("start_signature_counter")), bis: Number(query.get("end_signature_counter")) };
      if (alt.bis < alt.von) throw new Abgelehnt(400, "E_PARAMETER_MISMATCH");
      t.exporte.set(unterId, { ...alt, fragen: alt.fragen + 1 });
      return json(200, { _id: unterId, state: alt.fragen > 0 || exportSofort ? "COMPLETED" : "PENDING" });
    }
    throw new Abgelehnt(404, "E_ID_NOT_FOUND");
  }

  const stumm = (signal: AbortSignal | null | undefined) =>
    new Promise<Response>((_, nein) => signal?.addEventListener("abort", () => nein(signal.reason as Error), { once: true }));

  return {
    apiKey,
    tss,
    anfragen,
    stoere: (wahl) => {
      zustand.stoerung = wahl;
    },
    stelle: (uhr) => {
      zustand.uhr = uhr;
    },
    fetch: async (url, init) => {
      const method = init.method ?? "GET";
      const body = (typeof init.body === "string" ? JSON.parse(init.body) : {}) as Record<string, unknown>;
      const teile = url.pathname.replace("/api/v2/", "").split("/").filter(Boolean);
      const revision = url.searchParams.has("tx_revision") ? Number(url.searchParams.get("tx_revision")) : null;
      const info = {
        method,
        pfad: url.pathname.replace("/api/v2", ""),
        revision,
        state: (body.state as string) ?? null,
        daten: Object.keys(body.schema ?? {}).length > 0,
      };
      anfragen.push(info);
      const stoerung = zustand.stoerung?.(info);
      if (stoerung?.art === "stumm") return stumm(init.signal);
      if (stoerung?.art === "langsam") await Promise.race([new Promise((weiter) => setTimeout(weiter, stoerung.ms)), stumm(init.signal)]);
      if (stoerung?.art === "status") {
        const kopf: Record<string, string> = stoerung.warten === undefined ? {} : { "retry-after": String(stoerung.warten) };
        return json(stoerung.status, { code: stoerung.code ?? "", message: "" }, kopf);
      }
      const token = new Headers(init.headers).get("authorization");
      try {
        if (teile[0] !== "auth" && token !== "Bearer token") throw new Abgelehnt(401, "E_UNAUTHORIZED");
        const antwort = antworte(method, teile, url.searchParams, body);
        return stoerung?.art === "danach_stumm" ? await stumm(init.signal) : antwort;
      } catch (error) {
        if (error instanceof Abgelehnt) return json(error.status, { code: error.code, message: "", status_code: error.status });
        throw error;
      }
    },
  };
}

export const FISKALY_HOST = "kassensichv-middleware.fiskaly.com";

/** Leitet Anfragen an fiskaly auf den Nachbau um; alle anderen gehen weiter wie bisher. Liefert, was das rückgängig macht */
export function fangeFiskalyAb(fiskaly: TestFiskaly): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    return url.hostname === FISKALY_HOST ? fiskaly.fetch(url, init) : original(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}
