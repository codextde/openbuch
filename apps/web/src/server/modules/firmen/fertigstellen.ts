import { einkunftsartVorgabe } from "@haben/core";
import { and, eq, isNull } from "drizzle-orm";
import { FIRMENFARBEN, firmenAngabenSchema } from "../../../openbuch/firmen/angaben.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { openbuchFirmen as firmen } from "../../db/openbuch/firmen.ts";
import { reportInternalError, UserError, userMessage } from "../../errors.ts";
import { aktuelleFirma, alleFirmen, type Firma, HAUPTFIRMA, inFirma, inZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { verlangeEigenenZugang } from "../../firmen/eigener-zugang.ts";
import { alleEintraege, eintragAngleichen, firmenNeuLaden } from "../../firmen/verzeichnis.ts";
import { type Person, personEintragen } from "../../firmen/zugang.ts";
import { schonAngelegt, type Vorlage, vorlageLesen, vorlageUebernehmen } from "../instanzwechsel/index.ts";
import { loadCompany, setEinrichtung } from "../stammdaten/index.ts";

/*
 * Eine angelegte, leere Firma einrichten: Name, Rechtsform, Kontenrahmen und Farbe, auf Wunsch die Vorlage einer anderen, dann
 * der Zugang dessen, der sie bestellt hat. Erst danach erscheint sie im Umschalter. Läuft nach dem Anlegen und beim Start des
 * Servers; was schon steht, bleibt.
 */

export async function firmenFertigstellen(): Promise<void> {
  if (!mehrereFirmen()) return;
  for (const { stand, ...firma } of await alleEintraege()) {
    if (stand !== "bereit") continue;
    try {
      await fertigstellen(firma);
    } catch (error) {
      const fehler = userMessage(error) ?? reportInternalError(`Neue Firma ${firma.nr}`, error);
      await inZentrale(() => db.update(firmen).set({ fehler }).where(eq(firmen.nr, firma.nr)));
    }
  }
}

async function fertigstellen(firma: Firma): Promise<void> {
  const [auftrag] = await inZentrale(() => db.select({ angaben: firmen.angaben, von: firmen.angelegtVon }).from(firmen).where(eq(firmen.nr, firma.nr)));
  const angaben = firmenAngabenSchema.parse(auftrag?.angaben);
  const person = await bestellerin(auftrag?.von ?? "");
  const vorlage = angaben.vorlage === null ? null : await vorlageAus(angaben.vorlage);
  await inFirma(firma, async () => {
    await withActor(person.id, async (tx) => {
      await loadCompany(tx);
      const { name, rechtsform, kontenrahmen, farbe } = angaben;
      const einkunftsart = einkunftsartVorgabe(rechtsform);
      await tx
        .update(schema.company)
        .set({ name, rechtsform, einkunftsart, kontenrahmen, navColor: farbe, updatedAt: new Date() })
        .where(eq(schema.company.id, 1));
      // Der Name steht schon, die übrigen Fragen der Einrichtung bleiben als Aufgabe auf der Übersicht
      await setEinrichtung(tx, { offen: ["kleinunternehmer"] });
      if (vorlage && (await schonAngelegt(tx)).length === 0) await vorlageUebernehmen(tx, vorlage);
    });
    await personEintragen(person.id, person, "inhaber", verlangeEigenenZugang);
  });
  await ersteFirmaFaerben(person.id, angaben.farbe);
  await inZentrale(() =>
    withActor(person.id, (tx) =>
      tx
        .update(firmen)
        .set({ stand: "aktiv", angaben: null, fehler: null })
        .where(and(eq(firmen.nr, firma.nr), eq(firmen.stand, "bereit"))),
    ),
  );
  await firmenNeuLaden();
}

async function bestellerin(id: string): Promise<Person> {
  const { user } = schema;
  const [person] = await inZentrale(() => db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.id, id)));
  if (!person) throw new UserError("Den Zugang, der die Firma bestellt hat, gibt es nicht mehr.");
  return person;
}

async function vorlageAus(nr: number): Promise<Vorlage> {
  const firma = alleFirmen().find((f) => f.nr === nr);
  if (!firma) throw new UserError("Die Firma für die Vorlage gibt es nicht mehr.");
  return inFirma(firma, vorlageLesen);
}

/** Ab der zweiten Firma hat auch die erste eine eigene Farbe, solange niemand ein Zeichen gewählt hat */
async function ersteFirmaFaerben(actor: string, vergeben: string): Promise<void> {
  const { company } = schema;
  const [erste] = await inFirma(HAUPTFIRMA, () =>
    withActor(actor, (tx) =>
      tx
        .update(company)
        .set({ navColor: FIRMENFARBEN.find((farbe) => farbe !== vergeben)! })
        .where(and(eq(company.id, 1), isNull(company.navColor), eq(company.navLogo, false)))
        .returning({ name: company.name, farbe: company.navColor }),
    ),
  );
  if (erste) await eintragAngleichen(inFirma(HAUPTFIRMA, aktuelleFirma), erste);
}
