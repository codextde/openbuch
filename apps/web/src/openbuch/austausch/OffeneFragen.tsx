import { Link } from "@tanstack/react-router";

/** Startseite der Steuerberatung: was auf sie wartet */
export function OffeneFragen({ stand: { fuerMich, offen } }: { stand: { fuerMich: number; offen: number } }) {
  if (offen === 0) return null;
  const warten = offen - fuerMich;
  return (
    <section className="card" aria-labelledby="offene-fragen-heading">
      <h2 id="offene-fragen-heading">Fragen</h2>
      <p style={{ margin: 0 }}>
        {fuerMich > 0 && (
          <Link to="/austausch">
            {fuerMich} {fuerMich === 1 ? "Frage wartet" : "Fragen warten"} auf deine Antwort
          </Link>
        )}
        {fuerMich > 0 && warten > 0 && ". "}
        {warten > 0 && (
          <Link to="/austausch">
            {warten} {warten === 1 ? "Frage wartet" : "Fragen warten"} auf den Mandanten
          </Link>
        )}
      </p>
    </section>
  );
}
