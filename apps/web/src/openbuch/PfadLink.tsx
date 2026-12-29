import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** Link auf eine Seite, deren Adresse der Server nennt, auch mit Suchteil („/aufgaben?aufgabe=…“): `to` nimmt nur den Pfad */
export function PfadLink({ pfad, className, onClick, children }: { pfad: string; className?: string; onClick?: () => void; children: ReactNode }) {
  const [ziel = pfad, hash] = pfad.split("#");
  const [to = ziel, suche = ""] = ziel.split("?");
  return (
    <Link
      to={to}
      search={Object.fromEntries(new URLSearchParams(suche)) as never}
      {...(hash && { hash })}
      {...(className && { className })}
      {...(onClick && { onClick })}
    >
      {children}
    </Link>
  );
}
