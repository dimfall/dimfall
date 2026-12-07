import { expect, test } from "vitest";
import { PRODUCT_NAME } from "./index.ts";

test("product name is defined once", () => {
  expect(PRODUCT_NAME).toBe("Dimfall");
});
