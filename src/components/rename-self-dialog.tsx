"use client";

import { useState } from "react";
import { PencilIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { renameSelf } from "@/app/actions/members";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { GroupId } from "@/lib/ids";

/** The one field, named for both the form data and the label. */
const FIELD = "own-name";

/** What the reader is called in one group, changed by the reader. */
export function RenameSelfDialog({
  groupId,
  groupName,
  name,
}: {
  groupId: GroupId;
  groupName: string;
  name: string;
}) {
  const t = useTranslations("settings");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    const result = await renameSelf(groupId, String(formData.get(FIELD) ?? ""));
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setOpen(false);
    setError(null);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // A closed dialog keeps no refusal to greet the next attempt with.
        if (!next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        {/* One of these per row, so the accessible name says which group. */}
        <Button
          variant="outline"
          size="sm"
          aria-label={t("groups.renameIn", { group: groupName })}
        >
          <PencilIcon />
          {t("groups.rename")}
        </Button>
      </DialogTrigger>
      {/* `sm:`-qualified, or the width leaks down and un-fullscreens the phone. */}
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("rename.title", { group: groupName })}</DialogTitle>
          <DialogDescription>{t("rename.description")}</DialogDescription>
        </DialogHeader>
        {/* The form is the body and footer — see `create-group-dialog.tsx`. */}
        <form action={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={FIELD}>{t("rename.label")}</Label>
              <Input
                id={FIELD}
                name={FIELD}
                defaultValue={name}
                maxLength={50}
                autoFocus
                required
              />
            </div>

            {error ? (
              <p className="text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </DialogBody>

          <DialogFooter>
            <SubmitButton size="lg" className="w-full sm:w-auto">
              {t("rename.save")}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
