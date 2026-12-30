import { type Cents, formatEuro, GRENZEN, GROESSENKLASSEN } from "@haben/core";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { GroessenklasseStand } from "../../server/modules/jahreserklaerung/index.ts";

/** Größenklasse einer GmbH & Co. KG und was aus ihr folgt (§§ 264a, 267, 267a HGB) */
export function Groessenklasse({ stand }: { stand: GroessenklasseStand }) {
  const { jahr, vorjahr, klasse, year } = stand;
  const reihe = (titel: string, wert: (m: typeof jahr) => Cents, grenze: Cents) => (
    <tr>
      <th scope="row">{titel}</th>
      <td className="num">{formatEuro(wert(jahr))}</td>
      {vorjahr && <td className="num">{formatEuro(wert(vorjahr))}</td>}
      <td className="num">{formatEuro(grenze)}</td>
    </tr>
  );
  return (
    <section className="card stack" aria-labelledby="groesse-heading">
      <h2 id="groesse-heading" style={{ margin: 0 }}>
        Größenklasse
      </h2>
      <p style={{ margin: 0 }}>{folge(stand)}</p>
      <ScrollTable className="report-table">
        <thead>
          <tr>
            <th scope="col">Merkmal</th>
            <th scope="col" className="num">
              {year}
            </th>
            {vorjahr && (
              <th scope="col" className="num">
                {year - 1}
              </th>
            )}
            <th scope="col" className="num">
              Grenze Kleinstgesellschaft
            </th>
          </tr>
        </thead>
        <tbody>
          {reihe("Bilanzsumme ohne Fehlbetrag", (m) => m.bilanzsumme, GRENZEN.kleinst.bilanzsumme)}
          {reihe("Umsatzerlöse", (m) => m.umsatz, GRENZEN.kleinst.umsatz)}
        </tbody>
      </ScrollTable>
      <p className="small muted" style={{ margin: 0 }}>
        Haftet keine natürliche Person unbeschränkt, gelten die Regeln für Kapitalgesellschaften (§ 264a HGB). Eine Klasse wechselt erst, wenn zwei von drei
        Merkmalen an zwei Stichtagen in Folge über oder unter der Grenze liegen; das dritte sind {GRENZEN.kleinst.arbeitnehmer} Arbeitnehmer im
        Jahresdurchschnitt (§§ 267, 267a HGB).
        {klasse.wechsel && " Die beiden Jahre fallen verschieden aus, deshalb gilt noch die bisherige Klasse."}
      </p>
    </section>
  );
}

/** Ergebnis in einem Satz: Klasse, was offen ist und was zu tun ist */
function folge({ klasse }: GroessenklasseStand): string {
  const { mindestens, hoechstens } = klasse;
  if (hoechstens === "kleinst") return "Kleinstgesellschaft: Sie braucht keinen Anhang und hinterlegt nur die Bilanz.";
  if (mindestens === "kleinst")
    return `Kleinstgesellschaft, wenn nicht auch die Zahl der Arbeitnehmer über der Grenze liegt oder noch die größere Klasse des Vorjahres gilt. Sonst ist sie eine ${GROESSENKLASSEN[hoechstens]} und braucht einen Anhang.`;
  const pruefung = mindestens === "klein" ? "" : " Der Abschluss muss geprüft werden (§ 316 HGB).";
  return `Mindestens eine ${GROESSENKLASSEN[mindestens]}: Der Abschluss braucht einen Anhang und wird binnen zwölf Monaten offengelegt (§ 325 HGB).${pruefung} Beides macht die Steuerberatung, OpenBuch erstellt keinen Anhang.`;
}
