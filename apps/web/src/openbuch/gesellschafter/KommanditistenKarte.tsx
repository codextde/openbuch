import { type Cents, formatEuro, type KommanditistenErgebnis } from "@haben/core";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { Steuern } from "./Steuertabelle.tsx";

type Zeile = { titel: string; wert: (a: KommanditistenErgebnis) => Cents; summe?: boolean; immer?: boolean };

const VERLUST: Zeile[] = [
  { titel: "Kapitalkonto zu Beginn", wert: (a) => a.kapital.anfang, immer: true },
  { titel: "Anteil am Ergebnis", wert: (a) => a.ergebnis, immer: true },
  { titel: "Kapitalkonto am Ende", wert: (a) => a.kapital.ende, immer: true },
  { titel: "Verlust, sofort ausgleichsfähig", wert: (a) => a.ausgleichsfaehig },
  { titel: "davon wegen offener Haftung", wert: (a) => a.davonHaftung },
  { titel: "Verlust, nur verrechenbar", wert: (a) => a.nichtAusgleichsfaehig },
  { titel: "Zurechnung wegen Entnahmen", wert: (a) => a.einlageminderung },
  { titel: "Zurechnung wegen gesenkter Haftsumme", wert: (a) => a.haftungsminderung },
  { titel: "Mit Gewinnen verrechnet", wert: (a) => a.verrechnet },
  { titel: "Verrechenbarer Verlust am Ende", wert: (a) => a.verrechenbar.ende, summe: true, immer: true },
];

const HAFTUNG: Zeile[] = [
  { titel: "Haftsumme im Handelsregister", wert: (a) => a.haftung.haftsumme, immer: true },
  { titel: "Geleistete Einlage bis zur Haftsumme", wert: (a) => a.haftung.geleistet, immer: true },
  { titel: "Durch Entnahmen wieder aufgelebt", wert: (a) => a.haftung.wiederaufgelebt },
  { titel: "Offene Haftung", wert: (a) => a.haftung.offen, summe: true, immer: true },
];

/** Verluste nach § 15a EStG und Haftung nach §§ 171, 172 HGB, eine Spalte je Kommanditist */
export function KommanditistenKarte({ steuern }: { steuern: Steuern }) {
  const mit = steuern.rows.flatMap((r) => (r.verlust ? [r.verlust] : []));
  if (mit.length === 0) return null;
  const vorlaeufig = mit.some((k) => k.vorlaeufig);
  const ueberzogen = mit.filter((k) => k.ueberzogen > 0);
  const reihen = (zeilen: Zeile[]) =>
    zeilen
      .filter((z) => z.immer || mit.some((k) => z.wert(k.aufstellung) !== 0))
      .map((z) => (
        <tr key={z.titel} style={z.summe ? { fontWeight: 600 } : undefined}>
          <th scope="row">{z.titel}</th>
          {mit.map((k) => {
            const cent = z.wert(k.aufstellung);
            return (
              <td key={k.number} className={`num${cent < 0 ? " betrag-negativ" : ""}`}>
                {formatEuro(cent)}
              </td>
            );
          })}
        </tr>
      ));
  const kopf = (titel: string) => (
    <thead>
      <tr>
        <th scope="col">{titel}</th>
        {mit.map((k) => (
          <th key={k.number} scope="col" className="num">
            {k.name}
          </th>
        ))}
      </tr>
    </thead>
  );
  return (
    <section className="card stack" aria-labelledby="kommanditisten-heading">
      <h2 id="kommanditisten-heading" style={{ margin: 0 }}>
        Verluste und Haftung der Kommanditisten
      </h2>
      <p style={{ margin: 0 }}>
        Ein Verlust, der das Kapitalkonto unter null bringt, mindert meist nur spätere Gewinne aus dieser Beteiligung (§ 15a EStG). Gegenüber Gläubigern haftet
        ein Kommanditist, soweit seine Haftsumme nicht eingezahlt oder zurückgezahlt ist (§§ 171, 172 HGB).
      </p>
      {vorlaeufig && (
        <div className="banner banner-info" role="note">
          <span>Vorläufig: Die Gewinnverteilung ist noch nicht für alle Jahre gebucht.</span>
        </div>
      )}
      <ScrollTable className="report-table">
        {kopf("Verluste")}
        <tbody>{reihen(VERLUST)}</tbody>
      </ScrollTable>
      <ScrollTable className="report-table">
        {kopf("Haftung")}
        <tbody>{reihen(HAFTUNG)}</tbody>
      </ScrollTable>
      {ueberzogen.length > 0 && (
        <p style={{ margin: 0 }}>
          Das Verrechnungskonto ist überzogen: {ueberzogen.map((k) => `${k.name} um ${formatEuro(k.ueberzogen)}`).join(", ")}. Hier zählt es als Forderung der
          Gesellschaft. Kann eine Entnahme eine Rückzahlung der Einlage sein, buche sie auf dem Kapitalkonto um.
        </p>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Offene Haftung lässt Verluste nur einmal ausgleichen, auch wenn sie nach einer Entnahme wieder auflebt (R 15a Abs. 3 EStR). Zwei Punkte sind nicht
        ausdrücklich geregelt, das Finanzamt kann sie anders sehen: Hier zählt eine Umbuchung vom Kapital auf das Verrechnungskonto schon als Entnahme, und
        spätere Gewinne machen genutzte Haftung wieder frei.
      </p>
      <p className="small muted" style={{ margin: 0 }}>
        Eine Aufstellung aus den Büchern, keine Beratung. Sie nimmt die Handelsbilanz als Steuerbilanz und geht davon aus, dass jeder Kommanditist am letzten
        Tag des Jahres im Handelsregister steht. Zahlungen direkt an Gläubiger kennt sie nicht.
      </p>
    </section>
  );
}
