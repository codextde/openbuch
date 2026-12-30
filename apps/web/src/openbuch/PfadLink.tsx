import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useErlaubteLinks } from "./rechte/use-recht.tsx";

/** Link auf eine Seite, deren Adresse der Server nennt, auch mit Suchteil („/aufgaben?aufgabe=…“); Text ohne Link, wenn das Konto sie nicht öffnen darf */
export function PfadLink({ pfad, className, onClick, children }: { pfad: string; className?: string; onClick?: () => void; children: ReactNode }) {
  const [erlaubt] = useErlaubteLinks([{ href: pfad }]);
  if (!erlaubt) return children;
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
