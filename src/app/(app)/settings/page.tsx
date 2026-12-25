import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeftIcon, UsersIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { CreateGroupDialog } from "@/components/create-group-dialog";
import { LanguageSection } from "@/components/language-section";
import { NotificationsSection } from "@/components/notifications-section";
import { RenameSelfDialog } from "@/components/rename-self-dialog";
import { SetupRequired } from "@/components/setup-required";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getErrorText } from "@/i18n/errors";
import { getAccess } from "@/lib/data/access";
import { countGroupsCreatedBy } from "@/lib/data/groups";
import { MAX_GROUPS_PER_ACCOUNT } from "@/lib/groups";
import { SIGNED_OUT_HOME } from "@/lib/routes";
import { settingsGroups } from "@/lib/settings";
import { isConfigured } from "@/lib/supabase";
import type { Viewer } from "@/lib/types";

/**
 * Everything a person sets for themselves. Serves an account in no group too —
 * it still has a language, and creating a group is offered right here.
 * docs/decisions/ui-patterns.md#settings
 */
export default async function SettingsPage() {
  if (!isConfigured()) return <SetupRequired />;

  const access = await getAccess();
  if (access.kind === "anonymous") redirect(SIGNED_OUT_HOME);

  const t = await getTranslations("settings");

  return (
    <div className="space-y-8">
      <div>
        <Button variant="ghost" size="sm" asChild className="-ml-4">
          <Link href="/">
            <ArrowLeftIcon />
            {t("back")}
          </Link>
        </Button>
      </div>

      <h1 className="text-2xl font-semibold text-balance">{t("title")}</h1>

      {/* Groups last: it is the only one that grows with the account. */}
      <LanguageSection />
      <NotificationsSection />
      <GroupsSection viewer={access.viewer} />
    </div>
  );
}

async function GroupsSection({ viewer }: { viewer: Viewer }) {
  const [created, t, text] = await Promise.all([
    countGroupsCreatedBy(viewer),
    getTranslations("settings.groups"),
    getErrorText(),
  ]);
  const groups = settingsGroups(viewer);
  const canCreate = created < MAX_GROUPS_PER_ACCOUNT;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-balance">{t("title")}</h2>
        {canCreate ? <CreateGroupDialog className="w-auto" /> : null}
      </div>

      {canCreate ? null : (
        <p className="text-muted-foreground max-w-[62ch]">
          {text("groupCap", { count: MAX_GROUPS_PER_ACCOUNT })}
        </p>
      )}

      {groups.length > 0 ? (
        <Card className="gap-0 py-2">
          <ul className="divide-y">
            {groups.map((group) => (
              <li
                key={group.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    href={`/g/${group.id}`}
                    className="text-lg font-medium break-words underline-offset-4 hover:underline"
                  >
                    {group.name}
                  </Link>
                  <p className="text-muted-foreground break-words">
                    {t("ownName", { name: group.ownName })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <RenameSelfDialog
                    groupId={group.id}
                    groupName={group.name}
                    name={group.ownName}
                  />
                  {group.canManage ? (
                    <Button variant="outline" size="sm" asChild>
                      <Link
                        href={`/g/${group.id}/family`}
                        aria-label={t("manageIn", { group: group.name })}
                      >
                        <UsersIcon />
                        {t("manage")}
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}
