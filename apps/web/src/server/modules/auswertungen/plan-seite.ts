import { gewinnermittlungImZeitraum, wirtschaftsjahrZu, type BwaForm, type PlanSteuerregeln, type PlanVorgaben } from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { planungen } from "../../db/openbuch/planungen.ts";
import { today } from "../../today.ts";
import { kleinunternehmerHistory, loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { type PlanKonto, planKonten } from "./plan-konten.ts";
import { planbareJahre, planLadenNachId, type Plan } from "./plan-speicher.ts";
import { type PlanEintrag, planListe } from "./plan-verwaltung.ts";
import { planVorschlagen, type PlanVorschlag } from "./plan-vorbelegung.ts";

/*
 * Planungsseite (#1611): der gespeicherte Plan eines Wirtschaftsjahres, der aktive oder der gewählte, sonst der Vorschlag aus der
 * Vorbelegung zum Anlegen.
 */

/** Was die Adresse der Seite wählt: die Vorgaben des Vorschlags und welcher Plan offen ist */
export type PlanSeiteWahl = Pick<PlanVorgaben, "verteilung" | "regler" | "reglerJeKostenart"> & {
  /** ID eines Plans des Jahres; ohne sie der aktive */
  plan?: string | undefined;
  /** Den Vorschlag für einen weiteren Plan zeigen */
  neu?: boolean | undefined;
};

export interface PlanSeite {
  jahr: number;
  /** Jahre, für die es einen Plan gibt oder sich einer anlegen lässt */
  jahre: number[];
  /** In welchen Zeilen die BWA dieses Jahr zeigt */
  form: BwaForm;
  /** Ob sich für dieses Jahr noch ein Plan anlegen lässt: Sonst ist ein gelöschter endgültig weg */
  planbar: boolean;
  /** Jahre, in die sich ein Plan kopieren lässt */
  planbareJahre: number[];
  plan: Plan | null;
  /** Alle Pläne des Jahres, der aktive zuerst */
  plaene: PlanEintrag[];
  /** Bebuchte Konten, um eine Position danach zu benennen; leer, wo man nur liest */
  konten: PlanKonto[];
  /** Was im Planjahr, im laufenden heute, für Umsatz- und Vorsteuer gilt: Danach lassen sich Steuersätze wählen (#3933) */
  steuerregeln: PlanSteuerregeln;
  /** Nur ohne Plan, nur in einem planbaren Jahr und nur für wen ihn anlegen darf: Er nennt auch Beträge aus Entwürfen */
  vorschlag: PlanVorschlag | null;
}

/** Wirtschaftsjahre, die einen Plan haben oder für die sich einer anlegen lässt */
export async function planJahre(company: Parameters<typeof planbareJahre>[0], q: Db | Tx = db): Promise<number[]> {
  const geplant = await q.select({ jahr: planungen.fiscalYear }).from(planungen);
  return [...new Set([...planbareJahre(company, today()), ...geplant].map((w) => w.jahr))].sort((a, b) => a - b);
}

export async function planSeite(
  gewaehlt: number | undefined,
  { plan: gewaehlterPlan, neu, ...vorgaben }: PlanSeiteWahl,
  mitVorschlag: boolean,
  q: Db | Tx = db,
): Promise<PlanSeite> {
  const company = await loadCompany(q);
  const jahr = gewaehlt ?? wirtschaftsjahrZu(today(), wirtschaftsjahrEinstellung(company)).jahr;
  const plaene = await planListe(jahr, q);
  const offen = neu && mitVorschlag ? undefined : (plaene.find((p) => p.id === gewaehlterPlan) ?? plaene[0]);
  const plan = offen ? await planLadenNachId(offen.id, q) : null;
  const planbar = planbareJahre(company, today());
  const planjahr = planbar.find((w) => w.jahr === jahr);
  const zeitraum = plan?.zeitraum ?? planjahr;
  // Ein künftiges Jahr nach seinem Beginn, sonst nach heute: Nur ab heute rechnet die Vorschau mit den Sätzen
  const stichtag = zeitraum && zeitraum.von > today() ? zeitraum.von : today();
  return {
    jahr,
    jahre: await planJahre(company, q),
    form: zeitraum && gewinnermittlungImZeitraum(company, zeitraum.von, zeitraum.bis) === "bilanz" ? "form01" : "form43",
    planbar: planjahr !== undefined,
    planbareJahre: planbar.map((w) => w.jahr),
    plan,
    plaene,
    konten: plan && mitVorschlag ? await planKonten(q) : [],
    steuerregeln: { kleinunternehmer: (await kleinunternehmerHistory(q))(stichtag), ohneVorsteuerabzug: company.ohneVorsteuerabzug },
    vorschlag: mitVorschlag && !plan && planjahr ? await planVorschlagen(jahr, vorgaben, q) : null,
  };
}
