import { germanDay } from "@haben/core";
import { useState } from "react";

/** Belegdatum im Editor: der heutige Tag, solange das Datum beim Festschreiben gesetzt wird (#4545), sonst das eingegebene */
export function useBelegdatum(initial: { issueDate: string; dateOnFinalize?: boolean | null }) {
  const [dateOnFinalize, setDateOnFinalize] = useState(initial.dateOnFinalize === true);
  const [manualIssueDate, setManualIssueDate] = useState(initial.issueDate);
  const setIssueDate = (date: string) => {
    setDateOnFinalize(false);
    setManualIssueDate(date);
  };
  return { issueDate: dateOnFinalize ? germanDay(new Date()) : manualIssueDate, setIssueDate, dateOnFinalize };
}
