const VORLAGEN = [
  ["bank", "Bankkonto"],
  ["kreditkarte", "Kreditkarte"],
  ["paypal", "PayPal"],
] as const;

/** Beispieldateien, deren Spalten der Import ohne Zutun erkennt (public/vorlagen) */
export function CsvVorlagen() {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Eigene Liste importieren? Nimm eine CSV-Vorlage:{" "}
      {VORLAGEN.map(([datei, name], i) => (
        <span key={datei}>
          {i > 0 && ", "}
          <a href={`/vorlagen/${datei}.csv`} download={`OpenBuch-Vorlage-${name}.csv`}>
            {name}
          </a>
        </span>
      ))}
      . Ausgaben haben ein Minus.
    </p>
  );
}
