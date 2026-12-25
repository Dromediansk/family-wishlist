"use client";

import Link from "next/link";
import { LogOutIcon, SettingsIcon, ShoppingBagIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { signOut } from "@/app/actions/auth";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { turnPushOff } from "@/lib/push-client";
import { cn, initial } from "@/lib/utils";
import type { GroupRef } from "@/lib/types";

/** Links the menu item to the form below it, which lives outside the menu. */
const SIGN_OUT_FORM = "sign-out";

/**
 * PRIVACY-RULE: signing out forgets this browser's push subscription first,
 * so whoever signs in on this device next is not told about the previous
 * account — or, worse, about reservations of their own wishes.
 * `turnPushOff` never throws, so it cannot keep anybody signed in.
 * docs/decisions/push-notifications.md
 */
async function signOutHere() {
  await turnPushOff();
  await signOut();
}

/**
 * Takes a name and the viewer's own groups — never a member row and never
 * anything wish-shaped.
 *
 * Every entry here is account-level, and deliberately so: this menu is reached
 * from screens that belong to no one group, so it must not ask which group is
 * current. Managing one is per group, and is offered where a group is named:
 * on its own title, and on its row in Settings. What a person sets for themselves is one entry, `/settings`, and
 * an account in no group gets it too. What the viewer is buying spans every
 * group, so that entry needs only a group somewhere — an account with none has
 * nothing to reserve.
 * docs/decisions/ui-patterns.md#the-group-title-is-the-switcher
 */
export function AccountMenu({
  name,
  groups,
}: {
  name: string;
  groups: readonly GroupRef[];
}) {
  const t = useTranslations("account");
  return (
    <>
      {/*
       * Outside the menu on purpose: Radix unmounts menu content on select, so a
       * form in there would be torn down mid-submit.
       */}
      <form action={signOutHere} id={SIGN_OUT_FORM} className="hidden" />

      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            buttonVariants({ variant: "secondary", size: "icon" }),
            "rounded-full border text-lg font-semibold",
          )}
          aria-label={t("label", { name })}
        >
          {initial(name)}
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end">
          <DropdownMenuLabel className="truncate">{name}</DropdownMenuLabel>
          <DropdownMenuSeparator />

          {groups.length > 0 ? (
            <DropdownMenuItem asChild>
              <Link href="/buying">
                <ShoppingBagIcon />
                {t("buying")}
              </Link>
            </DropdownMenuItem>
          ) : null}

          <DropdownMenuItem asChild>
            <Link href="/settings">
              <SettingsIcon />
              {t("settings")}
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild>
            <button type="submit" form={SIGN_OUT_FORM}>
              <LogOutIcon />
              {t("signOut")}
            </button>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
