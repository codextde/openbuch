import { type BasisPoints, type Cents, EU_SCHWELLE, formatEuro, formatPercent, landName } from "@haben/core";
import { blattPdf } from "@haben/dokumente";
import type { ShopBestellung } from "@haben/import";
import { formatDate } from "../../../lib/format.ts";
import { today } from "../../today.ts";
import { einnahmeErfassen, EuSchwelleError, type UmsatzStand } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { betraegeJeSatz } from "./einordnung.ts";
import { offeneSperren, type Shop, SHOP_ACTOR, vorgangSetzen, VorgangProblem } from "./vorgang.ts";

/*
 * Ein Beleg je Tag über alle Bestellungen, die keine eigene Rechnung von OpenBuch brauchen: Verkäufe an Privatkunden (§ 14 Abs. 2 UStG
 * verlangt eine Rechnung nur gegenüber Unternehmern) und Shops, die ihre Rechnungen selbst schreiben. Der Beleg nennt jede Bestellung
 * einzeln, damit sich der Umsatz nachvollziehen lässt (GoBD Rz. 77).
 */

export interface Tagesposten {
  vorgangId: string;
  bestellung: ShopBestellung;
}

export interface Tagesgruppe {
  tag: string;
  behandlung: "regulaer" | "kleinunternehmer";
  /** Privatkunden in diesem EU-Land mit deutscher Steuer: Sie zählen zur Schwelle von 10.000 €. Je Land ein Beleg; null: alle übrigen */
  euLand: string | null;
  posten: Tagesposten[];
}

const satzText = (satz: BasisPoints): string => formatPercent(satz).replace("\u00a0", " ");

function summen(posten: Tagesposten[]): { satz: BasisPoints; brutto: Cents }[] {
  const teile = posten.flatMap((p) => betraegeJeSatz(p.bestellung));
  return [...new Set(teile.map((t) => t.satz))]
    .sort((a, z) => z - a)
    .map((satz) => ({ satz, brutto: teile.filter((t) => t.satz === satz).reduce((s, t) => s + t.brutto, 0) }));
}

async function blatt(shop: Shop, { tag, behandlung, euLand, posten }: Tagesgruppe): Promise<Uint8Array> {
  const mitSatz = behandlung === "regulaer";
  const gesamt = summen(posten);
  return blattPdf({
    titel: "Sammelbeleg über Verkäufe im Webshop",
    firma: await loadCompany(),
    angaben: [
      { name: "Shop", wert: `${shop.name} · ${shop.adresse}` },
      { name: "Tag", wert: formatDate(tag) },
      ...(euLand ? [{ name: "Privatkunden in", wert: landName(euLand) }] : []),
      { name: "Bestellungen", wert: String(posten.length) },
      ...gesamt.map((s) => ({ name: mitSatz ? `Brutto zu ${satzText(s.satz)}` : "Betrag", wert: formatEuro(s.brutto) })),
      { name: "Gesamt", wert: formatEuro(gesamt.reduce((s, t) => s + t.brutto, 0)) },
      ...(mitSatz ? [] : [{ name: "Umsatzsteuer", wert: "Keine, Kleinunternehmer (§ 19 UStG)" }]),
    ],
    abschnitte: [
      {
        titel: "Bestellungen",
        punkte: posten.map(({ bestellung: b }) => ({
          kopf: `Bestellung ${b.nummer}`,
          text: betraegeJeSatz(b)
            .map((t) => (mitSatz ? `${formatEuro(t.brutto)} zu ${satzText(t.satz)}` : formatEuro(t.brutto)))
            .join(", "),
          zusatz: [b.zahlungsart.name, b.zahlungsreferenz].filter(Boolean).join(" · "),
        })),
      },
    ],
    stand: today(),
  });
}

class NichtMehrOffen extends VorgangProblem {}

const schwelleText = ({ vorjahr, jahr }: EuSchwelleError): string =>
  `Deine Umsätze an Privatkunden in anderen EU-Ländern liegen ${vorjahr > EU_SCHWELLE ? `seit ${jahr - 1}` : "mit den Verkäufen dieses Tages"} über ${formatEuro(EU_SCHWELLE)}. Darüber gilt die Umsatzsteuer im Land des Kunden: Trag den Wechsel unter Umsatzsteuer › One-Stop-Shop ein und stell die Steuer im Shop um.`;

/**
 * Bucht den Beleg und hakt seine Bestellungen in derselben Transaktion ab: Ein Abbruch lässt beides liegen. Hat ein zweiter Lauf eine davon
 * inzwischen gebucht, entsteht keiner; was noch offen ist, nimmt der nächste Lauf.
 */
export async function sammelbelegBuchen(shop: Shop, gruppe: Tagesgruppe, umsatzStand: UmsatzStand): Promise<void> {
  const { tag, behandlung, euLand, posten } = gruppe;
  const betraege = summen(posten).filter((s) => s.brutto > 0) as Parameters<typeof einnahmeErfassen>[2]["betraege"];
  const anzahl = `${posten.length} ${posten.length === 1 ? "Bestellung" : "Bestellungen"}`;
  const vorgaenge = posten.map((p) => p.vorgangId);
  try {
    await einnahmeErfassen(
      SHOP_ACTOR,
      "OpenBuch",
      { art: "einnahme", datum: tag, leistung: tag, kontaktId: null, wofuer: `${anzahl} im Shop ${shop.name}`.slice(0, 300), behandlung, betraege },
      await blatt(shop, gruppe),
      umsatzStand,
      async (tx, invoiceId) => {
        for (const p of posten) await vorgangSetzen(tx, p.vorgangId, { status: "gebucht", grund: p.bestellung.hinweis ?? "", invoiceId });
      },
      {
        hinweis: `Sammelbeleg über ${anzahl} im Shop ${shop.name}, aus dem Shop übernommen. Die einzelnen Bestellungen stehen im PDF.`,
        euPrivatLand: euLand,
        bezahlt: { via: shop.name, on: tag },
        vorab: async (tx) => {
          if (!(await offeneSperren(tx, vorgaenge))) throw new NichtMehrOffen("Eine Bestellung ist inzwischen gebucht.");
        },
      },
    );
  } catch (error) {
    if (error instanceof EuSchwelleError) throw new VorgangProblem(schwelleText(error));
    if (!(error instanceof NichtMehrOffen)) throw error;
  }
}
