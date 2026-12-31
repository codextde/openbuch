import { Link } from "@tanstack/react-router";
import { useRecht } from "../rechte/use-recht.tsx";

/** Hinweis auf der Belegseite: zu welcher Reise der Beleg gehört */
export function BelegReise({ reisen }: { reisen: readonly { id: string; nummer: string | null; ziel: string }[] }) {
  const [buchhaltung, lohn] = [useRecht("buchhaltung", "lesen"), useRecht("lohn", "lesen")];
  if (!buchhaltung && !lohn) return null;
  return reisen.map((r) => (
    <p key={r.id} className="small muted">
      Gehört zur Reise{" "}
      <Link to="/reisekosten/$id" params={{ id: r.id }}>
        {[r.ziel, r.nummer ?? "Entwurf"].filter(Boolean).join(", ")}
      </Link>
      .
    </p>
  ));
}
