import { configure } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// Node's fetch needs absolute URLs; the app uses relative ones.
const nodeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  if (typeof input === "string" && input.startsWith("/")) input = `${location.origin}${input}`;
  else if (input instanceof Request && input.url.startsWith("/"))
    input = new Request(`${location.origin}${input.url}`, input);
  return nodeFetch(input, init);
};

// findBy… waits up to 3 s, not 1 s: under a full parallel run a screen can take a moment.
configure({ asyncUtilTimeout: 3000 });
