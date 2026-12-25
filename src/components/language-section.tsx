import { CheckIcon } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";

import { setLocale } from "@/app/actions/locale";
import { LOCALE_FLAGS } from "@/components/flag-icons";
import { SubmitButton } from "@/components/submit-button";
import { Card } from "@/components/ui/card";
import { LOCALE_LABELS, LOCALES } from "@/i18n/config";

/**
 * The Settings page's language choice: every language, the current one marked.
 * Each is named in itself — hence `lang` — so it can be found by somebody who
 * cannot read the rest of the page. Plain forms, so it works without
 * JavaScript. docs/decisions/ui-patterns.md#language
 */
export async function LanguageSection() {
  const [current, t] = await Promise.all([
    getLocale(),
    getTranslations("settings.language"),
  ]);

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold text-balance">{t("title")}</h2>
      <Card className="flex-row flex-wrap gap-3 py-4">
        {LOCALES.map((locale) => {
          const Flag = LOCALE_FLAGS[locale];
          const chosen = locale === current;
          return (
            <form key={locale} action={setLocale.bind(null, locale)}>
              <SubmitButton
                variant={chosen ? "secondary" : "outline"}
                aria-pressed={chosen}
                lang={locale}
              >
                <Flag />
                {LOCALE_LABELS[locale]}
                {chosen ? <CheckIcon /> : null}
              </SubmitButton>
            </form>
          );
        })}
      </Card>
    </section>
  );
}
