"use client";

import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";

export default function PublicDetailsNotFound() {
  const translate = useTranslations("PublicGiveaway.details");
  return (
    <main className="flex min-h-full items-center justify-center px-5 py-16">
      <section className="w-full max-w-md space-y-4">
        <SearchX aria-hidden="true" className="size-6 text-muted-foreground" />
        <h1 className="text-xl font-semibold">{translate("missingTitle")}</h1>
        <p className="text-muted-foreground">
          {translate("missingDescription")}
        </p>
      </section>
    </main>
  );
}
