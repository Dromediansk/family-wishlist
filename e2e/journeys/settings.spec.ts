import en from "../../messages/en.json";
import sk from "../../messages/sk.json";
import { LOCALE_LABELS } from "../../src/i18n/config";
import { open } from "../fixtures/open";
import { createAccount, deleteAccount, signIn } from "../fixtures/session";
import { newRunId } from "../fixtures/stack";
import {
  createSecondGroup,
  deleteAll,
  deleteGroup,
  expect,
  test,
} from "../fixtures/world";

test("a member changes their own name in one group and not the other", async ({
  world,
}) => {
  const { page } = world.giver;
  const groupName = `E2E ${world.runId}`;
  const secondGroupId = await createSecondGroup(world, "Druhé Meno");
  try {
    await page.goto(`/g/${world.groupId}`);
    await open(
      page.getByRole("button", {
        name: sk.account.label.replace("{name}", world.giver.name),
      }),
      page.getByRole("menu"),
    );
    await page.getByRole("menuitem", { name: sk.account.settings }).click();
    await expect(page).toHaveURL(/\/settings$/);

    const rename = page.getByRole("button", {
      name: sk.settings.groups.renameIn.replace("{group}", groupName),
      exact: true,
    });
    await expect(rename).toBeVisible();
    // An ordinary member of both, so there is nothing to manage in either.
    await expect(
      page.getByRole("link", {
        name: sk.settings.groups.manageIn.replace("{group}", ""),
      }),
    ).toHaveCount(0);

    await rename.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(sk.settings.rename.label).fill("Nové Meno");
    await dialog.getByRole("button", { name: sk.settings.rename.save }).click();
    await expect(dialog).toBeHidden();

    const ownName = (name: string) =>
      page.getByText(sk.settings.groups.ownName.replace("{name}", name));
    await expect(ownName("Nové Meno")).toBeVisible();
    await expect(ownName("Druhé Meno")).toBeVisible();

    await world.owner.page.goto(`/g/${world.groupId}`);
    await expect(
      world.owner.page.getByRole("link", { name: "Nové Meno" }),
    ).toBeVisible();
  } finally {
    await deleteGroup(secondGroupId);
  }
});

test("somebody in no group creates one from Settings", async ({ browser }) => {
  const runId = newRunId();
  const founder = await createAccount(runId, "founder", "Zora Zakladateľka");
  const { context, page } = await signIn(browser, founder);
  let groupId: string | undefined;
  try {
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: sk.settings.title, level: 1 }),
    ).toBeVisible();

    const dialog = page.getByRole("dialog");
    await open(
      page.getByRole("button", { name: sk.groups.create.action }),
      dialog,
    );
    await dialog
      .getByLabel(sk.groups.create.nameLabel)
      .fill(`E2E founded ${runId}`);
    await dialog.getByRole("button", { name: sk.groups.create.action }).click();

    await expect(page).toHaveURL(/\/g\/[^/]+$/);
    groupId = new URL(page.url()).pathname.split("/")[2];
    await expect(
      page.getByRole("heading", { name: `E2E founded ${runId}` }),
    ).toBeVisible();
  } finally {
    // The group by hand: it outlives the account that made it.
    const founded = groupId;
    await deleteAll([
      ...(founded ? [() => deleteGroup(founded)] : []),
      () => context.close(),
      () => deleteAccount(founder),
    ]);
  }
});

test("the language is chosen in Settings", async ({ world }) => {
  const { page } = world.giver;
  await page.goto("/settings");
  // Groups is the one section that grows, so it must not push the rest down.
  const sections = page.getByRole("heading", { level: 2 });
  await expect(sections.first()).toHaveText(sk.settings.language.title);
  await expect(sections.last()).toHaveText(sk.settings.groups.title);

  await page.getByRole("button", { name: LOCALE_LABELS.en }).click();

  await expect(
    page.getByRole("heading", { name: en.settings.title, level: 1 }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("button", { name: LOCALE_LABELS.en }),
  ).toHaveAttribute("aria-pressed", "true");
});
