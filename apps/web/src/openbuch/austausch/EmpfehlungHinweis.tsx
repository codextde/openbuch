import { empfehlungText, type KanzleiEmpfehlung } from "./empfehlung.ts";

/** Was die Kanzlei haben möchte, über den Exporten; ohne Empfehlung nichts */
export function EmpfehlungHinweis({ empfehlung }: { empfehlung?: KanzleiEmpfehlung | undefined }) {
  if (!empfehlung?.empfehlung) return null;
  return (
    <div role="note" className="banner banner-info">
      <span>
        <strong>Empfehlung der Kanzlei:</strong> {empfehlungText(empfehlung)}
        {empfehlung.empfehlungNotiz && <span style={{ display: "block", whiteSpace: "pre-line" }}>{empfehlung.empfehlungNotiz}</span>}
      </span>
    </div>
  );
}
