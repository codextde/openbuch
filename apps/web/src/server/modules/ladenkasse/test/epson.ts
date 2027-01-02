// biome-ignore-all lint/correctness/noComponentHookFactories: So heißen die Befehle der TSE bei Epson, es sind keine Komponenten
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { epsonHash } from "../tse/epson-protokoll.ts";
import { signiere, type Testaussteller, testaussteller, type Testschluessel, testschluessel, testzertifikat } from "./signieren.ts";

/*
 * Ein Epson-Drucker mit TSE für Tests: spricht ePOS-Device XML über echtes TCP und signiert wie eine TSE, mit Epsons
 * Regeln: Anmeldung mit Kennwort und PIN, Uhr nach dem Einschalten, Selbsttest, immer nur einer an der TSE.
 */

interface Transaktion {
  nummer: number;
  kasse: string;
  start: Date;
}

export interface TestEpson {
  port: number;
  /** Aufgerufene Funktionen, in ihrer Reihenfolge */
  aufrufe: string[];
  tse: {
    zustand: "UNINITIALIZED" | "INITIALIZED";
    beschreibung: string;
    schluessel: Testschluessel;
    pins: { puk: string; admin: string; zeit: string } | null;
    kassen: Set<string>;
    offen: Map<number, Transaktion>;
    logs: { zaehler: number; name: string; inhalt: string }[];
  };
  stelle: (uhr: () => Date) => void;
  /** Wie aus- und wieder eingeschaltet: Anmeldungen und Uhrzeit sind weg */
  neustart: () => void;
  /** Der Selbsttest ist älter als 25 Stunden */
  selbsttestFaellig: () => void;
  /** Stört Aufrufe: `verschluckt` führt aus und antwortet nicht, `abgerissen` verliert dabei die Verbindung, sonst ein Fehlercode von Epson */
  stoere: (wahl: ((funktion: string) => string | undefined) | null) => void;
  /** Die Antwort auf den letzten Vorgang gehört zu einem anderen */
  vergissLetzte: () => void;
  schliesse: () => Promise<void>;
}

class Abgelehnt extends Error {}
const OHNE_ANTWORT = ["verschluckt", "abgerissen"];

/** Eine Datei in einem TAR; der Name trägt den Signaturzähler wie in BSI TR-03151 */
function tarDatei(name: string, inhalt: string): Buffer {
  const daten = Buffer.from(inhalt);
  const kopf = Buffer.alloc(512);
  kopf.write(name, 0);
  kopf.write(`${daten.length.toString(8).padStart(11, "0")}\0`, 124);
  return Buffer.concat([kopf, daten, Buffer.alloc((512 - (daten.length % 512)) % 512)]);
}

const TEXT = (nachricht: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(nachricht)?.[1] ?? "";

export async function testEpson({
  beschreibung = "Development",
  zustand = "UNINITIALIZED" as "UNINITIALIZED" | "INITIALIZED",
  aussteller = testaussteller() as Testaussteller,
  /** Ersetzt ihr Zertifikat, etwa durch das einer anderen TSE */
  zertifikat = undefined as string | undefined,
} = {}): Promise<TestEpson> {
  const schluessel = testschluessel();
  const seriennummer = createHash("sha256").update(Buffer.from(schluessel.oeffentlich, "base64")).digest("base64");
  const pins = zustand === "INITIALIZED" ? { puk: "654321", admin: "11111", zeit: "22222" } : null;
  const aufrufe: string[] = [];
  const tse: TestEpson["tse"] = { zustand, beschreibung, schluessel, pins, kassen: new Set(), offen: new Map(), logs: [] };
  const lauf = {
    uhr: () => new Date(),
    zaehler: 0,
    nummer: 0,
    zeitGestellt: false,
    geprueft: true,
    admin: false,
    angemeldet: new Set<string>(),
    fragen: new Map<string, string>(),
  };
  const stoerung = { wahl: null as ((funktion: string) => string | undefined) | null };
  const letzte = new Map<string, object>();
  const export_ = { rest: null as Buffer | null };
  const besitzer = { socket: null as Socket | null };

  const jetzt = () => new Date(Math.floor(lauf.uhr().getTime() / 1000) * 1000);
  const logZeit = (zeit: Date) => `${zeit.toISOString().slice(0, 19)}Z`;

  const pruefeHash = (userId: unknown, hash: unknown) => {
    const frage = lauf.fragen.get(String(userId));
    lauf.fragen.delete(String(userId));
    if (!frage || epsonHash(frage) !== hash) throw new Abgelehnt("OTHER_ERROR_HOST_AUTHENTICATION_FAILED");
  };
  const admin = () => {
    if (!lauf.admin) throw new Abgelehnt("OTHER_ERROR_UNAUTHENTICATED_ADMIN_USER");
  };
  const alsKasse = (clientId: unknown): string => {
    if (!lauf.geprueft) throw new Abgelehnt("TSE1_ERROR_WRONG_STATE_NEEDS_SELF_TEST");
    if (!lauf.angemeldet.has(String(clientId))) throw new Abgelehnt("OTHER_ERROR_UNAUTHENTICATED_TIME_ADMIN_USER");
    if (!lauf.zeitGestellt) throw new Abgelehnt("TSE1_ERROR_NO_TIME_SET");
    return String(clientId);
  };
  const schreibe = (schritt: "Start" | "Finish", t: Transaktion, zeit: Date, daten: string, art?: string) => {
    lauf.zaehler += 1;
    const signatur = signiere(
      schluessel,
      {
        kasse: t.kasse,
        vorgangsdaten: daten,
        transaktion: t.nummer,
        zaehler: lauf.zaehler,
        start: t.start.toISOString(),
        ende: zeit.toISOString(),
        algorithmus: schluessel.algorithmus,
        zeitformat: "unixTime",
        schluessel: schluessel.oeffentlich,
      },
      art,
    );
    tse.logs.push({
      zaehler: lauf.zaehler,
      name: `Unixt_${zeit.getTime() / 1000}_Sig-${lauf.zaehler}_Log-Tra_No-${t.nummer}_${schritt}_Client-${t.kasse}.log`,
      inhalt: daten,
    });
    const antwort = { transactionNumber: t.nummer, logTime: logZeit(zeit), serialNumber: seriennummer, signatureCounter: lauf.zaehler, signature: signatur };
    letzte.set(t.kasse, antwort);
    return antwort;
  };

  type Eingabe = Record<string, unknown>;
  const FUNKTIONEN: Record<string, (e: Eingabe) => object> = {
    GetStorageInfo: () => ({
      vendorType: "TSE1",
      tseInformation: {
        tseInitializationState: tse.zustand,
        hasValidTime: lauf.zeitGestellt,
        hasPassedSelfTest: lauf.geprueft,
        timeUntilNextSelfTest: lauf.geprueft ? 80_000 : 0,
        certificateExpirationDate: "2031-12-31T23:59:59Z",
        serialNumber: seriennummer,
        tsePublicKey: schluessel.oeffentlich,
        signatureAlgorithm: schluessel.algorithmus,
        tseDescription: tse.beschreibung,
      },
    }),
    GetLogMessageCertificate: () => ({
      logMessageCertificate: Buffer.from(
        `-----BEGIN CERTIFICATE-----\n${zertifikat ?? testzertifikat(schluessel.oeffentlich, aussteller)}\n-----END CERTIFICATE-----\n`,
      ).toString("base64"),
    }),
    SetUp: ({ puk, adminPIN, timeAdminPin }) => {
      if (tse.zustand !== "UNINITIALIZED") throw new Abgelehnt("OTHER_ERROR_TSE_ALREADY_SET_UP");
      if (!timeAdminPin) throw new Abgelehnt("JSON_ERROR_NOT_ENOUGH_CONTENTS");
      Object.assign(tse, { zustand: "INITIALIZED", pins: { puk: String(puk), admin: String(adminPIN), zeit: String(timeAdminPin) } });
      return {};
    },
    GetChallenge: ({ userId }) => {
      const challenge = randomBytes(8).toString("hex");
      lauf.fragen.set(String(userId), challenge);
      return { challenge };
    },
    AuthenticateUserForAdmin: ({ userId, pin, hash }) => {
      pruefeHash(userId, hash);
      if (pin !== tse.pins?.admin) throw new Abgelehnt("TSE1_ERROR_AUTHENTICATION_FAILED");
      lauf.admin = true;
      return {};
    },
    LogOutForAdmin: () => {
      lauf.admin = false;
      return {};
    },
    AuthenticateUserForTimeAdmin: ({ clientId, pin, hash }) => {
      if (!lauf.geprueft) throw new Abgelehnt("TSE1_ERROR_WRONG_STATE_NEEDS_SELF_TEST");
      pruefeHash(clientId, hash);
      if (!tse.kassen.has(String(clientId))) throw new Abgelehnt("TSE1_ERROR_CLIENT_NOT_REGISTERED");
      if (pin !== tse.pins?.zeit) throw new Abgelehnt("TSE1_ERROR_AUTHENTICATION_FAILED");
      lauf.angemeldet.add(String(clientId));
      return {};
    },
    UpdateTime: () => {
      lauf.zeitGestellt = true;
      return {};
    },
    RunTSESelfTest: () => {
      Object.assign(lauf, { geprueft: true, zeitGestellt: false });
      return {};
    },
    GetRegisteredClientList: () => {
      admin();
      return { registeredClientIdList: ["EPSON_X1", ...tse.kassen] };
    },
    RegisterClient: ({ clientId }) => {
      admin();
      if (!/^[A-Za-z0-9'()+,\-./:=? ]{1,30}$/.test(String(clientId)) || String(clientId).includes("EPSON")) throw new Abgelehnt("JSON_ERROR_INVALID_PARAMETER");
      tse.kassen.add(String(clientId));
      return {};
    },
    StartTransaction: ({ clientId, processData, processType }) => {
      const kasse = alsKasse(clientId);
      lauf.nummer += 1;
      const t: Transaktion = { nummer: lauf.nummer, kasse, start: jetzt() };
      tse.offen.set(t.nummer, t);
      // Wie die TSE schreibt sie auf, was sie bekommt; leer muss es schon ankommen
      return schreibe("Start", t, t.start, Buffer.from(String(processData), "base64").toString("utf8") + String(processType));
    },
    FinishTransaction: ({ clientId, transactionNumber, processData, processType }) => {
      alsKasse(clientId);
      const t = tse.offen.get(Number(transactionNumber));
      if (!t) throw new Abgelehnt("TSE1_ERROR_TRANSACTION_NOT_STARTED");
      tse.offen.delete(t.nummer);
      const {
        transactionNumber: _n,
        serialNumber: _s,
        ...antwort
      } = schreibe("Finish", t, jetzt(), Buffer.from(String(processData), "base64").toString("utf8"), String(processType));
      return antwort;
    },
    GetLastTransactionResponse: ({ clientId }) => letzte.get(String(clientId)) ?? {},
    ArchiveExport: () => {
      admin();
      export_.rest = Buffer.concat([...tse.logs.map(({ name, inhalt }) => tarDatei(name, inhalt)), Buffer.alloc(1024)]);
      return { tarExportSize: String(export_.rest.length) };
    },
    GetExportData: () => {
      if (!export_.rest) throw new Abgelehnt("OTHER_ERROR_NO_EXPORT_STARTED");
      const stueck = export_.rest.subarray(0, 1_500);
      export_.rest = export_.rest.subarray(stueck.length);
      return { exportData: stueck.toString("base64"), exportStatus: export_.rest.length > 0 ? "EXPORT_INCOMPLETE" : "EXPORT_COMPLETE" };
    },
    FinalizeExport: ({ deleteData }) => {
      if (deleteData !== false) throw new Error("Der Test löscht nichts von der TSE");
      export_.rest = null;
      return {};
    },
    CancelExport: () => {
      export_.rest = null;
      return {};
    },
  };

  const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
  function operiere(socket: Socket, nachricht: string): void {
    const { function: funktion, input } = JSON.parse(TEXT(nachricht, "requestdata")) as { function: string; input: Eingabe };
    aufrufe.push(funktion);
    const gestoert = stoerung.wahl?.(funktion);
    const ergebnis = (() => {
      try {
        if (gestoert && !OHNE_ANTWORT.includes(gestoert)) throw new Abgelehnt(gestoert);
        if (!FUNKTIONEN[funktion]) throw new Abgelehnt("JSON_ERROR_UNEXPECTED_FUNCTION");
        return { result: "EXECUTION_OK", function: funktion, output: FUNKTIONEN[funktion](input) };
      } catch (error) {
        if (!(error instanceof Abgelehnt)) throw error;
        return { result: error.message, function: funktion, error: { fact: "Test", errorinfo: "" } };
      }
    })();
    if (gestoert === "abgerissen") {
      besitzer.socket = null;
      socket.destroy();
    }
    if (gestoert && OHNE_ANTWORT.includes(gestoert)) return;
    const antwort = `<device_data><device_id>local_TSE</device_id><data><type>onoperateresult</type><resultdata>${xml(JSON.stringify(ergebnis))}</resultdata></data></device_data>\0`;
    // In zwei Paketen, wie es im Netz vorkommt
    socket.write(antwort.slice(0, 40));
    setImmediate(() => socket.write(antwort.slice(40)));
  }

  function behandle(socket: Socket, nachricht: string): void {
    if (nachricht.includes("<open_device>")) {
      const code = besitzer.socket && besitzer.socket !== socket ? "DEVICE_IN_USE" : TEXT(nachricht, "device_id") === "local_TSE" ? "OK" : "DEVICE_NOT_FOUND";
      if (code === "OK") besitzer.socket = socket;
      socket.write(`<open_device><device_id>local_TSE</device_id><code>${code}</code><data_id>1</data_id></open_device>\0`);
    } else if (nachricht.includes("<close_device>")) {
      if (besitzer.socket === socket) besitzer.socket = null;
      socket.write("<close_device><device_id>local_TSE</device_id><code>OK</code></close_device>\0");
    } else operiere(socket, nachricht);
  }

  const verbunden = new Set<Socket>();
  const server: Server = createServer((socket) => {
    verbunden.add(socket);
    const puffer = { rest: "" };
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (stueck) => {
      const teile = (puffer.rest + String(stueck)).split("\0");
      puffer.rest = teile.pop()!;
      for (const nachricht of teile) behandle(socket, nachricht);
    });
    socket.write("<connect><data><client_id>sock1</client_id><protocol_version>2</protocol_version></data></connect>\0");
  });
  await new Promise<void>((fertig) => {
    server.listen(0, "127.0.0.1", fertig);
  });
  return {
    port: (server.address() as { port: number }).port,
    aufrufe,
    tse,
    stelle: (uhr) => {
      lauf.uhr = uhr;
    },
    neustart: () => {
      Object.assign(lauf, { zeitGestellt: false, geprueft: true, admin: false });
      lauf.angemeldet.clear();
    },
    selbsttestFaellig: () => {
      lauf.geprueft = false;
    },
    vergissLetzte: () => {
      for (const antwort of letzte.values()) Object.assign(antwort, { transactionNumber: 0 });
    },
    stoere: (wahl) => {
      stoerung.wahl = wahl;
    },
    schliesse: () =>
      new Promise((fertig) => {
        server.close(() => fertig());
        for (const socket of verbunden) socket.destroy();
      }),
  };
}
