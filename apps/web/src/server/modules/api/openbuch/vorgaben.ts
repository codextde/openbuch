import { z } from "zod";

/*
 * Vorgaben (`default`) in einem PATCH: Für ein Feld, das der Aufruf nicht nennt, setzt Zod sie ein, und ein aus der
 * OpenAPI-Beschreibung erzeugter Client schickt sie mit. Beides setzte einen gespeicherten Wert still zurück.
 */

function ohneVorgabe(feld: z.ZodType): z.ZodType {
  const mitText = (neu: z.ZodType) => (feld.description ? neu.describe(feld.description) : neu);
  if (feld instanceof z.ZodDefault || feld instanceof z.ZodPrefault) return mitText(ohneVorgabe(feld.unwrap() as z.ZodType));
  if (!(feld instanceof z.ZodOptional || feld instanceof z.ZodNullable)) return feld;
  const vorher = feld.unwrap() as z.ZodType;
  const innen = ohneVorgabe(vorher);
  if (innen === vorher) return feld;
  return mitText(feld instanceof z.ZodOptional ? innen.optional() : innen.nullable());
}

/** Dieselben Felder ohne ihre Vorgaben: Was fehlt, bleibt undefined */
export const ohneVorgaben = <T extends Record<string, z.ZodType>>(shape: T): T =>
  Object.fromEntries(Object.entries(shape).map(([name, feld]) => [name, ohneVorgabe(feld)])) as T;

type JsonSchema = Record<string, unknown>;
const istObjekt = (value: unknown): value is JsonSchema => typeof value === "object" && value !== null && !Array.isArray(value);

/** Vorgaben eines JSON-Schemas in Worten statt als `default`, in jeder Tiefe */
function inWorten(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inWorten);
  if (!istObjekt(value)) return value;
  // Unter properties stehen Felder, darunter könnte eines `default` heißen
  const felder = Object.fromEntries(
    Object.entries(value).map(([name, wert]) => [
      name,
      name === "properties" && istObjekt(wert) ? Object.fromEntries(Object.entries(wert).map(([k, w]) => [k, inWorten(w)])) : inWorten(wert),
    ]),
  );
  if (!("default" in felder)) return felder;
  const { default: vorgabe, description, ...rest } = felder;
  return { ...rest, description: [description, `Fehlt = ${JSON.stringify(vorgabe)}`].filter(Boolean).join(". ") };
}

/** Namen aller Schemas, auf die ein Schema verweist, auch über andere */
function verweise(schemas: Record<string, JsonSchema>, name: string, bisher = new Set<string>()): Set<string> {
  if (bisher.has(name) || !schemas[name]) return bisher;
  bisher.add(name);
  for (const [, ziel] of JSON.stringify(schemas[name]).matchAll(/"#\/components\/schemas\/(\w+)"/g)) verweise(schemas, ziel!, bisher);
  return bisher;
}

/** Schemas der Bodys mit `default` nur dort, wo kein PATCH hinführt; Positionen teilen sich Anlegen und Ändern */
export function patchOhneDefault(schemas: Record<string, JsonSchema>, patchBodys: readonly string[]): Record<string, JsonSchema> {
  const betroffen = new Set(patchBodys.flatMap((name) => [...verweise(schemas, name)]));
  return Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, betroffen.has(name) ? (inWorten(schema) as JsonSchema) : schema]));
}
