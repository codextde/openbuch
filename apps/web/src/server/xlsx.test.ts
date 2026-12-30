import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { xlsx } from "./xlsx.ts";

describe("xlsx", () => {
  const datei = unzipSync(
    xlsx(
      "Umsätze: Bank/1",
      [
        { titel: "Tag", art: "datum", breite: 12 },
        { titel: "Betrag", art: "betrag", breite: 12 },
        { titel: "Zweck", art: "text", breite: 40 },
      ],
      [
        ["2026-01-01", -119_05, 'Müller & "Söhne" <AG>\u0001'],
        [null, 0, "=1+1"],
      ],
    ),
  );
  const blatt = strFromU8(datei["xl/worksheets/sheet1.xml"]!);

  it("schreibt Tage als Datum und Cent als Zahl", () => {
    // Excel zählt den 1.1.2026 als 46023
    expect(blatt).toContain('<c r="A2" s="2"><v>46023</v></c><c r="B2" s="1"><v>-119.05</v></c>');
    expect(blatt).toContain('<c r="B3" s="1"><v>0</v></c>');
  });
  it("maskiert Text und führt nichts als Formel aus", () => {
    expect(blatt).toContain("Müller &amp; &quot;Söhne&quot; &lt;AG&gt;</t>");
    expect(blatt).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1</t>');
    expect(blatt).not.toContain("<f>");
  });
  it("lässt im Blattnamen weg, was Excel nicht annimmt", () => {
    expect(strFromU8(datei["xl/workbook.xml"]!)).toContain('name="Umsätze  Bank 1"');
  });
});
