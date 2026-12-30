import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BEREICHE, type Bereich, isBereich, type Rechte, type Stufe } from "../../openbuch/rechte/bereiche.ts";
import { RECHT_JE_BEREICH } from "../../openbuch/rechte/einstellungen.ts";
import { angabeLesen, FESTE_ANGABEN, freigeben } from "../../openbuch/rechte/freigabe.ts";
import { BEARBEITEN, SEITEN } from "../../openbuch/rechte/seiten.ts";
import { FUNKTIONEN } from "./zuordnung.ts";

/*
 * Was eine Seite anbietet, muss der Server auch erlauben: Der Test geht von jeder Seite durch ihre Bausteine bis zu den
 * Server Functions und vergleicht deren Bereich mit dem der Seite und mit dem, was auf dem Weg gefragt wird (`useRecht`,
 * `useIstInhaber`). Er sieht nicht, um welchen Knopf die Frage steht, nur, dass der Baustein sie stellt.
 */

const src = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const functions = join(src, "server/functions");

/** Fragt nicht der Baustein selbst, sondern die Stelle, die ihn öffnet, steht sie hier; der Test sieht nach, dass sie fragt */
const GEFRAGT_BEI: readonly { durch: string; funktion: RegExp; recht: Bereich | "inhaber"; bei: string }[] = [
  { durch: "NewContactDialog", funktion: /^(contacts|company):/, recht: "kontakte", bei: "components/ContactCombobox.tsx" },
  { durch: "ArticleDialog", funktion: /^articles:/, recht: "kontakte", bei: "components/ArticleCombobox.tsx" },
  { durch: "useInvoiceEditorArticles", funktion: /^articles:/, recht: "kontakte", bei: "components/InvoiceEditorLineRow.tsx" },
  { durch: "useInvoiceEditorFinalize", funktion: /^invoice-finalize:/, recht: "festschreiben", bei: "components/InvoiceEditorActions.tsx" },
  { durch: "useVoranmeldungAktionen", funktion: /^vat:submit/, recht: "elster", bei: "components/ElsterSubmit.tsx" },
  { durch: "useDauerfristFormular", funktion: /^vat:submitVatDauerfrist/, recht: "elster", bei: "components/ElsterSubmit.tsx" },
  { durch: "AllocationPanel", funktion: /^dauerbelege:bookAndAllocate/, recht: "buchen", bei: "openbuch/rechte/umsatz-detail.ts" },
  { durch: "useAblehnen", funktion: /^dauerbelege:dismiss/, recht: "buchen", bei: "components/Abbuchungsreihe.tsx" },
  { durch: "ZuordnungVorschau", funktion: /^(belegseiten|e-rechnung:getBelegERechnung)/, recht: "belege", bei: "routes/_app/-bank-zuordnung-vorschau.tsx" },
  { durch: "ZuordnungVorschau", funktion: /^e-rechnung:getRechnungERechnung/, recht: "verkauf", bei: "routes/_app/-bank-zuordnung-vorschau.tsx" },
  // Trennen, neu verbinden und Konten wählen stehen im Menü des Kontos
  {
    durch: "BankPage",
    funktion:
      /^((bank|fints|vivid):(dis)?connect|zahlungsdienstleister:(save|remove|start)|bank-ausblenden:|bankwechsel:save|bank:(choose|update|getEnable|getBankKonten))/,
    recht: "inhaber",
    bei: "openbuch/rechte/konto-punkte.ts",
  },
];

/** Bausteine für mehrere Stellen: Was sie nur an einer anderen aufrufen, bietet die Seite nicht an */
function nurAnderswo(id: string, weg: readonly string[]): boolean {
  // Die Belegansicht fragt je Herkunft der Datei etwas anderes ab; übernommene Rechnungen liegen noch nicht in der Ablage
  if (weg.includes("quelleFuer")) return id.startsWith(weg.includes("UebernahmeAnsicht") ? "belegseiten:" : "fremdrechnung:");
  // Lieferscheine hängt nur der Entwurf einer Rechnung an, nicht die Karte der Standardanhänge
  return weg[0] === "/einstellungen" && weg.includes("InvoiceAttachments") && id.includes("DeliveryNote");
}

/** Hooks, die nur nach Rechten fragen; andere Hooks zählen für sich */
const RECHT_HOOKS = ["useKannAblegen", "useVorschauRecht", "useSiehtUmsaetze"];

interface Teil {
  code: string;
  datei: string;
}
interface Datei {
  teile: Map<string, Teil>;
  importe: Map<string, { pfad: string; name: string }>;
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const METHODE = new Map<string, string>(
  readdirSync(functions)
    .filter((datei) => datei.endsWith(".ts") && !datei.endsWith(".test.ts"))
    .flatMap((datei) =>
      [...readFileSync(join(functions, datei), "utf8").matchAll(/export const (\w+) = createServerFn\(\{ method: "(\w+)" \}\)/g)].map(
        ([, name, methode]) => [`${datei.slice(0, -3)}:${name}`, methode!] as const,
      ),
    ),
);

const dateien = new Map<string, Datei>();

/** Funktionen und Konstanten einer Datei mit ihrem Code, dazu, woher ihre Importe kommen (auch per `lazy`) */
function lies(pfad: string): Datei {
  const bekannt = dateien.get(pfad);
  if (bekannt) return bekannt;
  const code = readFileSync(pfad, "utf8");
  const datei: Datei = { teile: new Map(), importe: new Map() };
  for (const [, namen, von] of code.matchAll(/^import (?!type)\{([^}]*)\} from "(\.[^"]+)";/gm))
    for (const eintrag of namen!.split(",").map((n) => n.trim())) {
      const [name, als] = eintrag.split(" as ");
      if (name && !name.startsWith("type ")) datei.importe.set(als ?? name, { pfad: resolve(dirname(pfad), von!), name });
    }
  for (const [, als, von, name] of code.matchAll(
    /const (\w+) = lazy\(\(\) =>\s*import\("(\.[^"]+)"\)(?:\.then\([^=]*=> \(\{ default: (?:\w+\.)?(\w+) \}\)\))?/g,
  ))
    datei.importe.set(als!, { pfad: resolve(dirname(pfad), von!), name: name ?? als! });
  for (const teil of code.replace(/^import [\s\S]*?;$/gm, "").split(/\n(?=(?:export )?(?:default )?(?:async )?(?:function|const) \w)/)) {
    const name = teil.match(/^\s*(?:export )?(?:default )?(?:async )?(?:function|const) (\w+)/)?.[1];
    if (name) datei.teile.set(name, { code: teil.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""), datei: pfad });
  }
  dateien.set(pfad, datei);
  return datei;
}

/** Ein Name im Code einer Datei: dort erklärt oder aus einer eigenen Datei geholt */
function finde(name: string, datei: Datei): Teil | undefined {
  const importiert = datei.importe.get(name);
  if (!importiert) return datei.teile.get(name);
  return importiert.pfad.startsWith(src) && existsSync(importiert.pfad) ? lies(importiert.pfad).teile.get(importiert.name) : undefined;
}

/** Wonach ein Baustein fragt: „bank“, „bank:lesen“ oder „inhaber“ */
function fragen({ code, datei }: Teil): string[] {
  const direkt = [...code.matchAll(/useRecht\("([\w-]+)"(?:, "(\w+)")?/g)].map(([, bereich, stufe]) => (stufe ? `${bereich}:${stufe}` : bereich!));
  const hooks = RECHT_HOOKS.filter((hook) => code.includes(`${hook}(`)).flatMap((hook) => {
    const teil = finde(hook, lies(datei));
    return teil && teil.code !== code ? fragen(teil) : [];
  });
  return [...direkt, ...(/useIstInhaber\(|useKontoPunkte\(|konto === "inhaber"/.test(code) ? ["inhaber"] : []), ...hooks];
}

/** Ob ein Konto mit genau diesen Rechten die Funktion aufrufen darf */
function erlaubt(id: string, gefragt: Iterable<string>): boolean {
  const alle = [...gefragt];
  if (alle.includes("inhaber")) return true;
  const rechte: Rechte = {};
  for (const [bereich, stufe] of alle.map((frage) => frage.split(":")))
    if (isBereich(bereich) && rechte[bereich] !== "bearbeiten") rechte[bereich] = (stufe as Stufe | undefined) ?? BEREICHE[bereich].stufen.at(-1)!;
  return freigeben({ role: "mitarbeiter", rechte }, "inhaber", FUNKTIONEN[id], METHODE.get(id) === "GET" ? "lesen" : "bearbeiten") !== null;
}

const verstoesse = new Map<string, string>();
const benutzt = new Set<(typeof GEFRAGT_BEI)[number]>();
let geprueft = 0;

/** Geht vom Baustein in alles, was er nennt; `gefragt` ist, was die Seite verlangt und auf dem Weg gefragt wurde */
function gehe(teil: Teil, name: string, vorher: readonly string[], weg: readonly string[], gesehen: Set<string>): void {
  const datei = lies(teil.datei);
  const gefragt = [...new Set([...vorher, ...fragen(teil)])].sort();
  const durch = new Set([...weg, name].filter((stelle) => stelle === "UebernahmeAnsicht" || GEFRAGT_BEI.some((g) => g.durch === stelle)));
  const schluessel = [teil.datei, name, ...gefragt, ...durch].join("#");
  if (gesehen.has(schluessel)) return;
  gesehen.add(schluessel);
  // ElsterSubmit bekommt das Senden herein und fragt selbst nach „elster“
  const mitSenden = /<(ElsterSubmit|\w*Senden)\b/.test(teil.code) ? [...gefragt, "elster"] : gefragt;
  for (const wort of new Set(teil.code.match(/\b[A-Za-z_]\w*\b/g))) {
    if (wort === name) continue;
    const importiert = datei.importe.get(wort);
    if (importiert && dirname(importiert.pfad) === functions) pruefe(`${relative(functions, importiert.pfad).slice(0, -3)}:${importiert.name}`, mitSenden);
    else if (!importiert?.pfad.includes("/server/")) {
      const ziel = finde(wort, datei);
      if (ziel) gehe(ziel, importiert?.name ?? wort, gefragt, [...weg, name], gesehen);
    }
  }

  function pruefe(id: string, rechte: readonly string[]) {
    const angabe = FUNKTIONEN[id];
    if (!METHODE.has(id) || !angabe || (angabe !== "inhaber" && (FESTE_ANGABEN as readonly string[]).includes(angabe))) return;
    geprueft += 1;
    if (erlaubt(id, rechte) || nurAnderswo(id, [...weg, name])) return;
    const anderswo = GEFRAGT_BEI.find((g) => [...weg, name].includes(g.durch) && g.funktion.test(id) && erlaubt(id, [...rechte, g.recht]));
    if (anderswo) benutzt.add(anderswo);
    else if (!verstoesse.has(`${id} ${name}`)) verstoesse.set(`${id} ${name}`, `${[...weg, name].join(" > ")} ruft ${id} auf („${angabe}“)`);
  }
}

/** Der Block hinter `{bedingung &&` bis zur passenden Klammer */
function bloecke(code: string, bedingung: RegExp): string[] {
  return [...code.matchAll(bedingung)].map(({ index }) => {
    let tiefe = 0;
    for (let i = index; i < code.length; i++) {
      if (code[i] === "{") tiefe += 1;
      if (code[i] === "}" && --tiefe === 0) return code.slice(index, i + 1);
    }
    return code.slice(index);
  });
}

describe("Was eine Seite anbietet", () => {
  it("darf jeder, der die Seite öffnet, oder der Baustein fragt nach dem Recht", () => {
    for (const pfad of walk(join(src, "routes/_app")).filter((p) => p.endsWith(".tsx"))) {
      const adresse = readFileSync(pfad, "utf8")
        .match(/createFileRoute\("\/_app([^"]*)"\)/)?.[1]
        ?.replaceAll(/_(?=\/)/g, "")
        .replace(/(.)\/$/, "$1");
      const angabe = adresse && SEITEN[adresse];
      const route = lies(pfad).teile.get("Route");
      if (!angabe || !route || adresse === "/einstellungen") continue;
      // Ohne das Recht zum Bearbeiten nennt sich die Seite selbst eine zum Ansehen
      const dazu = BEARBEITEN[adresse] ?? [];
      for (const gruppe of angabeLesen(angabe) ?? []) gehe(route, "Route", gruppe.map(({ bereich }) => bereich as string).concat(dazu), [adresse], new Set());
    }
    expect(geprueft).toBeGreaterThan(400);
    expect([...verstoesse.values()], "Frag im Baustein nach dem Recht (openbuch/rechte/use-recht.tsx)").toEqual([]);
  });

  it("gilt auch für die Bereiche der Einstellungen", () => {
    const pfad = join(src, "routes/_app/einstellungen.tsx");
    const code = readFileSync(pfad, "utf8");
    verstoesse.clear();
    geprueft = 0;
    for (const [bereich, recht] of Object.entries(RECHT_JE_BEREICH)) {
      const [block] = bloecke(code, new RegExp(`\\{bereich === "${bereich}" &&`, "g"));
      expect(block, bereich).toBeDefined();
      const fuerAlle = bloecke(block!, /\{inhaber &&/g).reduce((rest, nurInhaber) => rest.replace(nurInhaber, ""), block!);
      gehe({ code: fuerAlle, datei: pfad }, bereich, [recht], ["/einstellungen"], new Set());
    }
    expect(geprueft).toBeGreaterThan(30);
    expect([...verstoesse.values()]).toEqual([]);
  });

  it("die Ausnahmen gibt es noch, und die genannte Stelle fragt nach dem Recht", () => {
    for (const stelle of GEFRAGT_BEI) {
      const { durch, recht, bei } = stelle;
      expect(benutzt.has(stelle), `${durch} mit „${recht}“ braucht keinen Eintrag mehr`).toBe(true);
      const code = readFileSync(join(src, bei), "utf8");
      expect(code, bei).toContain(recht === "inhaber" ? "useIstInhaber()" : `useRecht("${recht}"`);
    }
  });
});
