import { Link } from "@tanstack/react-router";

/** Festgeschriebene Monate, in denen sich durch die Abwesenheit Tage ohne Lohn geändert haben */
export function ZuKorrigieren({ monate }: { monate: readonly string[] }) {
  return (
    <div role="status" className="abwesend-folge">
      {monate.length > 0 && (
        <p className="banner" style={{ margin: 0 }}>
          Schon festgeschrieben: {monate.join(", ")}. Unter <Link to="/lohn/korrekturen">Korrekturen</Link> siehst du, was sich dort ändert.
        </p>
      )}
    </div>
  );
}
