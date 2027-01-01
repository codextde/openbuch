import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import type { Zuordnung } from "../../routes/_app/-bank-zuordnung-zustand.ts";
import { formatDate } from "../../lib/format.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { alsRueckforderungFn, beantworteZahlungFn } from "../../server/functions/bank-abgleich.ts";
import type { BelegDerZahlung } from "../../server/modules/bank/index.ts";

type Zahlung = NonNullable<Zuordnung["detail"]["zahlungFuer"]>;

const name = (b: BelegDerZahlung) => `${b.nummer ? `Beleg ${b.nummer}` : "Beleg ohne Nummer"}${b.name && ` von ${b.name}`}`;

function BelegLinks({ belege }: { belege: readonly BelegDerZahlung[] }) {
  return belege.map((b, i) => (
    <span key={b.documentId}>
      {i > 0 && (i === belege.length - 1 ? " und " : ", ")}
      <Link to="/belege/$id" params={{ id: b.documentId }}>
        {name(b)}
      </Link>
      {!b.gebucht && belege.length > 1 && " (noch nicht gebucht)"}
    </span>
  ));
}

/** Die Abbuchung bezahlt einen Beleg, der noch nicht gebucht ist: erst buchen, dann ordnet sie sich zu; anders nur nach Rückfrage */
function Wartet({ z, zahlung }: { z: Zuordnung; zahlung: Zahlung }) {
  const antworten = useAntwort(z, zahlung);
  const [fragt, setFragt] = useState(false);
  const { belege } = zahlung;
  const zuBuchen = belege.find((b) => !b.gebucht) ?? belege[0]!;
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="section-label">Wartet auf den Beleg</div>
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Diese Abbuchung bezahlt: <BelegLinks belege={belege} />. Buche den Beleg, dann ordnet OpenBuch ihm die Zahlung zu.
        </p>
      </div>
      <div className="actions">
        <Link to="/belege/$id" params={{ id: zuBuchen.documentId }} className="btn btn-primary">
          Beleg öffnen
        </Link>
        <button type="button" className="btn" disabled={z.busy} onClick={() => setFragt(true)}>
          Gehört nicht dazu
        </button>
      </div>
      <ConfirmDialog
        open={fragt}
        title="Gehört diese Zahlung nicht zum Beleg?"
        confirmLabel="Gehört nicht dazu"
        danger
        onConfirm={() => {
          setFragt(false);
          antworten(false);
        }}
        onClose={() => setFragt(false)}
      >
        <p>
          Buchst du diese Abbuchung als eigene Ausgabe und später auch den Beleg, steht die Ausgabe zweimal in deiner Buchhaltung, und der Beleg bleibt offen.
        </p>
        <p>Danach wählst du selbst, wohin die Zahlung gehört. Gebucht wird jetzt noch nichts.</p>
      </ConfirmDialog>
    </>
  );
}

/**
 * IBAN und Betrag passen zu einem Beleg, sicher ist es nicht. Die Frage steht am Umsatz, und wer ihn ohne Antwort als eigene Ausgabe
 * bucht, bekommt sie davor einmal gestellt
 */
function Fragt({ z, zahlung }: { z: Zuordnung; zahlung: Zahlung }) {
  const antworten = useAntwort(z, zahlung);
  const { belege } = zahlung;
  const { frage } = z;
  const gebucht = belege.every((b) => b.gebucht);
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="section-label">{belege.length === 1 ? "Gehört das zu diesem Beleg?" : "Gehört das zu diesen Belegen?"}</div>
        <p style={{ margin: 0, overflowWrap: "anywhere" }}>
          <BelegLinks belege={belege} />
        </p>
        <p className="small muted" style={{ margin: 0 }}>
          {gebucht
            ? "Betrag und Empfänger oder Rechnungsnummer passen. Bei „Ja“ ordnet OpenBuch die Zahlung gleich zu."
            : `Betrag und Empfänger oder Rechnungsnummer passen, ${belege.length === 1 ? "der Beleg ist noch nicht gebucht" : "gebucht sind noch nicht alle"}. Bei „Ja“ bleibt die Zahlung dafür liegen, bis du gebucht hast.`}{" "}
          Bei „Nein“ buchst du sie wie jede andere, und OpenBuch fragt nicht noch einmal.
        </p>
      </div>
      <div className="actions">
        <button type="button" className="btn" disabled={z.busy} onClick={() => antworten(true)}>
          Ja, gehört dazu
        </button>
        <button type="button" className="btn" disabled={z.busy} onClick={() => antworten(false)}>
          Nein
        </button>
      </div>
      <ConfirmDialog
        open={frage !== null}
        title={`Gehört das zu ${belege.map(name).join(" und ")}?`}
        confirmLabel="Ja, gehört dazu"
        onConfirm={() => antworten(true)}
        zweite={{ label: "Nein, trotzdem buchen", onConfirm: () => antworten(false, frage) }}
        onClose={() => z.setFrage(null)}
      >
        <p>
          Betrag und Empfänger oder Rechnungsnummer passen. Buchst du die Abbuchung als eigene Ausgabe und den Beleg auch, steht die Ausgabe zweimal in deiner
          Buchhaltung. Mit „Ja“ wird jetzt nichts gebucht, die Zahlung bleibt für den Beleg liegen.
        </p>
      </ConfirmDialog>
    </>
  );
}

/** Antwort merken; bei „Nein“ danach buchen, was auf die Antwort gewartet hat */
function useAntwort(z: Zuordnung, { belege }: Zahlung) {
  const beantworte = mitVoranmeldungFrage(useServerFn(beantworteZahlungFn));
  return (gehoert: boolean, danach: Zuordnung["frage"] = null) =>
    void z.runAndAdvance(async () => {
      await beantworte({ data: { transactionId: z.tx.id, documentIds: belege.map((b) => b.documentId), gehoert } });
      await danach?.work();
    }, danach?.completes ?? false);
}

/** Die Rechnung ist schon bezahlt: Das zweite Geld ist keine Ausgabe, sondern vom Lieferanten zurückzuholen */
function Doppelt({ z, zahlung }: { z: Zuordnung; zahlung: Zahlung }) {
  const antworten = useAntwort(z, zahlung);
  const alsForderung = useServerFn(alsRueckforderungFn);
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="section-label">Diese Rechnung ist schon bezahlt am {formatDate(zahlung.bezahltAm!)}, zurückfordern?</div>
        <p style={{ margin: 0, overflowWrap: "anywhere" }}>
          <BelegLinks belege={zahlung.belege} />
        </p>
        <p className="small muted" style={{ margin: 0 }}>
          Die Abbuchung nennt dieselbe Nummer und denselben Betrag. Als Forderung bleibt sie unter „Sonstige Posten“ offen, bis das Geld zurückkommt, und
          mindert deinen Gewinn nicht. Gehört sie zu etwas anderem oder kommt die Nummer regelmäßig, ordnest du sie anders zu; danach fragt OpenBuch zu dieser
          Nummer nicht mehr.
        </p>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={z.busy}
          onClick={() => void z.runAndAdvance(() => alsForderung({ data: { transactionId: z.tx.id } }), true)}
        >
          Als Forderung behalten
        </button>
        <button type="button" className="btn" disabled={z.busy} onClick={() => antworten(false)}>
          Anders zuordnen
        </button>
      </div>
    </>
  );
}

/** Was diese Abbuchung bezahlt, solange der Beleg dazu nicht gebucht ist, oder welchen bezahlten sie noch einmal bezahlt; sonst nichts */
export function ZahlungFuer({ z }: { z: Zuordnung }) {
  const { zahlungFuer } = z.detail;
  if (!zahlungFuer) return null;
  if (zahlungFuer.stand === "doppelt") return <Doppelt z={z} zahlung={zahlungFuer} />;
  return zahlungFuer.stand === "wartet" ? <Wartet z={z} zahlung={zahlungFuer} /> : <Fragt z={z} zahlung={zahlungFuer} />;
}
