import { expect, test } from "vitest";
import { codeAusLink } from "./einrichtungslink.ts";

test.each([
  ["#code=abc123", "abc123"],
  ["#code=%20abc%20", "abc"],
  ["#konto-anlegen", ""],
  ["", ""],
])("%s", (hash, code) => {
  expect(codeAusLink(hash)).toBe(code);
});
