/* Was gegen den Lohnsteuer-Jahresausgleich spricht und in keiner Abrechnung steht (§ 42b Abs. 1 Satz 3 EStG) */

const PUNKTE = [
  "Die Person hat nicht beantragt, den Ausgleich zu lassen.",
  "Sie bekam im Jahr kein Kurzarbeitergeld oder Qualifizierungsgeld, keinen Zuschuss zum Mutterschaftsgeld, keine Entschädigung nach dem Infektionsschutzgesetz, keine steuerfreie Aufstockung in Altersteilzeit und keinen als Aktivrente steuerfreien Lohn.",
  "Sie hatte keinen Lohn aus dem Ausland, der nach einem Abkommen oder dem Auslandstätigkeitserlass steuerfrei war.",
];

export const AUSGLEICH_UNBESTAETIGT = "Bestätige die drei Punkte. Trifft einer nicht zu, darf die Firma den Ausgleich nicht machen.";

export function AusgleichBestaetigung({ bestaetigt, onChange, fehler }: { bestaetigt: boolean; onChange: (ja: boolean) => void; fehler: string | undefined }) {
  return (
    <>
      <ul className="small" style={{ margin: 0, paddingLeft: 20 }}>
        {PUNKTE.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={bestaetigt}
          aria-invalid={fehler ? true : undefined}
          aria-describedby={fehler ? "ausgleich-fehler" : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        Alle drei Punkte treffen zu
      </label>
      {fehler && (
        <p id="ausgleich-fehler" className="field-error" style={{ margin: 0 }}>
          {fehler}
        </p>
      )}
    </>
  );
}
