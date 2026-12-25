"use client";

import Link from "next/link";
import { startTransition, useState } from "react";
import {
  BellIcon,
  GiftIcon,
  PackageCheckIcon,
  StarIcon,
  UserRoundPlusIcon,
  UsersRoundIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { markActivitySeen } from "@/app/actions/activity";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { activityHref, activityKey } from "@/lib/activity";
import type { ActivityItem } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * What happened while the viewer was away. Every row is a label, a title and a
 * muted line of names — never a sentence, because Slovak past tense agrees with
 * gender and its prepositions govern case, and a name read from a column can be
 * neither inflected nor gendered.
 * docs/superpowers/specs/2026-09-16-activity-feed-design.md
 */

/** Past this the badge stops counting and starts meaning "a lot". */
const BADGE_MAX = 9;

/** What the news is about. Never a bare plus: in a circle it reads as "add". */
const KIND_ICON: Record<ActivityItem["kind"], LucideIcon> = {
  "wish-added": StarIcon,
  "wish-claimed": GiftIcon,
  "wish-fulfilled": PackageCheckIcon,
  "member-joined": UserRoundPlusIcon,
};

function ActivityRow({ item, isNew }: { item: ActivityItem; isNew: boolean }) {
  const t = useTranslations("activity");
  const href = activityHref(item);

  switch (item.kind) {
    case "wish-added":
      return (
        <Row
          href={href}
          icon={KIND_ICON[item.kind]}
          label={t("wishAdded")}
          title={item.title}
          detail={item.owner.name}
          groupNames={[item.group.name]}
          isNew={isNew}
        />
      );

    case "wish-claimed":
      return (
        <Row
          href={href}
          icon={KIND_ICON[item.kind]}
          label={t("wishClaimed")}
          title={item.title}
          detail={
            item.claimer
              ? t("wishClaimedDetail", {
                  owner: item.owner.name,
                  claimer: item.claimer.name,
                })
              : t("wishClaimedDetailHidden", { owner: item.owner.name })
          }
          groupNames={[item.group.name]}
          isNew={isNew}
        />
      );

    case "wish-fulfilled":
      return (
        <Row
          href={href}
          icon={KIND_ICON[item.kind]}
          label={t("wishFulfilled")}
          title={item.title}
          detail={t("wishFulfilledDetail", {
            giver: item.giverName,
            owner: item.ownerName,
          })}
          groupNames={item.groupNames}
          isNew={isNew}
        />
      );

    case "member-joined":
      return (
        <Row
          href={href}
          icon={KIND_ICON[item.kind]}
          label={t("memberJoined")}
          title={item.member.name}
          groupNames={[item.group.name]}
          isNew={isNew}
        />
      );
  }
}

function Row({
  href,
  icon: Icon,
  label,
  title,
  detail,
  groupNames,
  isNew,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  title: string;
  /** Absent where the title already carries the only name — a new member. */
  detail?: string;
  groupNames: readonly string[];
  isNew: boolean;
}) {
  const t = useTranslations("activity");

  return (
    <DropdownMenuItem asChild>
      <Link
        href={href}
        className={cn("items-start gap-3", isNew && "bg-accent/50")}
      >
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full",
            isNew
              ? "bg-primary/15 text-primary"
              : "bg-secondary text-muted-foreground",
          )}
        >
          <Icon />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-muted-foreground flex items-center justify-between gap-3 text-sm">
            <span className="shrink-0">
              {label}
              {/* The colour alone would say this to sighted readers only. */}
              {isNew ? <span className="sr-only">{t("unread")}</span> : null}
            </span>
            <GroupLabel names={groupNames} />
          </span>
          <span className="truncate font-semibold">{title}</span>
          {detail ? (
            <span className="text-muted-foreground truncate text-sm">
              {detail}
            </span>
          ) : null}
        </span>
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * The row's group, in its top right corner. One line however many groups a
 * handed-over gift reached: the first by name, the rest as a count. It may have
 * kept no names at all.
 * docs/decisions/ui-patterns.md#a-group-tag
 */
function GroupLabel({ names }: { names: readonly string[] }) {
  const t = useTranslations("common");
  if (names.length === 0) return null;

  const all = names.join(", ");
  return (
    <span className="flex min-w-0 items-center gap-1" title={all}>
      <UsersRoundIcon aria-hidden className="size-3.5!" />
      <span className="sr-only">
        {t("visibleInGroup")} {all}
      </span>
      <span aria-hidden className="truncate">
        {names[0]}
      </span>
      {names.length > 1 ? (
        <span aria-hidden className="shrink-0">
          +{names.length - 1}
        </span>
      ) : null}
    </span>
  );
}

export function ActivityBell({
  items,
  unseen,
}: {
  items: readonly ActivityItem[];
  unseen: number;
}) {
  const t = useTranslations("activity");

  /*
   * Frozen only while the dropdown is open, not for the life of the tab.
   * `ActivityBell` is mounted by the root layout, so a `revalidatePath` or a
   * live ping re-renders it into the running tree rather than replacing it —
   * the component keeps its identity across every such update. Reading
   * `unseen` straight from props would follow that re-render and take the
   * highlight away — or hand the wrong rows a highlight — while the reader was
   * still looking at it, since opening the bell immediately marks everything
   * seen. Capturing it at open time and releasing it at close time survives
   * exactly the updates that land underneath an open menu, without ever going
   * stale: the next open always captures the current `unseen` afresh. The list
   * is newest-first, so the first this-many rows are the ones they came for.
   */
  const [frozen, setFrozen] = useState<number | null>(null);
  const newCount = frozen ?? unseen;

  /*
   * On open rather than on close: clicking a row navigates away and unmounts
   * the menu, so a close handler may never fire and the badge would stay lit.
   * The result is deliberately unread — a failed mark costs a badge that
   * clears next time.
   */
  const onOpenChange = (open: boolean) => {
    if (!open) {
      setFrozen(null);
      return;
    }
    setFrozen(unseen); // captured before markActivitySeen revalidates
    if (unseen === 0) return;
    startTransition(() => {
      void markActivitySeen();
    });
  };

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "relative rounded-full",
        )}
        aria-label={
          unseen > 0 ? t("labelUnseen", { count: unseen }) : t("label")
        }
      >
        <BellIcon />
        {unseen > 0 ? (
          <span
            aria-hidden
            className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 min-w-5 rounded-full px-1 text-xs font-semibold leading-5"
          >
            {unseen > BADGE_MAX ? `${BADGE_MAX}+` : unseen}
          </span>
        ) : null}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        collisionPadding={12}
        className="max-h-[min(30rem,var(--radix-dropdown-menu-content-available-height))] w-[min(24rem,calc(100vw-1.5rem))] overflow-y-auto"
      >
        <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
        <DropdownMenuSeparator />

        {items.length === 0 ? (
          <p className="text-muted-foreground px-2 py-3 text-sm">
            {t("empty")}
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {items.map((item, index) => (
              <ActivityRow
                key={activityKey(item)}
                item={item}
                isNew={index < newCount}
              />
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
