import { fail } from "../http.ts";

/** Zu einem Beleg geschrieben, übernimmt der Lieferschein dessen Markenprofil */
export const PROFIL_VOM_BELEG = fail("unprocessable", "Das Markenprofil kommt aus der Auftragsbestätigung, der Rechnung oder dem Angebot.", {
  issues: [{ path: "letterheadProfileId", message: "letterheadProfileId gibt es nur beim Lieferschein ohne vorausgehenden Beleg." }],
});

export const nurOhneBestaetigung = (felder: string[]) =>
  fail("unprocessable", `${felder.join(" und ")} gibt es nur beim Lieferschein ohne Auftragsbestätigung.`, {
    issues: felder.map((path) => ({ path, message: `${path} gibt es nur ohne Auftragsbestätigung.` })),
  });
