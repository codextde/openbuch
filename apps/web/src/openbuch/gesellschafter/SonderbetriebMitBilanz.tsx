import { Link } from "@tanstack/react-router";

/** Mit Bilanz stehen Vergütungen auf eigenen Konten; hier bleibt, was der Gesellschafter selbst einnimmt und ausgibt */
export function SonderbetriebMitBilanz() {
  return (
    <div className="small muted stack" style={{ gap: 4 }}>
      <p style={{ margin: 0 }}>
        <strong>Sonderbetriebseinnahmen und -ausgaben</strong> hat der Gesellschafter selbst für die Gesellschaft, etwa für sein eigenes Auto oder Zinsen für
        seine Einlage. Sie stehen nicht in der Bilanz.
      </p>
      <p style={{ margin: 0 }}>
        <strong>Vergütungen</strong> für Arbeit, Darlehen oder Miete buchst du unter <Link to="/gesellschafter/steuern">Gesellschafter, Steuern</Link>. Trag sie
        hier nur ein, wenn sie auf einem anderen Aufwandskonto stehen bleiben sollen, sonst zählen sie doppelt.
      </p>
    </div>
  );
}
