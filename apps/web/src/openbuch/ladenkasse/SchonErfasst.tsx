import { SCHON_ERFASST } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { fehlerFelder } from "../../lib/format.ts";

/**
 * Kennung einer Anfrage, mit der der Server sie nur einmal ausführt. Ist damit schon ein Beleg mit anderem Inhalt entstanden,
 * gehört sie ihm (`schon`), und was der Kassierer danach abschickt, ist etwas Neues
 */
export function useKennung() {
  const [stand, setStand] = useState(() => ({ id: crypto.randomUUID() as string, schon: null as string | null }));
  return {
    ...stand,
    pruefeFehler: (error: unknown) => {
      if (fehlerFelder(error).includes(SCHON_ERFASST)) setStand({ id: crypto.randomUUID(), schon: stand.id });
    },
  };
}

/** Steht unter der Meldung, welcher Beleg schon fest steht: was der Kassierer jetzt tun kann */
export function SchonErfasst({ id }: { id: string }) {
  return (
    <p style={{ margin: 0 }}>
      Stimmt dieser Beleg nicht,{" "}
      <Link to="/ladenkasse/beleg/$id" params={{ id }}>
        öffne ihn und storniere ihn
      </Link>
      . Danach erfasst du den richtigen Betrag neu. Stimmt er und kommt der Betrag oben noch dazu, erfasse ihn zusätzlich.
    </p>
  );
}
