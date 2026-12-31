/**
 * Ohne eigene Hersteller-ID: Mein ELSTER hat kein Formular für die E-Bilanz. Die Dateien gehen an die Steuerberatung oder in ein
 * Programm, das E-Bilanzen übermittelt.
 */
export function EbilanzDateien({ year, gesperrt, vorlaeufig }: { year: number; gesperrt: boolean; vorlaeufig: boolean }) {
  return (
    <section className="card stack" aria-labelledby="ebilanz-dateien-heading" style={{ gap: 8 }}>
      <h3 id="ebilanz-dateien-heading" style={{ margin: 0 }}>
        Mit einem anderen Programm übermitteln
      </h3>
      <p className="small muted" style={{ margin: 0 }}>
        Mein ELSTER hat für die E-Bilanz kein Formular. Gib die Datei deiner Steuerberatung oder lies sie in ein Programm ein, das E-Bilanzen übermittelt. Die
        Konten mit Saldo und Position helfen, wenn es kein XBRL einliest.
        {vorlaeufig && ` Solange ${year} nicht abgeschlossen ist, sind die Dateien vorläufig.`}
      </p>
      {gesperrt ? (
        <p style={{ margin: 0 }}>Erst die offenen Punkte der E-Bilanz klären.</p>
      ) : (
        <div className="actions">
          <a className="btn" href={`/api/ebilanz/${year}?format=xbrl`} download>
            E-Bilanz als XBRL
          </a>
          <a className="btn" href={`/api/ebilanz/${year}?format=csv`} download>
            Konten als CSV
          </a>
        </div>
      )}
    </section>
  );
}
