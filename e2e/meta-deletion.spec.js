// Meta's data deletion callback and status page are real routes in the app, reachable without signing in,
// and turn away anything that isn't a signed request or a well-formed confirmation code.
import { expect, test } from "./fixtures.js";

test.use({ signedIn: false });

test("the Meta deletion callback refuses unsigned requests, and the status page refuses bad codes", async ({ request }) => {
  const unsigned = await request.post("/api/public-routes/meta/deletion", { form: { signed_request: "abc.def" } });
  expect(unsigned.status()).toBe(401);
  expect(await unsigned.text()).not.toContain("abc.def");
  expect((await request.post("/api/public-routes/meta/deletion", { form: {} })).status()).toBe(401);
  expect((await request.get("/api/public-routes/meta/deletion-status/not-a-code")).status()).toBe(401);
  expect((await request.get("/api/public-routes/meta/deletion-status/OOOOOOOOOOOOOOOOOOOO")).status()).toBe(401);
});
