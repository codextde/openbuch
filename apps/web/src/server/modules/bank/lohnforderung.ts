import { type Cents, formatEuro, type Kontenrahmen, type LohnZahlung, lohnZahlungKonto } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import { offeneLohnverbindlichkeit } from "../lohn/index.ts";
import { BankError } from "./bank-error.ts";

const OFFEN_ERST: Partial<Record<LohnZahlung, string>> = {
  lohnVorschuss: "Ein Vorschuss kommt nur zurück, wenn er vorher ausgezahlt wurde.",
  aagErstattung: "Die Erstattung steht erst dort, wenn die Lohnbuchung sie als offen enthält (Personal › Lohnbuchungen).",
};

/**
 * Vorschuss an Mitarbeiter und Erstattung der Krankenkasse sind Forderungen: Ein Vorschuss entsteht erst mit der Auszahlung,
 * zurück kommt höchstens der offene Betrag. true, wenn die Zahlung passt; false, wenn die Regeln der Verbindlichkeiten gelten.
 */
function lohnforderungPasst(kind: LohnZahlung, amount: Cents, offen: Cents, konto: string): boolean {
  const hinweis = OFFEN_ERST[kind];
  if (!hinweis) return false;
  if (amount < 0) return kind === "lohnVorschuss";
  if (amount <= -offen) return true;
  throw new BankError(offen < 0 ? `Auf Konto ${konto} sind nur ${formatEuro(-offen)} offen.` : `Auf Konto ${konto} ist nichts offen. ${hinweis}`);
}

/**
 * Eine Lohnzahlung tilgt nur, was die Lohnabrechnung als Verbindlichkeit gebucht hat, wie eine Zahlung den offenen Betrag
 * eines Belegs: ein Ausgang höchstens die offene Verbindlichkeit, ein Eingang höchstens eine Überzahlung. Im
 * Einzelunternehmen zählte ein Betrag darüber hinaus in der EÜR als Personalausgabe, etwa eine Entnahme des Inhabers.
 */
export async function assertLohnOffen(tx: Tx, kind: LohnZahlung, amount: Cents, kontenrahmen: Kontenrahmen): Promise<void> {
  const konto = lohnZahlungKonto(kind, kontenrahmen);
  const offen = await offeneLohnverbindlichkeit(tx, konto, kontenrahmen);
  if (lohnforderungPasst(kind, amount, offen, konto)) return;
  if (Math.sign(-amount) === Math.sign(offen) && Math.abs(amount) <= Math.abs(offen)) return;
  if (amount > 0) {
    throw new BankError(
      offen < 0
        ? `Auf Konto ${konto} ist nur ${formatEuro(-offen)} überzahlt; mehr kann ein Eingang nicht erstatten.`
        : `Ein Eingang erstattet nur eine Überzahlung; auf Konto ${konto} ist nichts überzahlt.`,
    );
  }
  if (offen > 0) throw new BankError(`Auf Konto ${konto} ist nur noch ${formatEuro(offen)} offen.`);
  throw new BankError(
    `Auf Konto ${konto} ist nichts offen. Lohnzahlungen lassen sich erst zuordnen, wenn eine Lohnabrechnung festgeschrieben ist (Personal › Lohn) oder der Lohn vom Lohnbüro gebucht ist (Personal › Lohnbuchungen).`,
  );
}
