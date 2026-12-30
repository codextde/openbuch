import type { getMailDraft } from "../server/functions/invoice-mail.ts";

type Draft = Awaited<ReturnType<typeof getMailDraft>>;

/** Was Haben beim Senden unter den Text setzt: Signatur (#4021) und Pflichtangaben */
export function SignaturVorschau({ text, teile: { eigene, logo, pflichtangaben } }: { text: string; teile: Draft["signaturTeile"] }) {
  const signatur = eigene ? `die Signatur${logo ? " mit Logo" : ""}` : logo ? "das Logo" : "";
  const teile = [signatur, pflichtangaben ? "die Pflichtangaben der Firma" : ""].filter(Boolean).join(" und ");
  if (!teile) return null;
  return (
    <div className="small muted" style={{ overflowWrap: "anywhere" }}>
      <p style={{ margin: 0 }}>
        Darunter hängt Haben {teile} an{text ? ":" : "."}
      </p>
      {/* Das Trennzeichen steht nur im Textteil der Mail */}
      {text && <p style={{ margin: "4px 0 0", whiteSpace: "pre-line" }}>{text.replace(/^-- \n/, "")}</p>}
    </div>
  );
}
