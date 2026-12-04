import { addSite, apply, expect, signIn, test } from "./fixtures";
import { servedCertificate } from "./stack";

test.describe.configure({ mode: "serial" });

test("a self-signed domain gets its certificate at the apply, and HAProxy serves it", async ({ page, stack }) => {
  await signIn(page, stack);
  await page.goto("/domains");
  await page.getByRole("link", { name: "Add domain" }).first().click();
  await page.getByLabel("Domain", { exact: true }).fill("example.net");
  await page.getByRole("radio", { name: /Self-signed/ }).click();
  await expect(page.getByRole("switch", { name: "One wildcard certificate for *.example.net" })).toBeChecked();
  await page.getByRole("button", { name: "Stage change" }).click();

  const card = page.getByRole("region", { name: "example.net" });
  await expect(card.getByText("staged")).toBeVisible();
  await expect(card.getByText("Issued after the next apply")).toBeVisible();
  await apply(page);
  const certificate = card.getByRole("list", { name: "Certificates of example.net" }).getByRole("listitem");
  await expect(certificate).toContainText("example.net, *.example.net", { timeout: 30_000 });
  await expect(certificate).toContainText("days left");
  const served = await servedCertificate(stack, "app.example.net");
  expect(served.names).toContain("DNS:*.example.net");

  // Renew makes a new certificate, and HAProxy serves it without an apply.
  await certificate.getByRole("button", { name: "Renew example.net" }).click();
  await expect.poll(async () => (await servedCertificate(stack, "app.example.net")).fingerprint, { timeout: 30_000 }).not.toBe(served.fingerprint);
  await expect(certificate).toContainText("days left");
});

test("an OVH domain's keys show on the credentials card only as set, and Replace keeps the endpoint", async ({ page, stack }) => {
  await signIn(page, stack);
  await page.goto("/domains");
  await page.getByRole("link", { name: "Add domain" }).first().click();
  await page.getByLabel("Domain", { exact: true }).fill("example.org");
  await page.getByRole("radio", { name: /another DNS provider/ }).click();
  await page.getByText("Find your provider").click();
  await page.keyboard.type("OVH");
  await page.getByRole("option", { name: "OVH" }).click();
  await page.getByLabel("OVH_APPLICATION_KEY").fill("ovh-example-app-key");
  await page.getByLabel("OVH_APPLICATION_SECRET").fill("an-example-secret-key");
  await page.getByLabel("OVH_ENDPOINT").fill("ovh-eu");
  await page.getByRole("button", { name: "Stage change" }).click();
  await expect(page).toHaveURL(/\/domains$/);

  const card = page.getByRole("region", { name: "DNS credentials" });
  const row = card.getByRole("listitem").filter({ hasText: "OVH" });
  await expect(row).toContainText("OVH_APPLICATION_SECRET set");
  await expect(row).toContainText("OVH_ENDPOINT ovh-eu");
  await expect(row).toContainText("Used by example.org");
  await expect(card.getByRole("button", { name: /^Delete / })).toHaveCount(0);
  await expect(page.getByText("an-example-secret-key")).toHaveCount(0);
  await expect(page.getByText("ovh-example-app-key")).toHaveCount(0);

  // Replace one secret: the others and the endpoint stay, and nothing secret comes back.
  await row.getByRole("button", { name: /^Replace / }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("OVH_ENDPOINT")).toHaveValue("ovh-eu");
  await dialog.getByLabel("OVH_APPLICATION_SECRET").fill("a-replaced-secret-key");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText("OVH_ENDPOINT ovh-eu");
  await expect(row).toContainText("OVH_APPLICATION_KEY set");
  await expect(page.getByText("a-replaced-secret-key")).toHaveCount(0);
});

test("a domain with sites cannot be removed until they go, and one without is removed at the apply", async ({ page, stack }) => {
  await signIn(page, stack);
  await addSite(page, stack, "app.example.net");
  await apply(page);

  await page.goto("/domains");
  const remove = async (zone: string) => {
    await page.getByRole("button", { name: `Actions for ${zone}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
  };
  await remove("example.net");
  await expect(page.getByRole("dialog")).toContainText("One site uses it");
  await expect(page.getByRole("button", { name: "Remove domain" })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep it" }).click();

  await remove("example.org");
  await page.getByRole("button", { name: "Remove domain" }).click();
  await apply(page);
  await expect(page.getByRole("region", { name: "example.org" })).toHaveCount(0);

  // Its OVH keys are unused now, so they can be deleted.
  const row = page.getByRole("region", { name: "DNS credentials" }).getByRole("listitem").filter({ hasText: "OVH" });
  await expect(row).toContainText("Not used");
  await row.getByRole("button", { name: /^Delete / }).click();
  await page.getByRole("button", { name: "Delete credentials" }).click();
  await expect(row).toHaveCount(0);
});
