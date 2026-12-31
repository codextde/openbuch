import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { umfasst } from "./umfang.ts";
import { steuerberatungSieht, vertriebSieht } from "../../lib/rollen.ts";
import { BEREICH_LISTE, BEREICHE, moeglicheBereiche, type Rechte, rechteLesen, reicht, VORLAGEN, VORLAGEN_STEUERBERATUNG, vorlagenName } from "./bereiche.ts";
import { angabeLesen, FESTE_ANGABEN, freigeben } from "./freigabe.ts";
import { gruppenrechteLesen, rechteAusGruppen } from "./gruppen.ts";
import { bereichDerSeite, SEITEN, seitenAnsicht, startseiteFuer } from "./seiten.ts";

describe("Rechte", () => {
  it("wer bearbeitet, liest auch; wer liest, bearbeitet nicht", () => {
    expect(reicht({ bank: "bearbeiten" }, "bank", "lesen")).toBe(true);
    expect(reicht({ bank: "lesen" }, "bank", "bearbeiten")).toBe(false);
    expect(reicht({}, "bank", "lesen")).toBe(false);
  });

  it("lässt nur Bereiche und Stufen durch, die es für die Rolle gibt", () => {
    expect(rechteLesen("mitarbeiter", { bank: "bearbeiten", festschreiben: "lesen", exporte: "bearbeiten", quatsch: "lesen", lohn: "alles" })).toEqual({
      bank: "bearbeiten",
    });
    expect(rechteLesen("steuerberatung", { zugaenge: "bearbeiten", einstellungen: "lesen", zahlungen: "bearbeiten", lohn: "lesen" })).toEqual({
      lohn: "lesen",
    });
    expect(rechteLesen("vertrieb", { bank: "lesen" })).toEqual({});
    expect(rechteLesen("inhaber", { bank: "lesen" })).toEqual({});
  });

  it("die Steuerberatung bekommt nie Einstellungen, Zugänge, Zahlungen oder das Versenden von Rechnungen", () => {
    const moeglich = moeglicheBereiche("steuerberatung");
    for (const nie of ["einstellungen", "zugaenge", "zahlungen", "verkauf", "festschreiben"] as const) expect(moeglich).not.toContain(nie);
  });

  it("die Steuerberatung einladen kann nur, wer auch den Austausch hat, den sie immer bekommt", () => {
    const liest: Rechte = { belege: "lesen", verkauf: "lesen", buchhaltung: "lesen", exporte: "lesen", zugaenge: "bearbeiten" };
    expect(umfasst(liest, "steuerberatung", {})).toBe(false);
    expect(umfasst({ ...liest, austausch: "lesen" }, "steuerberatung", {})).toBe(false);
    expect(umfasst({ ...liest, austausch: "bearbeiten" }, "steuerberatung", {})).toBe(true);
    expect(umfasst({ ...liest, austausch: "bearbeiten" }, "steuerberatung", { bank: "lesen" })).toBe(false);
  });

  it("Aufgaben sieht, wer irgendwo bearbeitet, Benachrichtigungen jeder Mitarbeiter, die Steuerberatung und „vertrieb“ keines von beiden", () => {
    const alles: Rechte = Object.fromEntries(BEREICH_LISTE.map((bereich) => [bereich, BEREICHE[bereich].stufen.at(-1)]));
    const sieht = (role: "mitarbeiter" | "steuerberatung" | "vertrieb", rechte: Rechte) =>
      ["/aufgaben", "/benachrichtigungen"].filter((seite) => seitenAnsicht({ role, rechte }, seite) !== null);
    expect(sieht("mitarbeiter", { lohn: "bearbeiten" })).toEqual(["/aufgaben", "/benachrichtigungen"]);
    expect(sieht("mitarbeiter", { verkauf: "lesen", exporte: "lesen" })).toEqual(["/benachrichtigungen"]);
    expect(sieht("steuerberatung", alles)).toEqual([]);
    expect(sieht("vertrieb", {})).toEqual([]);
  });

  it("jede Vorlage besteht nur aus gültigen Rechten; Lohn sieht nur, wer die Vorlage Lohn hat", () => {
    for (const v of VORLAGEN) expect(rechteLesen("mitarbeiter", v.rechte), v.key).toEqual(v.rechte);
    for (const v of VORLAGEN_STEUERBERATUNG) expect(rechteLesen("steuerberatung", v.rechte), v.key).toEqual(v.rechte);
    expect([...VORLAGEN, ...VORLAGEN_STEUERBERATUNG].filter((v) => v.rechte.lohn).map((v) => v.key)).toEqual(["lohn"]);
    expect(Object.values(VORLAGEN.find((v) => v.key === "lesen")!.rechte)).not.toContain("bearbeiten");
    expect(vorlagenName("mitarbeiter", { belege: "bearbeiten" })).toBe("Belege einreichen");
    expect(vorlagenName("mitarbeiter", { belege: "lesen" })).toBe("Eigene Rechte");
  });
});

describe("freigeben", () => {
  const mitarbeiter = (rechte: Parameters<typeof reicht>[0]) => ({ role: "mitarbeiter" as const, rechte });

  it("eine Funktion ohne Bereich bleibt beim Inhaber", () => {
    const alles = Object.fromEntries(BEREICH_LISTE.map((b) => [b, "bearbeiten"]));
    expect(freigeben(mitarbeiter(alles), "inhaber", undefined, "lesen")).toBeNull();
    expect(freigeben(mitarbeiter(alles), "inhaber", "inhaber", "lesen")).toBeNull();
    expect(freigeben(mitarbeiter(alles), "inhaber", "tippfehler", "lesen")).toBeNull();
    expect(freigeben({ role: "inhaber" }, "inhaber", undefined, "bearbeiten")).toEqual({ ansicht: "inhaber", nurLesen: false });
  });

  it("die alten Rollen behalten genau ihren Zugriff", () => {
    expect(freigeben({ role: "steuerberatung" }, "lesen", "buchhaltung", "lesen")).toEqual({ ansicht: "steuerberatung", nurLesen: true });
    expect(freigeben({ role: "steuerberatung" }, "verkauf-lesen", "verkauf", "lesen")).toEqual({ ansicht: "steuerberatung", nurLesen: true });
    expect(freigeben({ role: "steuerberatung" }, "inhaber", "bank", "lesen")).toBeNull();
    expect(freigeben({ role: "vertrieb" }, "verkauf", "verkauf", "bearbeiten")).toEqual({ ansicht: "vertrieb", nurLesen: false });
    expect(freigeben({ role: "vertrieb" }, "lesen", "belege", "lesen")).toBeNull();
    // Rechte an einer Rolle, die keine haben kann, kommen gar nicht erst aus der Datenbank (rechteLesen)
  });

  it("Bearbeiten zeigt die Ansicht des Inhabers, Lesen läuft im Nur-Lesen-Rahmen", () => {
    expect(freigeben(mitarbeiter({ bank: "bearbeiten" }), "inhaber", "bank", "bearbeiten")).toEqual({ ansicht: "inhaber", nurLesen: false });
    expect(freigeben(mitarbeiter({ bank: "lesen" }), "inhaber", "bank", "lesen")).toEqual({ ansicht: "inhaber", nurLesen: true });
    expect(freigeben(mitarbeiter({ bank: "lesen" }), "inhaber", "bank", "bearbeiten")).toBeNull();
    expect(freigeben(mitarbeiter({ belege: "lesen" }), "lesen", "belege", "lesen")).toEqual({ ansicht: "steuerberatung", nurLesen: true });
    expect(freigeben(mitarbeiter({ belege: "lesen" }), "inhaber", "belege:lesen", "bearbeiten")).toEqual({ ansicht: "inhaber", nurLesen: true });
  });

  it("von mehreren Bereichen reicht einer, mit + braucht es alle", () => {
    expect(freigeben(mitarbeiter({ kasse: "bearbeiten" }), "inhaber", "bank kasse", "bearbeiten")).not.toBeNull();
    expect(freigeben(mitarbeiter({ steuern: "bearbeiten" }), "inhaber", "steuern+elster", "bearbeiten")).toBeNull();
    expect(freigeben(mitarbeiter({ elster: "bearbeiten" }), "inhaber", "steuern+elster", "bearbeiten")).toBeNull();
    expect(freigeben(mitarbeiter({ steuern: "bearbeiten", elster: "bearbeiten" }), "inhaber", "steuern+elster", "bearbeiten")).not.toBeNull();
  });

  it("Hilfsdaten liest jeder mit einem Recht, das eigene Konto verwaltet jeder", () => {
    expect(freigeben(mitarbeiter({ kasse: "lesen" }), "inhaber", "alle-rechte", "lesen")).toEqual({ ansicht: "inhaber", nurLesen: true });
    expect(freigeben(mitarbeiter({ kasse: "bearbeiten" }), "inhaber", "alle-rechte", "bearbeiten")).toBeNull();
    expect(freigeben(mitarbeiter({}), "inhaber", "alle-rechte", "lesen")).toBeNull();
    expect(freigeben({ role: "vertrieb" }, "inhaber", "konto", "bearbeiten")).toEqual({ ansicht: "vertrieb", nurLesen: false });
  });
});

describe("Seiten", () => {
  const routen = fileURLToPath(new URL("../../routes/_app", import.meta.url));
  const dateien = readdirSync(routen, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !/(^|\/)-/.test(f.replaceAll("\\", "/")));
  // Aus dem Dateinamen von TanStack Router die Adresse: „.“ trennt wie „/“, ein „_“ am Ende löst nur das Layout
  const seiten = dateien.map(
    (f) =>
      `/${f
        .replaceAll("\\", "/")
        .replace(/\.tsx$/, "")
        .split(/[/.]/)
        .map((teil) => teil.replace(/_$/, ""))
        .filter((teil) => teil !== "index")
        .join("/")}`,
  );

  it("jede Seite hat eine Zeile in SEITEN und keine Zeile zeigt ins Leere", () => {
    expect(Object.keys(SEITEN).sort()).toEqual([...new Set(seiten)].sort());
    for (const [seite, angabe] of Object.entries(SEITEN))
      expect((FESTE_ANGABEN as readonly string[]).includes(angabe) || angabeLesen(angabe) !== null, `${seite}: ${angabe}`).toBe(true);
  });

  it("feste Teile gehen vor Platzhaltern", () => {
    expect(bereichDerSeite("/rechnungen/neu")).toBe("verkauf:bearbeiten");
    expect(bereichDerSeite("/rechnungen/0b8f6a52-6d3e-4d43-9a43-3b0c5d1e2f10")).toBe("verkauf");
    expect(bereichDerSeite("/gibt/es/nicht")).toBeUndefined();
  });

  it("ohne einzelne Rechte sehen Steuerberatung und „vertrieb“ genau ihre bisherigen Seiten", () => {
    for (const seite of Object.keys(SEITEN)) {
      const pfad = seite.replace(/\$konto/, "1400").replaceAll(/\$\w+/g, "0b8f6a52-6d3e-4d43-9a43-3b0c5d1e2f10");
      // Neu sind nur „Mein Zugang“ und „Am Handy“ mit dem eigenen Konto und die Fragen
      if (seite !== "/zugang" && seite !== "/handy" && seite !== "/austausch")
        expect(seitenAnsicht({ role: "steuerberatung", rechte: {} }, pfad) !== null, pfad).toBe(steuerberatungSieht(pfad));
      expect(seitenAnsicht({ role: "vertrieb", rechte: {} }, pfad) !== null, pfad).toBe(vertriebSieht(pfad));
    }
  });

  it("die Startseite ist die erste, die der Zugang öffnen darf", () => {
    expect(startseiteFuer({ role: "inhaber" })).toBe("/");
    expect(startseiteFuer({ role: "steuerberatung", rechte: { bank: "bearbeiten" } })).toBe("/steuerberatung");
    expect(startseiteFuer({ role: "mitarbeiter", rechte: { lohn: "bearbeiten" } })).toBe("/lohn");
    expect(startseiteFuer({ role: "mitarbeiter", rechte: { zugaenge: "bearbeiten" } })).toBe("/einstellungen");
    expect(startseiteFuer({ role: "mitarbeiter", rechte: {} })).toBe("/zugang");
    // Wer nur die eigenen Abrechnungen sieht, landet dort; mit Rechten bleibt es bei der Arbeit
    expect(startseiteFuer({ role: "mitarbeiter", rechte: {}, unterlagen: true })).toBe("/meine-unterlagen");
    expect(startseiteFuer({ role: "mitarbeiter", rechte: { belege: "bearbeiten" }, unterlagen: true })).toBe("/belege");
    expect(seitenAnsicht({ role: "vertrieb", unterlagen: true }, "/meine-unterlagen")).not.toBeNull();
    for (const { rechte, key } of VORLAGEN)
      expect(seitenAnsicht({ role: "mitarbeiter", rechte }, startseiteFuer({ role: "mitarbeiter", rechte })), key).not.toBeNull();
  });

  it("wer keine Belege buchen darf, sieht die Belege trotzdem mit seiner Ansicht", () => {
    expect(seitenAnsicht({ role: "mitarbeiter", rechte: { belege: "bearbeiten" } }, "/belege")).toEqual({ ansicht: "inhaber", nurLesen: false });
    expect(seitenAnsicht({ role: "mitarbeiter", rechte: { belege: "lesen" } }, "/belege")).toEqual({ ansicht: "steuerberatung", nurLesen: true });
    expect(seitenAnsicht({ role: "mitarbeiter", rechte: { belege: "bearbeiten" } }, "/lohn")).toBeNull();
  });

  it("eine Vorlage, die ein zweites Recht bearbeitet, nennt sich ohne dieses eine Seite zum Ansehen", () => {
    const id = "0b8f6a52-6d3e-4d43-9a43-3b0c5d1e2f10";
    for (const [seite, liest, bearbeitet] of [
      [`/dauerbelege/${id}`, "belege", "buchen"],
      [`/rechnungen/wiederkehrend/${id}`, "verkauf", "festschreiben"],
    ] as const) {
      expect(seitenAnsicht({ role: "mitarbeiter", rechte: { [liest]: "bearbeiten" } }, seite)).toEqual({ ansicht: "inhaber", nurLesen: true });
      expect(seitenAnsicht({ role: "mitarbeiter", rechte: { [liest]: "bearbeiten", [bearbeitet]: "bearbeiten" } }, seite)?.nurLesen).toBe(false);
      expect(seitenAnsicht({ role: "inhaber" }, seite)?.nurLesen).toBe(false);
    }
  });
});

describe("SSO-Gruppen", () => {
  it("liest Gruppe=Vorlage und lehnt Unbekanntes ab", () => {
    expect(gruppenrechteLesen(undefined)).toEqual([]);
    expect(gruppenrechteLesen("cn=buero,ou=firma")).toBeNull();
    expect(gruppenrechteLesen("firma-belege=belege, cn=x=lohn")).toEqual([
      { gruppe: "firma-belege", rechte: { belege: "bearbeiten" } },
      { gruppe: "cn=x", rechte: { lohn: "bearbeiten" } },
    ]);
    expect(gruppenrechteLesen("firma=alles")).toBeNull();
  });

  it("mehrere Gruppen zählen zusammen, die höhere Stufe gewinnt", () => {
    const gruppen = gruppenrechteLesen("a=lesen,b=belege,c=lohn");
    expect(rechteAusGruppen(gruppen, ["fremd"])).toBeNull();
    expect(rechteAusGruppen(gruppen, ["a", "b"])).toMatchObject({ belege: "bearbeiten", bank: "lesen" });
    expect(rechteAusGruppen(gruppen, ["c"])).toEqual({ lohn: "bearbeiten" });
  });

  it("jeder Bereich hat Name, Hinweis und mindestens eine Stufe", () => {
    for (const bereich of BEREICH_LISTE) expect(BEREICHE[bereich].stufen.length, bereich).toBeGreaterThan(0);
  });
});
