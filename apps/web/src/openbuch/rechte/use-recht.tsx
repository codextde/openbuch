import { Link } from "@tanstack/react-router";
import { type ComponentProps, createContext, type ReactNode, useContext } from "react";
import type { Rolle } from "../../lib/rollen.ts";
import { VertriebContext } from "../../lib/use-rolle.tsx";
import { type Bereich, type Rechte, reicht, type Stufe, wirksameRechte } from "./bereiche.ts";
import { seitenAnsicht } from "./seiten.ts";

type Konto = { konto: Rolle; rechte: Rechte };

const RechteContext = createContext<Konto>({ konto: "inhaber", rechte: {} });

/** Konto der Sitzung für Knöpfe, die ein Recht aus einem anderen Bereich als dem der Seite brauchen; steht um das Layout */
export const KontoKontext = ({ konto, children }: { konto: Konto; children: ReactNode }) => (
  <RechteContext value={konto}>
    <VertriebContext value={konto.konto === "vertrieb"}>{children}</VertriebContext>
  </RechteContext>
);

/** Steuerberatung mit ihrem Lesezugang, der einzelne Hinweise zeigt, die Mitarbeiter nur mit einem Recht sehen */
export const useIstKanzlei = () => useContext(RechteContext).konto === "steuerberatung";

/** Ob es ein Inhaber ist, für Angaben, die auch mit dem Recht auf den Bereich nur er ändert */
export const useIstInhaber = () => useContext(RechteContext).konto === "inhaber";

/** Zugang der Firma selbst: nur er sieht Aufgaben, Kommentare und Benachrichtigungen (server/rechte/betrachter.ts) */
export function useIntern(): boolean {
  const { konto } = useContext(RechteContext);
  return konto === "inhaber" || konto === "mitarbeiter";
}

/** Ob das Konto ein Recht hat. Nur für die Oberfläche; der Server prüft jede Anfrage selbst */
export function useRecht(bereich: Bereich, stufe: Stufe = "bearbeiten"): boolean {
  const { konto, rechte } = useContext(RechteContext);
  return konto === "inhaber" || reicht(wirksameRechte(konto, rechte), bereich, stufe);
}

/** Einträge eines Menüs ohne die Links auf Seiten, die das Konto nicht öffnen darf */
export function useErlaubteLinks<T extends { href?: string | undefined }>(eintraege: readonly T[]): T[] {
  const { konto, rechte } = useContext(RechteContext);
  const offen = ({ href }: T) => !href || !/^\/(?!api\/)/.test(href) || seitenAnsicht({ role: konto, rechte }, href.replace(/[?#].*$/, "")) !== null;
  return eintraege.filter(offen);
}

/** Link, den nur sieht, wer die Seite dahinter öffnen darf, etwa „Neues Angebot“ */
export const RechtLink = ((props: ComponentProps<typeof Link>) => {
  const { konto, rechte } = useContext(RechteContext);
  const pfad = typeof props.to === "string" ? props.to : "/";
  return seitenAnsicht({ role: konto, rechte }, pfad) && <Link {...props} />;
}) as typeof Link;
