import type { VORLAGEN } from "../../server/modules/personalakte/index.ts";

/** Vorlagen als PDF; mit einer Person stehen ihre Angaben schon darin */
export function VorlagenListe({ vorlagen, person }: { vorlagen: typeof VORLAGEN; person?: { id: string; name: string } | undefined }) {
  return (
    <section className="card stack" aria-labelledby="vorlagen-heading">
      <h2 id="vorlagen-heading" style={{ margin: 0 }}>
        Vorlagen
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        PDF zum Ausdrucken oder Verschicken{person ? `, mit den Angaben von ${person.name}` : ""}. Unterschrieben legst du sie in der Personalakte ab.
      </p>
      <ul className="lohn-verlauf">
        {vorlagen.map((v) => (
          <li key={v.art}>
            <div>
              <strong>{v.name}</strong>
              <p className="small muted">{v.hilfe}</p>
            </div>
            <a className="btn btn-sm" href={`/api/lohn/vorlage/${v.art}${person ? `?person=${person.id}` : ""}`} download>
              PDF<span className="visually-hidden"> {v.name} herunterladen</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
