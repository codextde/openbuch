import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useRecht } from "../rechte/use-recht.tsx";

/** Name, der zum Beleg führt, wenn das Konto Belege ansehen darf */
export function BelegLink({ id, children, label }: { id: string | undefined; children: ReactNode; label?: string }) {
  const sieht = useRecht("belege", "lesen");
  if (!id || !sieht) return <span className="ellipsis">{children}</span>;
  return (
    <Link to="/belege/$id" params={{ id }} className="ellipsis" aria-label={label}>
      {children}
    </Link>
  );
}
