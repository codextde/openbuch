import { addDays, kalenderjahr, LOHN_ENDE, type LohnEndeArt, letzterTagVorEnde, monatsgrenzen, monatsname, UV_GRUND, uvTeileVon } from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { lohnEnden, svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import { elstamUebersicht, loadLohnbetrieb, lohnVermerkeSchema, lstaZeitraeume, lstbUebersicht } from "../lohn/index.ts";
import { type LohnEndeZeile, listEnden } from "./enden.ts";
import { SvMeldungError } from "./fehler.ts";
import { listenDaten, type ListenDaten } from "./liste.ts";
import { type SvFrist, svFristen } from "./seite.ts";

/*
 * Lohn beenden oder umziehen (docs/lohn-ende.md): Betrieb geschlossen, letzte Beschäftigung beendet, Insolvenz oder anderes
 * Lohnprogramm. Aus dem Eintrag folgen Abmeldungen mit dem richtigen Grund (36, 33, 71 und 72) und der vorzeitige Lohnnachweis;
 * was sonst noch zu tun ist, steht als Liste daneben. Gekündigt oder gesendet wird nichts.
 */

const ARTEN = Object.keys(LOHN_ENDE) as [LohnEndeArt, ...LohnEndeArt[]];

export const endeSchema = z.object({
  art: z.enum(ARTEN),
  tag: z.iso.date("Trag den Tag ein."),
  notiz: z.string().trim().max(500).default(""),
  /** Nur bei Insolvenz: Antrag mangels Masse abgelehnt statt Verfahren eröffnet */
  abgelehnt: z.boolean().default(false),
  /** Nur bei Insolvenz: Wer ab wann freigestellt ist; alle anderen arbeiten weiter */
  freigestellt: z.array(z.object({ employeeId: z.uuid(), ab: z.iso.date("Trag ein, ab wann die Person freigestellt ist.") })).default([]),
});

type Zeile = typeof schema.employees.$inferSelect;
const name = (e: Pick<Zeile, "vorname" | "nachname">) => `${e.vorname} ${e.nachname}`;
const aufzaehlung = (namen: readonly string[]) => (namen.length > 1 ? `${namen.slice(0, -1).join(", ")} und ${namen.at(-1)}` : (namen[0] ?? ""));

/** Hat der Betrieb am Tag noch Beschäftigte? Der Geschäftsführer ohne Sozialversicherung zählt nur, wenn der Betrieb schließt */
function pruefeAustritte(personen: readonly Zeile[], art: LohnEndeArt, tag: string): void {
  if (art !== "schliessung" && art !== "ohne-beschaeftigte") return;
  const offen = personen.filter((e) => (e.austritt === null || e.austritt > tag) && (art === "schliessung" || e.art !== "ggf"));
  if (offen.length > 0)
    throw new SvMeldungError(`Trag zuerst das Ende der Beschäftigung ein, spätestens zum ${formatDate(tag)}: ${aufzaehlung(offen.map(name))}.`);
}

/** Der neue Dienstleister rechnet ab dem Monat ab: Ein hier festgeschriebener Monat wäre doppelt */
async function pruefeWechsel(tx: Tx, tag: string): Promise<void> {
  if (!tag.endsWith("-01")) throw new SvMeldungError("Der Wechsel des Programms beginnt am Ersten eines Monats.");
  const zeilen = await tx
    .select({ year: schema.payslips.year, month: schema.payslips.month, locked: schema.payslips.lockedAt, storno: schema.payslipCancellations.id })
    .from(schema.payslips)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .orderBy(asc(schema.payslips.year), asc(schema.payslips.month));
  const danach = zeilen.find((z) => z.storno === null && monatsgrenzen(z.year, z.month).erster >= tag);
  if (danach)
    throw new SvMeldungError(
      `${monatsname(danach.year, danach.month)} ist hier schon abgerechnet. ${danach.locked ? "Storniere die Abrechnungen" : "Lösch die Entwürfe"} ab dem Wechsel oder wähl einen späteren Monat.`,
    );
}

const beschaeftigtAm = (tag: string) => (e: Zeile) => e.art !== "ggf" && e.eintritt < tag && (e.austritt === null || e.austritt >= tag);

export async function saveEnde(actor: string, input: z.input<typeof endeSchema>): Promise<string> {
  const { freigestellt, abgelehnt, ...eingabe } = endeSchema.parse(input);
  const ende = { ...eingabe, abgelehnt: abgelehnt && eingabe.art === "insolvenz" };
  return withActor(actor, async (tx) => {
    const personen = await tx.select().from(schema.employees).orderBy(asc(schema.employees.personalnummer)).for("update");
    if ((await listEnden(tx)).some((e) => e.art === ende.art && kalenderjahr(e.tag) === kalenderjahr(ende.tag)))
      throw new SvMeldungError(`„${LOHN_ENDE[ende.art].name}“ ist für ${kalenderjahr(ende.tag)} schon eingetragen. Nimm den Eintrag zuerst zurück.`);
    pruefeAustritte(personen, ende.art, ende.tag);
    if (ende.art === "programmwechsel") await pruefeWechsel(tx, ende.tag);
    const [neu] = await tx.insert(lohnEnden).values(ende).returning({ id: lohnEnden.id });
    const endeId = neu!.id;
    const betroffen = personen.filter(beschaeftigtAm(ende.tag));
    const anlass = (employeeId: string, von: string, frei: boolean) => ({
      employeeId,
      endeId,
      art: ende.art === "insolvenz" ? ("insolvenz" as const) : ("systemwechsel" as const),
      von,
      bis: null,
      angaben: frei ? { freigestellt: true } : {},
    });
    if (ende.art === "programmwechsel") {
      for (const e of betroffen) await externAb(tx, e, ende.tag.slice(0, 7));
      if (betroffen.length > 0) await tx.insert(svAnlaesse).values(betroffen.map((e) => anlass(e.id, ende.tag, false)));
    }
    if (ende.art === "insolvenz") {
      const fremd = freigestellt.find((f) => {
        const e = betroffen.find((b) => b.id === f.employeeId);
        return !e || f.ab < ende.tag || (e.austritt !== null && f.ab > e.austritt);
      });
      if (fremd) throw new SvMeldungError("Freistellen lässt sich nur, wer am Tag der Insolvenz beschäftigt ist, und frühestens ab diesem Tag.");
      const zeilen = betroffen.flatMap((e) => {
        const ab = freigestellt.find((f) => f.employeeId === e.id)?.ab;
        return [...(ab === ende.tag ? [] : [anlass(e.id, ende.tag, false)]), ...(ab ? [anlass(e.id, ab, true)] : [])];
      });
      if (zeilen.length > 0) await tx.insert(svAnlaesse).values(zeilen);
    }
    return endeId;
  });
}

/** Ab dem Monat rechnet jemand anderes ab: OpenBuch erwartet dann weder Abrechnung noch Meldung */
async function externAb(tx: Tx, e: Zeile, von: string): Promise<void> {
  const parsed = lohnVermerkeSchema.safeParse([...e.lohnVermerke.filter((v) => v.von < von), { von, bis: null, grund: "extern" }]);
  if (!parsed.success)
    throw new SvMeldungError(`Bei ${name(e)} ist schon eine Zeit ohne Lohn in OpenBuch eingetragen, die sich überschneidet. Beende sie zuerst.`);
  await tx.update(schema.employees).set({ lohnVermerke: parsed.data, updatedAt: new Date() }).where(eq(schema.employees.id, e.id));
}

export const neueNummerSchema = z.object({
  id: z.uuid(),
  unternehmensnummer: z
    .string()
    .trim()
    .regex(/^(\d{15})?$/, "Trag die 15 Ziffern der neuen Unternehmensnummer ein."),
});

/** Läuft der Betrieb nach der Insolvenz weiter, vergibt die Berufsgenossenschaft eine neue Nummer; sie gilt ab diesem Tag */
export async function saveNeueNummer(actor: string, input: z.input<typeof neueNummerSchema>): Promise<void> {
  const { id, unternehmensnummer } = neueNummerSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [ende] = await tx.select().from(lohnEnden).where(eq(lohnEnden.id, id)).for("update");
    if (!ende) throw new SvMeldungError("Diesen Eintrag gibt es nicht mehr.");
    if (ende.art !== "insolvenz") throw new SvMeldungError("Eine neue Unternehmensnummer gibt es nur nach einer Insolvenz.");
    if (unternehmensnummer !== "" && unternehmensnummer === (await loadLohnbetrieb(tx)).uvUnternehmensnummer)
      throw new SvMeldungError("Das ist die Nummer aus den Einstellungen. Sie gilt für die Zeit vor der Insolvenz; trag hier die neue ein.");
    await tx.update(lohnEnden).set({ unternehmensnummer }).where(eq(lohnEnden.id, id));
  });
}

/** Nimmt den Eintrag mit seinen Anlässen zurück; schon vermerkte Abgaben bleiben stehen */
export async function loescheEnde(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [ende] = await tx.select().from(lohnEnden).where(eq(lohnEnden.id, id)).for("update");
    if (!ende) throw new SvMeldungError("Diesen Eintrag gibt es nicht mehr.");
    if (ende.art === "programmwechsel") {
      const von = ende.tag.slice(0, 7);
      for (const e of await tx.select().from(schema.employees).for("update")) {
        const lohnVermerke = e.lohnVermerke.filter((v) => !(v.von === von && v.bis === null && v.grund === "extern"));
        if (lohnVermerke.length < e.lohnVermerke.length)
          await tx.update(schema.employees).set({ lohnVermerke, updatedAt: new Date() }).where(eq(schema.employees.id, e.id));
      }
    }
    await tx.delete(lohnEnden).where(eq(lohnEnden.id, id));
  });
}

// ------------------------------------------------------------------ Was noch zu tun ist

export interface Endschritt {
  titel: string;
  text: string;
  /** null: OpenBuch weiß nicht, ob es erledigt ist */
  erledigt: boolean | null;
  link: string | null;
}

/** Monate vor dem Ende ohne festgeschriebene Abrechnung, höchstens das letzte Jahr */
function offeneMonate(d: ListenDaten, bis: string): string[] {
  const start = d.ersterLohnlauf ?? bis.slice(0, 7);
  return d.mitarbeiter.flatMap((m) => {
    const { eintritt, austritt } = m.person.lohn;
    const fehlend = Array.from({ length: 12 }, (_, i) => {
      const monat = kalenderjahr(bis) * 12 + Number(bis.slice(5, 7)) - 1 - i;
      return [Math.floor(monat / 12), (monat % 12) + 1] as const;
    }).filter(([jahr, monat]) => {
      const { erster, letzter } = monatsgrenzen(jahr, monat);
      const beschaeftigt = erster.slice(0, 7) >= start && eintritt <= letzter && (austritt === null || austritt >= erster);
      return beschaeftigt && !m.ohneLohn(jahr, monat) && !d.abrechnungen.some((a) => a.employeeId === m.id && a.jahr === jahr && a.monat === monat);
    });
    return fehlend.length === 0
      ? []
      : [
          `${m.person.vorname} ${m.person.nachname} (${fehlend
            .toReversed()
            .map(([jahr, monat]) => monatsname(jahr, monat))
            .join(", ")})`,
        ];
  });
}

const offenText = (offen: readonly string[], fertig: string) => (offen.length === 0 ? fertig : `Offen: ${offen.join(", ")}.`);

const NUR_BEI: Record<LohnEndeArt, Endschritt[]> = {
  schliessung: [
    {
      titel: "Betriebsnummer stilllegen",
      text: "Melde der Bundesagentur für Arbeit unverzüglich, dass der Betrieb vollständig beendet ist (§ 18i Abs. 4 SGB IV). Im SV-Meldeportal unter Betriebsdatenpflege.",
      erledigt: null,
      link: "/sv-meldeportal",
    },
    {
      titel: "Berufsgenossenschaft informieren",
      text: "Sag ihr, dass der Betrieb endet. Ihr Bescheid beendet die Zuständigkeit; danach hast du für den Lohnnachweis sechs Wochen.",
      erledigt: null,
      link: null,
    },
  ],
  "ohne-beschaeftigte": [],
  insolvenz: [
    {
      titel: "Beitragsnachweise trennen",
      text: "Beiträge für Freigestellte gehören ab der Insolvenz in einen eigenen Beitragsnachweis mit Kennzeichen. OpenBuch trennt sie nicht; nimm die Werte aus den Abrechnungen der Freigestellten.",
      erledigt: null,
      link: "/sv-meldeportal",
    },
    {
      titel: "Insolvenzgeld",
      text: "Offener Lohn der letzten drei Monate vor der Insolvenz: Die Beschäftigten beantragen ihn binnen zwei Monaten bei der Agentur für Arbeit (§ 324 Abs. 3 SGB III). Die Bescheinigung stellt der Insolvenzverwalter aus (§ 314 SGB III).",
      erledigt: null,
      link: null,
    },
  ],
  programmwechsel: [
    {
      titel: "Werte an das neue Programm geben",
      text: "Lohnkonten, Stammdaten und Abrechnungen des Jahres liegen als Tabellen unter Prüfungen. Das neue Programm braucht daraus die Werte seit Januar.",
      erledigt: null,
      link: "/lohn/pruefung",
    },
  ],
};

/** Liste der letzten Schritte zu einem Eintrag, mit dem Stand aus OpenBuch */
async function schritte(ende: LohnEndeZeile, heute: string, d: ListenDaten): Promise<Endschritt[]> {
  const letzter = letzterTagVorEnde(ende);
  const jahr = kalenderjahr(letzter);
  const [fristen, lsta, lstb, elstam] = await Promise.all([
    svFristen(heute, addDays(letzter, 60)),
    lstaZeitraeume(heute),
    lstbUebersicht(jahr, heute),
    elstamUebersicht(heute),
  ]);
  const fehlt = offeneMonate(d, letzter);
  const sv = fristen.filter((f: SvFrist) => !f.erledigt && f.datum <= addDays(letzter, 60));
  const steuer = lsta.filter((z) => !z.angemeldet);
  const bescheinigungen = lstb.mitarbeiter.filter((m) => m.ergebnis.status !== "keine" && m.status !== "uebermittelt" && m.status !== "storniert");
  const abmelden = elstam.personen.filter((p) => p.status === "abzumelden" || (p.status === "angemeldet" && p.austritt !== null));
  const monat = Number(letzter.slice(5, 7));
  const wechsel = ende.art === "programmwechsel";
  const teile = uvTeileVon(d.uv, jahr);
  const ueberholt = teile.some((t) => t.ueberholt === UV_GRUND[ende.art]);
  return [
    { titel: "Letzte Abrechnungen festschreiben", text: offenText(fehlt, "Alle Monate sind festgeschrieben."), erledigt: fehlt.length === 0, link: "/lohn" },
    {
      titel: "Meldungen und Beitragsnachweise abgeben",
      text:
        sv.length === 0
          ? "Alle fälligen sind vermerkt."
          : `Offen: ${sv.length === 1 ? "eine Meldung" : `${sv.length} Meldungen und Nachweise`}, die erste bis ${formatDate(sv.map((f) => f.datum).sort()[0]!)}.`,
      erledigt: sv.length === 0,
      link: `/sv-meldeportal?jahr=${jahr}&monat=${monat}`,
    },
    {
      titel: "Lohnnachweis und UV-Jahresmeldungen",
      text: ueberholt
        ? `Danach gibt es wieder Lohn. Ein schon abgegebener Lohnnachweis mit dem Grund ${UV_GRUND[ende.art]} gilt nicht mehr: Storniere ihn sofort im SV-Meldeportal. Das ganze Jahr meldest du bis zum 16. Februar.`
        : "Sie sind mit der letzten Abrechnung fällig, spätestens nach sechs Wochen (§ 99 Abs. 4 SGB IV).",
      erledigt: !sv.some((f) => f.id.startsWith("sv-lohnnachweis") || f.id.startsWith("sv-uv")),
      link: `/lohn/unfallversicherung?jahr=${jahr}`,
    },
    {
      titel: "Lohnsteuer anmelden",
      text: `${offenText(
        steuer.map((z) => z.key),
        "Alle Zeiträume sind angemeldet.",
      )}${wechsel || ende.art === "insolvenz" ? "" : " Teil dem Finanzamt mit, dass du niemanden mehr beschäftigst; dann entfallen weitere Anmeldungen (§ 41a Abs. 1 Satz 4 EStG)."}`,
      erledigt: steuer.length === 0,
      link: "/lohn/anmeldung",
    },
    {
      titel: `Lohnsteuerbescheinigungen ${jahr}`,
      text: wechsel
        ? "Entweder bescheinigt jedes Programm seine Monate, oder das neue übernimmt die Werte und bescheinigt das ganze Jahr."
        : offenText(
            bescheinigungen.map((m) => m.name),
            "Alle sind übermittelt.",
          ),
      erledigt: wechsel ? null : bescheinigungen.length === 0,
      link: `/lohn/bescheinigung/${jahr}`,
    },
    ...(wechsel
      ? []
      : [
          {
            titel: "Bei ELStAM abmelden",
            text: offenText(
              abmelden.map((p) => p.name),
              "Niemand ist noch angemeldet, der ausgeschieden ist.",
            ),
            erledigt: abmelden.length === 0,
            link: "/lohn/elstam",
          },
        ]),
    ...(teile.some((t) => t.insolvenz === "danach" && t.von === ende.tag)
      ? [
          {
            titel: "Neue Unternehmensnummer",
            text: "Der Betrieb läuft weiter: Die Berufsgenossenschaft vergibt eine neue Nummer. Trag sie oben ein; OpenBuch macht daraus einen zweiten Lohnnachweis und je Person eine zweite UV-Jahresmeldung ab der Insolvenz.",
            erledigt: ende.unternehmensnummer !== "",
            link: null,
          },
        ]
      : []),
    ...NUR_BEI[ende.art],
    {
      titel: "Unterlagen für Prüfungen sichern",
      text: "Lade die Dateien für Finanzamt und Rentenversicherung. Lohnkonten bewahrst du sechs Jahre auf, die Prüfer kommen auch nach dem Ende.",
      erledigt: null,
      link: `/lohn/pruefung?jahr=${jahr}`,
    },
  ];
}

export async function endeSeite(heute: string) {
  const [enden, d] = await Promise.all([listEnden(), listenDaten()]);
  return {
    heute,
    enden: await Promise.all(
      enden.toReversed().map(async (e) => ({
        id: e.id,
        art: e.art,
        tag: e.tag,
        notiz: e.notiz,
        abgelehnt: e.abgelehnt,
        unternehmensnummer: e.unternehmensnummer,
        freigestellt: d.anlaesse
          .filter((a) => a.endeId === e.id && a.angaben.freigestellt)
          .map((a) => ({ name: name(d.mitarbeiter.find((m) => m.id === a.employeeId)!.person), ab: a.von })),
        schritte: await schritte(e, heute, d),
      })),
    ),
    personen: d.mitarbeiter
      .filter((m) => m.person.lohn.austritt === null || m.person.lohn.austritt >= heute)
      .map((m) => ({
        id: m.id,
        name: name(m.person),
        versichert: m.person.lohn.art !== "ggf",
        eintritt: m.person.lohn.eintritt,
        austritt: m.person.lohn.austritt,
      })),
  };
}
