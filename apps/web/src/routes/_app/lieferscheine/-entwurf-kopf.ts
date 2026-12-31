import { useState } from "react";
import { titelProblem } from "../../../lib/belegtitel.ts";
import { ERSTES_DATUM, LETZTES_DATUM } from "../../../lib/jahre.ts";
import { datumFehler } from "../../../lib/use-submit-check.ts";
import type { getDeliveryNoteDetail } from "../../../server/functions/delivery-notes.ts";

type Detail = Awaited<ReturnType<typeof getDeliveryNoteDetail>>;
export type HeaderKey = "issueDate" | "deliveryDate" | "title";

/** Datum, Lieferdatum, Titel, Einleitung und Hinweis, in beiden Entwürfen gleich */
export function useDraftHeader(data: Detail) {
  const [issueDate, setIssueDate] = useState(data.issueDate);
  const [deliveryDate, setDeliveryDate] = useState(data.deliveryDate);
  const [note, setNote] = useState(data.note);
  const [intro, setIntro] = useState(data.intro);
  const [title, setTitle] = useState(data.title ?? "");
  return {
    ...{ issueDate, setIssueDate, deliveryDate, setDeliveryDate, note, setNote, intro, setIntro, title, setTitle },
    errors: {
      issueDate: datumFehler(issueDate, ERSTES_DATUM, LETZTES_DATUM),
      deliveryDate: datumFehler(deliveryDate, ERSTES_DATUM, LETZTES_DATUM),
      title: titelProblem("lieferschein", title),
    } satisfies Record<HeaderKey, string | null>,
    values: () => ({ issueDate, deliveryDate, note, intro, title }),
  };
}

export type DraftHeader = ReturnType<typeof useDraftHeader>;
