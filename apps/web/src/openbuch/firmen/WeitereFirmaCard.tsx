import { ALLE_FIRMEN } from "./pfad.ts";
import { SystemversandHinweis } from "./SystemversandHinweis.tsx";

/** Einstellungen › Firma. Ohne Router-Link: Die Seite gehört zu keiner Firma */
export function WeitereFirmaCard({ mehrere, ohneSystemversand }: { mehrere: boolean; ohneSystemversand: boolean }) {
  return (
    <section className="card" aria-labelledby="weitere-firma">
      <h2 id="weitere-firma">Weitere Firma</h2>
      <p className="muted">
        Führst du mehrere Firmen, bekommt jede ihre eigene Buchhaltung, und du wechselst oben in der Navigation, ohne dich neu anzumelden.
      </p>
      {ohneSystemversand && <SystemversandHinweis />}
      <div className="actions">
        {mehrere && (
          <a href={ALLE_FIRMEN} className="btn">
            Alle Firmen
          </a>
        )}
        <a href={`${ALLE_FIRMEN}/neu`} className="btn">
          Neue Firma
        </a>
      </div>
    </section>
  );
}
