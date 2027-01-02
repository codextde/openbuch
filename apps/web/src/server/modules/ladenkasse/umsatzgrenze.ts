import { type Cents, kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import { db } from "../../db/index.ts";
import { ladenkasseOffen } from "../../db/openbuch/ladenkasse-offen.ts";
import { today } from "../../today.ts";
import { kleinunternehmerStand } from "../auswertungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { tagessummen } from "./ablauf/buchen.ts";
import { kleinunternehmerAm } from "./ablauf/kassentag.ts";

/**
 * Wie viel ein Kleinunternehmer dieses Jahr noch einnehmen darf, abzüglich der Verkäufe, die noch nicht im Kassenbuch
 * stehen. Schon der Verkauf, der die Grenze überschreitet, ist mit Umsatzsteuer (§ 19 Abs. 1 UStG); die Kasse warnt davor.
 * null, wenn die Firma ohnehin Umsatzsteuer berechnet
 */
export async function umsatzgrenze(jetzt = new Date()): Promise<{ grenze: Cents; frei: Cents } | null> {
  const heute = today(jetzt);
  if (!(await kleinunternehmerAm(heute))) return null;
  const { aktuell, jahresgrenze } = await kleinunternehmerStand(heute, (await loadCompany()).foundedOn);
  const ungebucht = (await ladenkasseOffen(db, { von: kalenderjahrZeitraum(kalenderjahr(heute)).von, bis: heute })).filter(
    ({ art }) => art === "tag" || art === "abschluss",
  );
  const summen = await Promise.all(ungebucht.map(({ id }) => tagessummen(id)));
  const inKassen = summen.flatMap(({ umsaetze }) => umsaetze).reduce<Cents>((summe, { betrag }) => summe + betrag, 0);
  return { grenze: jahresgrenze, frei: jahresgrenze - aktuell.netto - inKassen };
}
