import { type BasisPoints, type Cents, formatEuro, formatPercent } from "@haben/core";
import { blattPdf } from "@haben/dokumente";
import type { ShopBestellung } from "@haben/import";
import { formatDate } from "../../../lib/format.ts";
import { today } from "../../today.ts";
import { einnahmeErfassen, type UmsatzStand } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { betraegeJeSatz } from "./einordnung.ts";
import { type Shop, SHOP_ACTOR, vorgangSetzen } from "./vorgang.ts";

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
  /** Privatkunden in der EU mit deutscher Steuer: Sie zählen zur Schwelle von 10.000 € */
  euPrivat: boolean;
  posten: Tagesposten[];
}

const satzText = (satz: BasisPoints): string => formatPercent(satz).replace("\u00a0", " ");

function summen(posten: Tagesposten[]): { satz: BasisPoints; brutto: Cents }[] {
  const teile = posten.flatMap((p) => betraegeJeSatz(p.bestellung));
  return [...new Set(teile.map((t) => t.satz))]
    .sort((a, z) => z - a)
    .map((satz) => ({ satz, brutto: teile.filter((t) => t.satz === satz).reduce((s, t) => s + t.brutto, 0) }));
}

async function blatt(shop: Shop, { tag, behandlung, posten }: Tagesgruppe): Promise<Uint8Array> {
  const mitSatz = behandlung === "regulaer";
  const gesamt = summen(posten);
  return blattPdf({
    titel: "Sammelbeleg über Verkäufe im Webshop",
    firma: await loadCompany(),
    angaben: [
      { name: "Shop", wert: `${shop.name} · ${shop.adresse}` },
      { name: "Tag", wert: formatDate(tag) },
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

/** Bucht den Beleg und hakt seine Bestellungen in derselben Transaktion ab: Ein Abbruch lässt beides liegen */
export async function sammelbelegBuchen(shop: Shop, gruppe: Tagesgruppe, umsatzStand: UmsatzStand): Promise<string> {
  const { tag, behandlung, euPrivat, posten } = gruppe;
  const betraege = summen(posten).filter((s) => s.brutto > 0) as Parameters<typeof einnahmeErfassen>[2]["betraege"];
  const anzahl = `${posten.length} ${posten.length === 1 ? "Bestellung" : "Bestellungen"}`;
  const { id } = await einnahmeErfassen(
    SHOP_ACTOR,
    "OpenBuch",
    { art: "einnahme", datum: tag, leistung: tag, kontaktId: null, wofuer: `${anzahl} im Shop ${shop.name}`.slice(0, 300), behandlung, betraege },
    await blatt(shop, gruppe),
    umsatzStand,
    async (tx, invoiceId) => {
      for (const { vorgangId } of posten) await vorgangSetzen(tx, vorgangId, { status: "gebucht", grund: "", invoiceId });
    },
    { hinweis: `Sammelbeleg über ${anzahl} im Shop ${shop.name}, aus dem Shop übernommen. Die einzelnen Bestellungen stehen im PDF.`, euPrivat },
  );
  return id;
}
