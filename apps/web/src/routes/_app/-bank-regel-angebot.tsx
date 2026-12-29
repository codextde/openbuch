import { Link } from "@tanstack/react-router";
import type { Detail } from "./-bank-daten.ts";

/** Nach der dritten gleichen Buchung derselben Gegenpartei: Daraus kann eine Regel werden */
export function RegelAngebot({ detail }: { detail: Detail }) {
  if (!detail.regelAngebot) return null;
  return (
    <p className="small beleg-dazu-offen">
      <span>{detail.regelAngebot.anzahl}-mal gleich gebucht. Eine Regel übernimmt das, auf Wunsch ohne Klick.</span>
      <Link to="/bank/regeln" search={{ umsatz: detail.transaction.id }} className="btn btn-sm">
        Regel anlegen …
      </Link>
    </p>
  );
}
