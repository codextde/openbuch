import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, connect, isIPv6, type Socket } from "node:net";
import { z } from "zod";
import { jeFirma } from "../../../firmen/kontext.ts";
import { inReihe } from "../ablauf/reihe.ts";
import { NEUE_TSE, TseError } from "./schnittstelle.ts";

/*
 * Mit der TSE in einem Epson-Drucker oder EPS TSE Server sprechen: ePOS-Device XML über TCP, darin JSON (Epson, „TSE
 * Developer's Guide“ 1.0.1 und „JSON Specification“). Jede Nachricht endet mit einem Nullzeichen. Das Gerät öffnet die TSE
 * immer nur für einen; deshalb öffnet OpenBuch sie je Aufgabe und schließt sie danach wieder, auch nach einem Abbruch.
 * Ohne das Schließen bliebe sie eine Minute gesperrt.
 */

export interface EpsonGeraet {
  host: string;
  port: number;
  /** Name der TSE im Gerät, ab Werk „local_TSE“ */
  geraet: string;
}

/** Nur das eigene Netz: Die PIN geht unverschlüsselt über die Leitung */
const EIGENES_NETZ = new BlockList();
for (const [netz, breite] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["127.0.0.0", 8],
] as const)
  EIGENES_NETZ.addSubnet(netz, breite, "ipv4");
for (const [netz, breite] of [
  ["fc00::", 7],
  ["fe80::", 10],
  ["::1", 128],
] as const)
  EIGENES_NETZ.addSubnet(netz, breite, "ipv6");

async function adresse(host: string): Promise<string> {
  const ziele = await lookup(host, { all: true }).catch(() => []);
  const [ziel] = ziele;
  if (!ziel) throw new TseError(`Unter „${host}“ findet OpenBuch kein Gerät.`);
  const fremd = ziele.some(({ address }) => !EIGENES_NETZ.check(address, isIPv6(address) ? "ipv6" : "ipv4"));
  if (fremd)
    throw new TseError("Der Drucker muss im selben Netz stehen wie dein OpenBuch. Über das Internet oder ein VPN verbindet OpenBuch keine TSE.", {
      abgelehnt: true,
    });
  return ziel.address;
}

/** Was eine Funktion der TSE ablehnt; `code` wie in Epsons Liste */
export class EpsonAbgelehntError extends TseError {
  readonly code: string;
  constructor(code: string) {
    super(MELDUNG.find(([muster]) => muster.test(code))?.[1] ?? `Die TSE im Drucker lehnt ab (${code}).`, { abgelehnt: KEIN_AUSFALL.test(code) });
    this.code = code;
  }
}

/** PIN, Kennung oder Aufbau der Anfrage: Die TSE läuft, nur so nimmt sie nichts an. Abgelaufen und stillgelegt ist sie für immer */
const KEIN_AUSFALL = /AUTHENTICATION_FAILED|PIN_BLOCKED|CLIENT_NOT_REGISTERED|UNAUTHENTICATED|NOT_AUTHORIZED|^JSON_ERROR|CERTIFICATE_EXPIRED|DECOMMISSIONED/;

const MELDUNG: readonly (readonly [RegExp, string])[] = [
  [/CERTIFICATE_EXPIRED/, `Das Zertifikat der TSE ist abgelaufen. ${NEUE_TSE}`],
  [/PIN_BLOCKED/, "Die PIN der TSE ist nach falschen Eingaben gesperrt. Mit der PUK gibst du sie frei, mit dem Programm des Druckerherstellers."],
  [/AUTHENTICATION_FAILED/, "Die PIN der TSE stimmt nicht."],
  [/STORE_FULL|SIGNATURES_EXCEEDED/, "Der Speicher der TSE ist voll."],
  [/SELF_?TEST/, "Die TSE muss sich erst selbst prüfen, das dauert bis zu einer Minute."],
  [/CLIENT_NOT_REGISTERED/, "Die TSE kennt diese Kasse nicht."],
  [/NO_STORAGE|NO_TSE|ERROR_IO$/, "Im Drucker steckt keine TSE."],
  [/CURRENTLY_EXPORTING|EXPORT_IN_PROGRESS/, "Die TSE gibt gerade ihre Aufzeichnungen aus."],
  [/DECOMMISSIONED/, `Diese TSE ist stillgelegt. ${NEUE_TSE}`],
];

const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const ausXml = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
const feld = (nachricht: string, name: string): string | undefined => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(nachricht)?.[1];

async function* nachrichten(socket: Socket): AsyncGenerator<string> {
  // let: was vom letzten Paket noch auf sein Nullzeichen wartet
  let rest = "";
  for await (const stueck of socket) {
    const teile = (rest + String(stueck)).split("\0");
    rest = teile.pop()!;
    yield* teile;
  }
}

const antwortSchema = z.object({ result: z.string(), output: z.unknown().optional() });

/** Ruft eine Funktion der TSE auf und liefert ihr `output` */
export type EpsonAufruf = (funktion: string, input?: object, optionen?: { art?: "TSE" | "COMMON"; grenze?: number }) => Promise<unknown>;

const AUFRUF_GRENZE = 10_000;
/** Nach einem Abriss fragt der nächste Versuch nach, was beim vorigen schon signiert wurde */
const NOCH_EINMAL = { wiederholen: true, warten: 300 };
const NICHT_ERREICHBAR = "Der Drucker mit der TSE ist nicht erreichbar. Ist er an und im selben Netz wie dein OpenBuch?";

function verbinde(host: string, port: number): Promise<Socket> {
  return new Promise((fertig, scheitert) => {
    const socket = connect({ host, port });
    socket.setEncoding("utf8");
    socket.once("connect", () => fertig(socket));
    socket.once("error", () => scheitert(new TseError(NICHT_ERREICHBAR)));
  });
}

const abbruch = (signal: AbortSignal, grund = () => new TseError("Die TSE im Drucker antwortet nicht rechtzeitig.")) =>
  new Promise<never>((_, scheitert) => {
    const melde = () => scheitert(grund());
    if (signal.aborted) melde();
    signal.addEventListener("abort", melde, { once: true });
  });

/** Was ein Gerät gerade lange beschäftigt, und was hört, wer so lange nicht warten kann */
const beschaeftigt = jeFirma(() => new Map<string, TseError>());

async function sitzung<T>({ host, port, geraet }: EpsonGeraet, arbeit: (rufe: EpsonAufruf) => Promise<T>, socket: Socket, offen: () => void): Promise<T> {
  const strom = nachrichten(socket);
  // Das Gerät schickt zwischendurch auch anderes, etwa Meldungen zum Papier
  const warteAuf = async (name: string): Promise<string> => {
    const { value, done } = await strom.next();
    if (done) throw new TseError(`Die Verbindung zum Drucker (${host}:${port}) ist abgebrochen.`, NOCH_EINMAL);
    return value.includes(`<${name}>`) ? value : warteAuf(name);
  };
  await warteAuf("connect");
  offen();
  socket.write(`<open_device><device_id>${xml(geraet)}</device_id><data><type>type_storage</type></data></open_device>\0`);
  const code = feld(await warteAuf("open_device"), "code") ?? "";
  if (/IN_USE/.test(code)) throw new TseError("Ein anderes Programm benutzt gerade die TSE im Drucker.", { wiederholen: true, warten: 400 });
  if (code !== "OK") throw new TseError(`Am Drucker ist keine TSE „${geraet}“ ansprechbar (${code || "keine Antwort"}).`);
  return arbeit(async (funktion, input = {}, { art = "TSE", grenze = AUFRUF_GRENZE } = {}) => {
    const anfrage = { storage: { type: art, vendor: art === "TSE" ? "TSE1" : "" }, function: funktion, input, compress: { required: false, type: "" } };
    socket.write(
      `<device_data><device_id>${xml(geraet)}</device_id><data><type>operate</type><timeout>${grenze}</timeout><requestdata>${xml(JSON.stringify(anfrage))}</requestdata></data></device_data>\0`,
    );
    const roh = ausXml(feld(await warteAuf("resultdata"), "resultdata")!);
    const antwort = antwortSchema.safeParse(JSON.parse(roh));
    if (!antwort.success) throw new TseError("Die TSE im Drucker hat etwas Unerwartetes geantwortet.");
    if (antwort.data.result !== "EXECUTION_OK") throw new EpsonAbgelehntError(antwort.data.result);
    return antwort.data.output ?? {};
  });
}

/**
 * Öffnet die TSE, erledigt die Aufgabe und schließt sie wieder. Zwei Aufgaben an einem Gerät laufen nacheinander; dauert
 * eine lange, sagt `waehrenddessen` der nächsten, worauf sie vergeblich gewartet hat
 */
export function mitEpson<T>(geraet: EpsonGeraet, signal: AbortSignal, arbeit: (rufe: EpsonAufruf) => Promise<T>, waehrenddessen?: TseError): Promise<T> {
  const schluessel = `epson:${geraet.host}:${geraet.port}`;
  const aufgabe = async (): Promise<T> => {
    if (signal.aborted) return abbruch(signal);
    const socket = await Promise.race([verbinde(await adresse(geraet.host), geraet.port), abbruch(signal)]);
    socket.on("error", () => {});
    // Erst nach dem Gruß des Druckers geht etwas hinaus: An dieser Adresse kann auch etwas anderes lauschen
    const sitzt = { offen: false };
    if (waehrenddessen) beschaeftigt.set(schluessel, waehrenddessen);
    try {
      return await Promise.race([sitzung(geraet, arbeit, socket, () => (sitzt.offen = true)), abbruch(signal)]);
    } catch (error) {
      if (error instanceof SyntaxError) throw new TseError("Die TSE im Drucker hat etwas Unerwartetes geantwortet.");
      // Fehler der Leitung tragen einen Code, etwa ECONNRESET
      if (error instanceof Error && !(error instanceof TseError) && "code" in error) throw new TseError(NICHT_ERREICHBAR, NOCH_EINMAL);
      throw error;
    } finally {
      if (waehrenddessen) beschaeftigt.delete(schluessel);
      if (sitzt.offen) socket.write(`<close_device><device_id>${xml(geraet.geraet)}</device_id></close_device>\0`);
      socket.end();
      setTimeout(() => socket.destroy(), 2_000).unref();
    }
  };
  const nichtRechtzeitig = () => beschaeftigt.get(schluessel) ?? new TseError("Die TSE im Drucker antwortet nicht rechtzeitig.");
  return Promise.race([inReihe(schluessel, aufgabe), abbruch(signal, nichtRechtzeitig)]);
}

/** Antwort auf die Frage des Geräts bei der Anmeldung: Es kennt ab Werk das Kennwort „EPSONKEY“, geheim ist nur die PIN */
export const epsonHash = (challenge: string) => createHash("sha256").update(`${challenge}EPSONKEY`).digest("base64");
