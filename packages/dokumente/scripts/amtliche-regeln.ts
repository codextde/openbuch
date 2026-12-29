// Holt die Prüfregeln für E-Rechnungen von CEN und KoSIT und legt sie als JSON ab, unverändert bis auf das Format.
// Aufruf: bun packages/dokumente/scripts/amtliche-regeln.ts; braucht curl und unzip
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type Element, parseXmlDocument } from "slimdom";
import type { Regelwerk, Stufen } from "../src/openbuch/amtliche-regeln.ts";

const CEN = "1.3.17";
const KOSIT = "2.6.0";
const KONFIGURATION = "2026-08-31";
const GITHUB = "https://github.com";
const cen = (syntax: string) => `${GITHUB}/ConnectingEurope/eInvoicing-EN16931/releases/download/validation-${CEN}/en16931-${syntax}-${CEN}.zip`;

const arbeit = mkdtempSync(join(tmpdir(), "openbuch-regeln-"));
const ziel = join(import.meta.dirname, "../src/openbuch/regeln");
const text = (e: Element) => (e.textContent ?? "").replace(/\s+/g, " ").trim();
const kinder = (e: Element, name: string) => e.children.filter((k) => k.localName === name);

function hole(url: string): string {
  const ordner = join(arbeit, basename(url, ".zip"));
  execFileSync("curl", ["-sSfL", "-o", `${ordner}.zip`, url]);
  execFileSync("unzip", ["-q", `${ordner}.zip`, "-d", ordner]);
  return ordner;
}

const werte = (e: Element): [string, string][] => kinder(e, "let").map((l) => [l.getAttribute("name")!, l.getAttribute("value")!.trim()]);

function regelwerk(datei: string, fassung: string): Regelwerk {
  const schema = parseXmlDocument(readFileSync(datei, "utf8")).documentElement!;
  const eingebunden = kinder(schema, "include").map(
    (i) => parseXmlDocument(readFileSync(join(dirname(datei), i.getAttribute("href")!), "utf8")).documentElement!,
  );
  const muster = [...eingebunden, ...kinder(schema, "pattern")];
  return {
    fassung,
    namen: Object.fromEntries(kinder(schema, "ns").map((n) => [n.getAttribute("prefix")!, n.getAttribute("uri")!])),
    werte: [...werte(schema), ...eingebunden.flatMap(werte)],
    muster: muster
      .map((m) => ({
        werte: eingebunden.includes(m) ? [] : werte(m),
        regeln: kinder(m, "rule").map((r) => ({
          kontext: r.getAttribute("context")!,
          werte: werte(r),
          pruefungen: r.children
            .filter((p) => p.localName === "assert" || p.localName === "report")
            .map((p) => ({
              id: p.getAttribute("id")!,
              ...(p.localName === "report" && { meldetBeiWahr: true as const }),
              stufe: p.getAttribute("flag") ?? p.getAttribute("role") ?? "fatal",
              test: p.getAttribute("test")!,
              text: text(p).replace(/^\[[^\]]*\]\s*-?\s*/, ""),
            })),
        })),
      }))
      .filter((m) => m.regeln.length > 0),
  };
}

/** Abweichende Schwere einzelner Regeln je Format, für das die KoSIT ihre eigenen Regeln anwendet (Wurzelelement und BT-24) */
function stufen(datei: string): Stufen {
  const szenarien = parseXmlDocument(readFileSync(datei, "utf8"))
    .getElementsByTagName("scenario")
    .filter((s) => /XRechnung-(CII|UBL)-validation/.test(text(s)));
  return Object.fromEntries(
    szenarien.map((s) => {
      const bedingung = text(kinder(s, "match")[0]!);
      const wurzel = /creditnote:CreditNote/.test(bedingung) ? "CreditNote" : /invoice:Invoice/.test(bedingung) ? "Invoice" : "CrossIndustryInvoice";
      const eigene = [...s.getElementsByTagName("customLevel")].flatMap((c) =>
        text(c)
          .split(" ")
          .map((id) => [id, c.getAttribute("level")!]),
      );
      return [`${wurzel} ${/'(urn:[^']+)'/.exec(bedingung)![1]}`, Object.fromEntries(eigene)];
    }),
  );
}

const schreibe = (name: string, inhalt: unknown) => writeFileSync(join(ziel, `${name}.json`), `${JSON.stringify(inhalt)}\n`);
try {
  for (const syntax of ["cii", "ubl"]) {
    const gross = syntax.toUpperCase();
    schreibe(`en16931-${syntax}`, regelwerk(join(hole(cen(syntax)), `schematron/preprocessed/EN16931-${gross}-validation-preprocessed.sch`), CEN));
    const kosit = hole(`${GITHUB}/itplr-kosit/xrechnung-schematron/releases/download/v${KOSIT}/xrechnung-3.0.2-schematron-${KOSIT}.zip`);
    schreibe(`xrechnung-${syntax}`, regelwerk(join(kosit, `schematron/${syntax}/XRechnung-${gross}-validation.sch`), KOSIT));
    rmSync(kosit, { recursive: true });
  }
  const konfiguration = `xrechnung-3.0.2-validator-configuration-${KONFIGURATION}`;
  schreibe(
    "stufen",
    stufen(join(hole(`${GITHUB}/itplr-kosit/validator-configuration-xrechnung/releases/download/v${KONFIGURATION}/${konfiguration}.zip`), "scenarios.xml")),
  );
} finally {
  rmSync(arbeit, { recursive: true, force: true });
}
