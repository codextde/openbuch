import { describe, expect, it } from "vitest";
import { AUSBLENDBAR, NUR_IN_EINSTELLUNGEN } from "../../lib/bereiche.ts";
import { angekreuzt, MENUE_GRUPPEN, menueGruppen, umgeschaltet, vorgabeAusgeblendet } from "./menue.ts";

const eintraege = MENUE_GRUPPEN.flatMap((gruppe) => gruppe.eintraege);
const eintrag = (label: string) => eintraege.find((e) => e.label === label)!;
const labels = (rechtsform: Parameters<typeof menueGruppen>[0]) => menueGruppen(rechtsform).flatMap((gruppe) => gruppe.eintraege.map((e) => e.label));

describe("Schritt „Dein Menü“", () => {
  it("nennt jeden ausblendbaren Punkt genau einmal, außer denen, die fast jede Buchhaltung braucht", () => {
    const gezeigt = eintraege.flatMap((e) => e.zeigt);
    expect(new Set(gezeigt).size).toBe(gezeigt.length);
    const ohneFrage = new Set<string>([...NUR_IN_EINSTELLUNGEN.filter((punkt) => punkt !== "/archiv"), "elsterhinweise"]);
    expect([...gezeigt].sort()).toEqual(AUSBLENDBAR.filter((punkt) => !ohneFrage.has(punkt)).sort());
  });

  const nichts = { genutzt: [], ausgeblendet: [] };

  it("wählt für Freiberufler nur vor, was sie meist brauchen", () => {
    const aus = vorgabeAusgeblendet({ rechtsform: "einzelunternehmen", freiberuflich: true, wechsel: false, ...nichts });
    const an = eintraege.filter((e) => angekreuzt(e, aus)).map((e) => e.label);
    expect(an).toEqual(["Rechnungen schreiben", "Mahnen", "Angebote", "Zeiten für Kunden", "Feste Ausgaben", "Pauschalen", "Anlagen"]);
    expect(aus.every((punkt) => AUSBLENDBAR.includes(punkt))).toBe(true);
  });

  it("zeigt der GmbH Lohn und Reisekosten, aber keine Pauschalen", () => {
    const aus = vorgabeAusgeblendet({ rechtsform: "gmbh", freiberuflich: false, wechsel: true, ...nichts });
    for (const label of ["Lohn", "Reisekosten", "Artikel", "Archiv"]) expect(angekreuzt(eintrag(label), aus), label).toBe(true);
    expect(labels("gmbh")).not.toContain("Pauschalen");
    expect(labels("einzelunternehmen")).toContain("Pauschalen");
  });

  it("lässt stehen, was schon Daten hat, und ausgeblendet, was schon ausgeblendet ist", () => {
    const angaben = { rechtsform: "einzelunternehmen", freiberuflich: true, wechsel: false } as const;
    const aus = vorgabeAusgeblendet({ ...angaben, genutzt: ["/lohn", "/sv-meldeportal", "/kasse"], ausgeblendet: ["/angebote", "/lohn"] });
    expect(angekreuzt(eintrag("Kasse"), aus)).toBe(true);
    expect(angekreuzt(eintrag("Darlehen"), aus)).toBe(false);
    expect(angekreuzt(eintrag("Angebote"), aus)).toBe(false);
    expect(angekreuzt(eintrag("Lohn"), vorgabeAusgeblendet({ ...angaben, genutzt: ["/lohn", "/sv-meldeportal"], ausgeblendet: [] }))).toBe(true);
    // Wer Lohn selbst ausgeblendet hat, bekommt ihn nicht zurück
    expect(angekreuzt(eintrag("Lohn"), aus)).toBeNull();
  });

  it("lässt einen halb sichtbaren Eintrag, wie er ist, bis man ihn ankreuzt", () => {
    const beide = eintrag("Auftragsbestätigungen und Lieferscheine");
    expect(angekreuzt(beide, ["/lieferscheine"])).toBeNull();
    expect(umgeschaltet(beide, ["/kasse", "/lieferscheine"], true)).toEqual(["/kasse"]);
    expect(umgeschaltet(beide, ["/kasse"], false)).toEqual(["/auftragsbestaetigungen", "/kasse", "/lieferscheine"]);
  });
});
