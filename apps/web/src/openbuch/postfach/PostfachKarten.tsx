import type { ComponentProps } from "react";
import { InboxCard } from "../../components/InboxCard.tsx";
import { RechnungsadresseKarte } from "./RechnungsadresseKarte.tsx";

/** Das Postfach für Belege in den Einstellungen und die Adresse, die Lieferanten dafür bekommen */
export function PostfachKarten(props: ComponentProps<typeof InboxCard>) {
  return (
    <>
      <InboxCard {...props} />
      <RechnungsadresseKarte data={props.data} />
    </>
  );
}
