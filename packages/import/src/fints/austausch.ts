import { BankCommunicationError, type CustomerMessage, type CustomerOrderMessage, HttpClient, Message } from "lib-fints";

/*
 * Austausch einer Nachricht mit der Bank. lib-fints 1.7.0 liest eine Antwort beliebiger Länge und wartet ohne Frist; ein
 * Server, der nie aufhört zu senden oder nie antwortet, hielte damit die ganze App auf. Diese Fassung ersetzt
 * HttpClient.sendMessage für jeden Dialog, auch die von lib-fints selbst. Sonst gilt dasselbe wie dort (dist/httpClient.js):
 * keine Umleitung, denn sie schickte die PIN an eine andere Adresse. Mit Debug-Log schreibt sie nur, warum eine Antwort nicht
 * lesbar war, nie die Nachrichten selbst.
 */

export const GRENZEN = {
  /** Frist je Nachricht; Banken antworten in Sekunden, ein Abruf vieler Umsätze dauert länger */
  fristMs: 90_000,
  /** Größte Antwort in Byte, Base64; ein Kontoauszug als PDF bleibt weit darunter */
  antwortBytes: 64 * 1024 * 1024,
};

type Pruefung = (adresse: string) => Promise<void>;

// let: setzt die App; ohne sie ist jede Adresse erlaubt
let pruefen: Pruefung = async () => undefined;

/** Prüft die Adresse vor jeder Nachricht und wirft, wenn OpenBuch dorthin nicht schreiben soll. Sie steht auch in den Bankparametern */
export function fintsAdressenwache(pruefung: Pruefung): void {
  pruefen = pruefung;
}

async function lesen(response: Response): Promise<string> {
  const teile: Uint8Array[] = [];
  // let: gelesene Byte
  let laenge = 0;
  for await (const teil of response.body ?? []) {
    laenge += teil.length;
    // Der Abbruch der Schleife schließt die Verbindung
    if (laenge > GRENZEN.antwortBytes) throw new Error("Die Antwort der Bank ist zu groß");
    teile.push(teil);
  }
  return Buffer.concat(teile).toString("latin1");
}

function entziffern(antwort: string, message: CustomerMessage): Message {
  if (!antwort.startsWith("HNHBK")) throw new Error("The reply of the bank is not a FinTS message");
  const { supportsPartedResponseSegments, orderResponseSegId } = message as Partial<CustomerOrderMessage>;
  const gelesen = Message.decode(antwort, supportsPartedResponseSegments ? orderResponseSegId : undefined);
  if (gelesen.getBankAnswers().length === 0) throw new Error("The bank reply carried no answer");
  return gelesen;
}

async function austauschen({ url, debug }: HttpClient, message: CustomerMessage, text: string): Promise<Message> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: Buffer.from(text, "latin1").toString("base64"),
    // Die Frist gilt auch für das Lesen der Antwort
    signal: AbortSignal.timeout(GRENZEN.fristMs),
    redirect: "manual",
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Request failed with status code ${response.status}`);
  }
  const antwort = Buffer.from(await lesen(response), "base64").toString("latin1");
  try {
    return entziffern(antwort, message);
  } catch (error) {
    if (debug) console.error("Error decoding response message:", error);
    throw error;
  }
}

HttpClient.prototype.sendMessage = async function sendMessage(this: HttpClient, message: CustomerMessage): Promise<Message> {
  // Ein Fehler beim Schreiben der Nachricht ist kein Fehler der Verbindung
  const text = message.encode();
  try {
    await pruefen(this.url);
    return await austauschen(this, message, text);
  } catch (error) {
    throw new BankCommunicationError(error instanceof Error ? error.message : String(error), { cause: error });
  }
};
