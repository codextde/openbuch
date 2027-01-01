import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { haengeZahlungUmFn, zahlungGehoertNichtDazuFn } from "../../server/functions/bank-abgleich.ts";
import type { AbbuchungZumBeleg } from "../../server/modules/bank/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/* Ein Beleg, dessen Zahlung im Bankabgleich schon als eigene Ausgabe gebucht ist: Bucht man ihn auch, zählt sie zweimal */

/** „Am 17.09.2026 schon bezahlt und als Bürobedarf (4930) gebucht: 119,00 € an Büro GmbH“ */
const schonGebuchtText = ({ tag, gebuchtAls, betrag, name }: AbbuchungZumBeleg) =>
  `Am ${formatDate(tag)} schon bezahlt und als ${gebuchtAls} gebucht: ${formatEuro(betrag)}${name && ` an ${name}`}`;

/** In „Beleg buchen?“ */
export const NurBuchenHinweis = ({ zahlung }: { zahlung: AbbuchungZumBeleg }) => (
  <p>
    <strong>{schonGebuchtText(zahlung)}.</strong> Buchst du nur den Beleg, zählt die Ausgabe zweimal, und er bleibt offen.
  </p>
);

/** Aufheben und dem Beleg zuordnen in einem Schritt */
export function UmhaengenKnopf({ documentId, transactionId, onFertig }: { documentId: string; transactionId: string; onFertig?: () => void }) {
  const umhaengen = mitVoranmeldungFrage(useServerFn(haengeZahlungUmFn));
  const router = useRouter();
  const { busy, notice, run } = useAction();
  if (!useRecht("bank")) return null;
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await umhaengen({ data: { documentId, transactionId } });
            await router.invalidate({ sync: true });
            onFertig?.();
          })
        }
      >
        Zahlung zu diesem Beleg umhängen
      </button>
      <NoticeBanner notice={notice} />
    </>
  );
}

/** Oben am Beleg, vor dem Bezahlen und vor dem Buchen */
export function SchonGebucht({ documentId, gebucht, zahlungen }: { documentId: string; gebucht: boolean; zahlungen: readonly AbbuchungZumBeleg[] }) {
  const ablehnen = useServerFn(zahlungGehoertNichtDazuFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  if (!useRecht("bank")) return null;
  return zahlungen.map((zahlung) => (
    <section key={zahlung.transactionId} className="banner banner-warn stack" aria-label="Zahlung schon gebucht" style={{ gap: 8 }}>
      <span style={{ overflowWrap: "anywhere" }}>
        {schonGebuchtText(zahlung)}.{" "}
        {gebucht
          ? "Die Ausgabe steht damit zweimal in deiner Buchhaltung. Häng die Zahlung um, dann ist der Beleg bezahlt und die Ausgabe zählt einmal."
          : "Gehört sie zu diesem Beleg, häng sie um. Sonst zählt die Ausgabe zweimal, sobald du ihn buchst."}
      </span>
      <span className="actions">
        <UmhaengenKnopf documentId={documentId} transactionId={zahlung.transactionId} />
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await ablehnen({ data: { documentId, transactionId: zahlung.transactionId } });
              await router.invalidate({ sync: true });
            })
          }
        >
          Gehört nicht dazu
        </button>
      </span>
      <NoticeBanner notice={notice} />
    </section>
  ));
}
