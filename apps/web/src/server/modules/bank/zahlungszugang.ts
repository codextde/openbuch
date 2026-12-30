import { type FintsAuftragsart, fintsAuftragsarten, type FintsClient, fintsClient } from "@haben/import";
import { eq, max } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { BankError } from "./bank-error.ts";
import { fintsGeheimnisLesen } from "./fints-geheim.ts";
import { eigenerZugang } from "./fints-pin.ts";
import { fintsConfigured, fintsProduktOderFehler } from "./fints-produkt.ts";
import { fintsHost } from "./openbuch/fints-adresse.ts";

/* Zugang zur Bank für Zahlungsaufträge (modules/zahlungen): derselbe wie beim Abruf, mit eigenem Anmeldenamen der Person, wenn sie einen hat */

export interface Zahlungszugang {
  verbindungId: string;
  bankName: string;
  /** Server der Bank, an den PIN und Auftrag gehen */
  host: string;
  /** Anmeldename, mit dem sich die Person anmeldet */
  login: string;
  /** Die Person tippt die PIN ein, weil keine gespeichert ist oder sie einen eigenen Zugang hat */
  pinNoetig: boolean;
  /** BIC des Kontos laut Bank; sie muss in Auftrag und pain.001 gleich sein */
  bic: string | null;
  arten: FintsAuftragsart[];
  client: (pin: string | null) => FintsClient;
}

/** Was die Bank für jedes Konto einer FinTS-Verbindung annimmt, nach dem Stand des letzten Abrufs */
export async function auftragsartenJeKonto(): Promise<Map<string, FintsAuftragsart[]>> {
  if (!fintsConfigured()) return new Map();
  const { accounts, ciphertext } = schema.fintsConnections;
  const verbindungen = await db.select({ accounts, ciphertext }).from(schema.fintsConnections);
  return new Map(
    verbindungen.flatMap((v) => {
      const { bankdaten } = fintsGeheimnisLesen(v.ciphertext);
      return v.accounts.map((a) => [a.bankAccountId, fintsAuftragsarten(bankdaten, a.uid)] as const);
    }),
  );
}

/** Zugang zu einem Bankkonto; wirft, wenn es keine FinTS-Verbindung hat oder die Bank die PIN zuletzt abgelehnt hat */
export async function zahlungszugang(actor: string, bankAccountId: string): Promise<Zahlungszugang> {
  const produkt = fintsProduktOderFehler();
  const verbindungen = await db.select().from(schema.fintsConnections).orderBy(schema.fintsConnections.createdAt);
  const c = verbindungen.find((v) => v.accounts.some((a) => a.bankAccountId === bankAccountId));
  if (!c) throw new BankError("Dieses Konto ist nicht über FinTS verbunden. Senden kann OpenBuch nur über FinTS, sonst lade die Datei im Online-Banking hoch.");
  const iban = c.accounts.find((a) => a.bankAccountId === bankAccountId)!.uid;
  const eigener = await eigenerZugang(c.id, actor);
  // Nach wenigen Fehlversuchen sperrt die Bank den Zugang
  if (!eigener && c.pinStored && c.status === "fehler")
    throw new BankError(`${c.bankName} hat den Zugang zuletzt abgelehnt. Erneuere ihn unter Einstellungen › Bank mit „Zugang ändern“, dann kannst du senden.`);
  const { pin: gespeichert, bankdaten } = fintsGeheimnisLesen((eigener ?? c).ciphertext);
  const { login, customerId, tanMethod, tanMedium } = eigener ?? c;
  return {
    verbindungId: c.id,
    bankName: c.bankName,
    host: fintsHost(c.url, bankdaten),
    login,
    pinNoetig: eigener !== null || !c.pinStored,
    bic: bankdaten.upd?.bankAccounts.find((k) => k.iban === iban)?.bic ?? null,
    arten: fintsAuftragsarten(bankdaten, iban),
    client: (pin) =>
      fintsClient(
        produkt,
        { url: c.url, blz: c.bankCode, benutzer: login, kundenId: customerId, pin: pin ?? gespeichert },
        { bankingInformation: bankdaten, tanVerfahren: tanMethod, tanMedium },
      ),
  };
}

/** Die Bank hat eine gespeicherte PIN abgelehnt: Der Abruf im Hintergrund versucht es nicht noch einmal */
export async function pinAbgelehnt(actor: string, verbindungId: string, meldung: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx.update(schema.fintsConnections).set({ status: "fehler", lastError: meldung }).where(eq(schema.fintsConnections.id, verbindungId)),
  );
}

/** Bis zu welchem Tag die Umsätze eines Kontos da sind, gleich über welchen Weg; null: nicht bekannt */
export async function umsaetzeBis(bankAccountId: string): Promise<string | null> {
  const { fintsConnections: f, bankConnections: eb, bankImports: i } = schema;
  const [fints, enableBanking, dateien] = await Promise.all([
    db.select({ accounts: f.accounts }).from(f),
    db.select({ accounts: eb.accounts }).from(eb),
    db
      .select({ bis: max(i.periodTo) })
      .from(i)
      .where(eq(i.bankAccountId, bankAccountId)),
  ]);
  // Der Stand je Konto rückt nur nach einem gelungenen Abruf vor
  const abrufe = [...fints, ...enableBanking].flatMap((v) => v.accounts.filter((a) => a.bankAccountId === bankAccountId).map((a) => a.syncedTo));
  return (
    [...abrufe, dateien[0]?.bis]
      .flatMap((tag) => tag ?? [])
      .sort()
      .at(-1) ?? null
  );
}
