import type { ReactNode } from "react";

/** Vor einer weiteren Firma (server/firmen/eigener-zugang.ts): warum es ein neues Passwort braucht, `danach` sagt, wie es weitergeht */
export function PasswortVorher({ danach, children }: { danach: string; children: ReactNode }) {
  return (
    <>
      <p className="muted" role="status">
        Dein Zugang entstand über eine Einladung oder einen Link, den auch andere kannten. Damit in deine Firmen wirklich nur du hineinkommst, setz jetzt ein
        neues Passwort. Passkeys und zweite Adresse werden dabei entfernt, du kannst sie danach wieder hinzufügen. {danach}
      </p>
      <div className="actions">{children}</div>
    </>
  );
}
