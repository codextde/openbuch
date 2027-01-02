import { z } from "zod";
import { EpsonAbgelehntError, type EpsonAufruf, type EpsonGeraet, epsonHash, mitEpson } from "./epson-protokoll.ts";
import { fremdesEnde, type TseEnde, TseError, type TseExport, type TseStand, type TseStart, type TseVerbindung } from "./schnittstelle.ts";
import { zertifikatBis } from "./zertifikat.ts";

/*
 * TSE im Bondrucker: Epson TM-m30F und verwandte, oder ein EPS TSE Server im Laden. Die Kasse meldet sich mit ihrer
 * Seriennummer und der PIN für die Uhr an; die Admin-PIN speichert OpenBuch nicht, wer sie braucht, fragt danach.
 */

export interface EpsonZugang {
  /** Nur damit beginnt die TSE nach dem Einschalten zu signieren */
  timeAdminPin: string;
  /** Beide nur, bis der Inhaber sie notiert hat */
  adminPin?: string;
  puk?: string;
}

const base64Hex = z.base64().transform((text) => Buffer.from(text, "base64").toString("hex"));
const zeit = z.string().transform((text, ctx) => {
  const ms = Date.parse(text);
  if (!Number.isNaN(ms)) return new Date(ms);
  ctx.addIssue("Keine Zeit");
  return z.NEVER;
});
const nummer = z.coerce.number().int().nonnegative();
const logSchema = z.object({ logTime: zeit, signatureCounter: nummer, signature: z.string().min(1) });
const startSchema = logSchema.extend({ transactionNumber: nummer, serialNumber: base64Hex });

export const infoSchema = z.object({
  vendorType: z.string(),
  tseInformation: z.object({
    tseInitializationState: z.string(),
    hasValidTime: z.boolean().catch(false),
    hasPassedSelfTest: z.boolean().catch(false),
    timeUntilNextSelfTest: nummer.catch(0),
    certificateExpirationDate: z.string().catch(""),
    serialNumber: base64Hex,
    tsePublicKey: z.string().min(1),
    signatureAlgorithm: z.string().min(1),
    tseDescription: z.string().catch(""),
  }),
});
export type EpsonInfo = z.output<typeof infoSchema>["tseInformation"];

function lese<T>(schema: z.ZodType<T>, antwort: unknown): T {
  const gelesen = schema.safeParse(antwort);
  if (!gelesen.success) throw new TseError("Die TSE im Drucker hat etwas Unerwartetes geantwortet.");
  return gelesen.data;
}

export async function ladeInfo(rufe: EpsonAufruf): Promise<EpsonInfo> {
  const { vendorType, tseInformation } = lese(infoSchema, await rufe("GetStorageInfo", {}, { art: "COMMON" }));
  if (vendorType !== "TSE1") throw new TseError(`Diese Bauart der TSE (${vendorType}) kennt OpenBuch noch nicht.`);
  return tseInformation;
}

/** Zertifizierungs-ID des BSI, etwa „BSI-K-TR-0374-2020“. Eine TSE für Entwickler hat keine */
export const bsiIdAus = (beschreibung: string): string => /BSI-[A-Z]+(?:-[A-Z]+)*-(?!0000)\d{4}-\d{4}/.exec(beschreibung)?.[0] ?? "";

/** Ohne Zertifizierungs-ID gilt sie als TSE für Entwickler, mit der nur eine Testkasse verkauft */
export const umgebungAus = (info: EpsonInfo): "test" | "echt" => (bsiIdAus(info.tseDescription) ? "echt" : "test");

const SELBSTTEST_GRENZE = 120_000;
/** Spätestens alle 25 Stunden will sich die TSE prüfen; früher, damit es nie mitten in einen Verkauf fällt */
const SELBSTTEST_VORLAUF = 3 * 60 * 60;

export interface Zeitgeber {
  /** Uhr des Servers */
  uhr: () => Date;
  /** Zeit der letzten Signatur, die OpenBuch von dieser TSE hat */
  letzteZeit: () => Promise<Date | null>;
}

/** So weit darf die Uhr des Servers hinter der letzten Signatur liegen, ehe die TSE sie nicht mehr übernimmt */
const UHR_TOLERANZ = 60_000;
/** Stellt die Uhr der TSE nach der des Servers, nie vor ihre letzte Signatur: Sonst ließe sich ein Beleg zurückdatieren */
async function stelleUhr(rufe: EpsonAufruf, userId: string, { uhr, letzteZeit }: Zeitgeber): Promise<void> {
  const [jetzt, zuletzt] = [uhr(), await letzteZeit()];
  if (zuletzt && jetzt.getTime() < zuletzt.getTime() - UHR_TOLERANZ)
    throw new TseError(`Die Uhr deines Servers geht nach: Die TSE hat zuletzt am ${zuletzt.toLocaleString("de-DE", { timeZone: "Europe/Berlin" })} signiert.`, {
      abgelehnt: true,
    });
  await rufe("UpdateTime", { userId, newDateTime: `${jetzt.toISOString().slice(0, 19)}Z`, useTimeSync: false });
}

async function hash(rufe: EpsonAufruf, userId: string): Promise<string> {
  return epsonHash(lese(z.object({ challenge: z.string().min(1) }), await rufe("GetChallenge", { userId })).challenge);
}

const ADMIN = "Administrator";

/** Meldet den Administrator an, erledigt die Aufgabe und meldet ihn in jedem Fall wieder ab */
export async function alsAdmin<T>(rufe: EpsonAufruf, pin: string | undefined, arbeit: () => Promise<T>): Promise<T> {
  if (!pin) throw new TseError("Dafür braucht die TSE ihre Admin-PIN.");
  await rufe("AuthenticateUserForAdmin", { userId: ADMIN, pin, hash: await hash(rufe, ADMIN) });
  try {
    return await arbeit();
  } finally {
    await rufe("LogOutForAdmin").catch(() => {});
  }
}

/** Meldet die Kasse an und stellt die Uhr der TSE, wenn sie nach dem Einschalten noch keine Zeit hat */
async function meldeAn(rufe: EpsonAufruf, clientId: string, pin: string, zeitgeber: Zeitgeber): Promise<void> {
  await rufe("AuthenticateUserForTimeAdmin", { clientId, pin, hash: await hash(rufe, clientId) });
  if (!(await ladeInfo(rufe)).hasValidTime) await stelleUhr(rufe, clientId, zeitgeber);
}

const SELBSTTEST = /SELF_?TEST(?!_FAILED)/;
const NICHT_ANGEMELDET = /UNAUTHENTICATED|TIMEADMIN_NOT|NOT_LOGGED_IN|NOT_AUTHORIZED|NO_TIME_SET/;
const BEENDET = /TRANSACTION_NOT_STARTED|NO_TRANSACTION_IN_PROGRESS/;
const code = (error: unknown) => (error instanceof EpsonAbgelehntError ? error.code : "");

const stueckSchema = z.object({ exportData: z.string(), exportStatus: z.string() });

/** Aufzeichnungen sammeln, bis die TSE alle ausgegeben hat */
async function sammle(rufe: EpsonAufruf): Promise<Buffer> {
  const stuecke: Buffer[] = [];
  for (;;) {
    const { exportData, exportStatus } = lese(stueckSchema, await rufe("GetExportData", {}, { grenze: 60_000 }));
    stuecke.push(Buffer.from(exportData, "base64"));
    if (exportStatus === "EXPORT_COMPLETE") return Buffer.concat(stuecke);
  }
}

/** Mehr liest OpenBuch nicht auf einmal in den Speicher, etwa die Belege von mehreren Jahren */
const EXPORT_HOECHSTENS = 512 * 1024 * 1024;
const EXPORT_GRENZE = 30 * 60_000;

/** Name jeder Datei in einem TAR */
function* tarNamen(tar: Buffer): Generator<string> {
  const text = (von: number, laenge: number) => tar.toString("latin1", von, von + laenge).replace(/\0[\s\S]*$/, "");
  // let: Anfang des nächsten Eintrags; 512 Byte Kopf, danach der Inhalt auf volle 512 Byte
  for (let ab = 0; ab + 512 <= tar.length; ab += 512 + Math.ceil((Number.parseInt(text(ab + 124, 12).trim(), 8) || 0) / 512) * 512) yield text(ab, 100);
}

/** Kleinster und größter Signaturzähler; BSI TR-03151 schreibt ihn in den Namen jeder Datei */
export function zaehlerImTar(tar: Buffer): { von: number; bis: number } | null {
  // let: kleinster und größter bisher; eine TSE hat Millionen Einträge, eine Liste davon wäre unnötig groß
  let [von, bis] = [Number.POSITIVE_INFINITY, 0];
  for (const name of tarNamen(tar)) {
    const zaehler = Number(/Sig-(\d+)/.exec(name)?.[1] ?? Number.NaN);
    if (Number.isNaN(zaehler)) continue;
    [von, bis] = [Math.min(von, zaehler), Math.max(bis, zaehler)];
  }
  return bis > 0 ? { von, bis } : null;
}

export interface EpsonOptionen {
  /** Seriennummer der eingerichteten TSE; steckt eine andere im Drucker, signiert sie nicht für diese Kasse */
  erwartet: string | null;
  adminPin?: string | undefined;
  zeitgeber: Zeitgeber;
}

export function epsonVerbindung(geraet: EpsonGeraet, zugang: EpsonZugang, { erwartet, adminPin = zugang.adminPin, zeitgeber }: EpsonOptionen): TseVerbindung {
  const pruefe = async (seriennummer: string) => {
    const laeuft = new TseError("Die TSE prüft sich gerade selbst, das dauert bis zu einer Minute.");
    const selbsttest = async (rufe: EpsonAufruf) => {
      const info = await ladeInfo(rufe);
      if (info.hasPassedSelfTest && info.hasValidTime && info.timeUntilNextSelfTest > SELBSTTEST_VORLAUF) return;
      await rufe("RunTSESelfTest", {}, { grenze: SELBSTTEST_GRENZE });
      await meldeAn(rufe, seriennummer, zugang.timeAdminPin, zeitgeber);
      await stelleUhr(rufe, seriennummer, zeitgeber);
    };
    await mitEpson(geraet, AbortSignal.timeout(SELBSTTEST_GRENZE + 20_000), selbsttest, laeuft);
  };

  /** Führt etwas als Kasse aus. War der Drucker aus, meldet sie sich erst wieder an; einen Selbsttest wartet kein Kunde ab */
  const alsKasse = async (rufe: EpsonAufruf, seriennummer: string, funktion: string, input: object): Promise<unknown> => {
    const versuche = () => rufe(funktion, { clientId: seriennummer, ...input });
    try {
      return await versuche().catch(async (error: unknown) => {
        if (!NICHT_ANGEMELDET.test(code(error))) throw error;
        await meldeAn(rufe, seriennummer, zugang.timeAdminPin, zeitgeber);
        return versuche();
      });
    } catch (error) {
      if (SELBSTTEST.test(code(error))) void pruefe(seriennummer).catch(() => {});
      throw error;
    }
  };

  return {
    starte: ({ seriennummer }, signal): Promise<TseStart> =>
      mitEpson(geraet, signal, async (rufe) => {
        const antwort = await alsKasse(rufe, seriennummer, "StartTransaction", { processData: "", processType: "", additionalData: "" });
        const { transactionNumber, logTime, serialNumber } = lese(startSchema, antwort);
        if (erwartet && serialNumber !== erwartet) throw new TseError("Im Drucker steckt eine andere TSE als die eingerichtete.");
        return { transaktion: transactionNumber, zeit: logTime, antwort };
      }),

    beende: ({ seriennummer }, { transaktion, zeit: startzeit }, { art, daten }, signal): Promise<TseEnde> =>
      mitEpson(geraet, signal, async (rufe) => {
        const input = {
          transactionNumber: transaktion,
          processData: Buffer.from(daten, "utf8").toString("base64"),
          processType: art,
          additionalData: "",
        };
        // let: Die gespeicherte Antwort ersetzt die, die beim vorigen Versuch verloren ging
        let nachgeholt = false;
        const antwort = await alsKasse(rufe, seriennummer, "FinishTransaction", input).catch(async (error: unknown) => {
          if (!BEENDET.test(code(error))) throw error;
          nachgeholt = true;
          const letzte = await rufe("GetLastTransactionResponse", { clientId: seriennummer });
          if (lese(startSchema, letzte).transactionNumber !== transaktion) throw fremdesEnde();
          return letzte;
        });
        const { logTime, signatureCounter, signature } = lese(logSchema, antwort);
        return { transaktion, zeit: logTime, startzeit, zaehler: signatureCounter, signatur: signature, vorgangsdaten: daten, nachgeholt, antwort };
      }),

    pflege: pruefe,

    pruefeZugang: (seriennummer) => mitEpson(geraet, AbortSignal.timeout(20_000), (rufe) => meldeAn(rufe, seriennummer, zugang.timeAdminPin, zeitgeber)),

    async exportiere(ab): Promise<TseExport | null> {
      const gibtAus = (rufe: EpsonAufruf) =>
        alsAdmin(rufe, adminPin, async () => {
          await stelleUhr(rufe, ADMIN, zeitgeber);
          const { tarExportSize } = lese(z.object({ tarExportSize: nummer }), await rufe("ArchiveExport", {}, { grenze: 60_000 }));
          try {
            if (tarExportSize > EXPORT_HOECHSTENS)
              throw new TseError("Auf der TSE liegen mehr als 512 MB. Sichere sie mit dem Programm des Druckerherstellers.");
            const daten = await sammle(rufe);
            // Gelöscht wird auf der TSE nichts: Ihre Aufzeichnungen bleiben dort die erste Ausfertigung
            await rufe("FinalizeExport", { deleteData: false });
            return daten;
          } catch (error) {
            await rufe("CancelExport").catch(() => {});
            throw error;
          }
        });
      // Den Export hat OpenBuch begonnen: Wer solange verkaufen will, wartet, statt einen Ausfall festzuhalten
      const laeuft = new TseError("Die TSE gibt gerade ihre Aufzeichnungen aus. Warte, bis die Sicherung fertig ist.", { abgelehnt: true });
      const tar = await mitEpson(geraet, AbortSignal.timeout(EXPORT_GRENZE), gibtAus, laeuft);
      const zaehler = zaehlerImTar(tar);
      if (!zaehler) throw new TseError("In den Aufzeichnungen der TSE steht kein Signaturzähler.");
      return zaehler.bis < ab ? null : { tar: new Uint8Array(tar), ...zaehler };
    },

    stand: (): Promise<TseStand> =>
      mitEpson(geraet, AbortSignal.timeout(20_000), async (rufe) => {
        const info = await ladeInfo(rufe);
        const { logMessageCertificate } = lese(z.object({ logMessageCertificate: z.string() }), await rufe("GetLogMessageCertificate"));
        const bereit = info.tseInitializationState === "INITIALIZED";
        const roh = Buffer.from(logMessageCertificate, "base64");
        // PEM oder gleich die Bytes des Zertifikats
        const zertifikat = roh[0] === 0x30 ? roh.toString("base64") : roh.toString("latin1");
        return {
          umgebung: umgebungAus(info),
          bereit,
          hinweis: bereit ? "" : `Die TSE im Drucker ist im Zustand ${info.tseInitializationState}.`,
          seriennummer: info.serialNumber,
          schluessel: info.tsePublicKey,
          algorithmus: info.signatureAlgorithm,
          zeitformat: "unixTime",
          zertifikat,
          zertifikatBis: zertifikatBis(zertifikat),
          bsiId: bsiIdAus(info.tseDescription),
        };
      }),

    meldeKasseAn: ({ seriennummer }) =>
      mitEpson(geraet, AbortSignal.timeout(60_000), (rufe) =>
        alsAdmin(rufe, adminPin, async () => {
          const { registeredClientIdList } = lese(z.object({ registeredClientIdList: z.array(z.string()) }), await rufe("GetRegisteredClientList"));
          // Der vorige Versuch hat sie schon angemeldet
          if (!registeredClientIdList.includes(seriennummer)) await rufe("RegisterClient", { clientId: seriennummer });
        }),
      ),
  };
}
