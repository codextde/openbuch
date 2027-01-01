import { expect, it } from "vitest";
import { glaeubigerKennung } from "./glaeubiger.ts";

it.each([
  ["DE98ZZZ09999999999", "", "DE98ZZZ09999999999"],
  ["de98 abc0 9999 9999 99", "", "DE98ZZZ09999999999"],
  ["AT61ZZZ01234567890", "", "AT61ZZZ01234567890"],
  [undefined, "CRED+DE98ABC09999999999 MREF+M-1 Rechnung R-77", "DE98ZZZ09999999999"],
  ["NOTPROVIDED", "Gläubiger-ID: DE98ZZZ09999999999", "DE98ZZZ09999999999"],
  [undefined, "Rechnung DE123456789 vom 01.09.", null],
  [undefined, "", null],
])("%s, „%s“: %s", (feld, zweck, erwartet) => {
  expect(glaeubigerKennung(feld, zweck)).toBe(erwartet);
});
