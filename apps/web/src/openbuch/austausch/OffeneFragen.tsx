import { Link } from "@tanstack/react-router";

/** Startseite der Steuerberatung: was auf sie wartet */
export function OffeneFragen({ stand: { fuerMich, offen, neueDateien } }: { stand: { fuerMich: number; offen: number; neueDateien: number } }) {
  const warten = offen - fuerMich;
  const zeilen = [
    fuerMich > 0 && `${fuerMich} ${fuerMich === 1 ? "Frage wartet" : "Fragen warten"} auf deine Antwort`,
    warten > 0 && `${warten} ${warten === 1 ? "Frage wartet" : "Fragen warten"} auf den Mandanten`,
    neueDateien > 0 && `${neueDateien} neue ${neueDateien === 1 ? "Datei" : "Dateien"} vom Mandanten`,
  ].filter((zeile) => zeile !== false);
  if (zeilen.length === 0) return null;
  return (
    <section className="card" aria-labelledby="offene-fragen-heading">
      <h2 id="offene-fragen-heading">Austausch</h2>
      <ul className="stack" style={{ gap: 12, margin: 0, paddingLeft: 20 }}>
        {zeilen.map((zeile) => (
          <li key={zeile}>
            <Link to="/austausch">{zeile}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
