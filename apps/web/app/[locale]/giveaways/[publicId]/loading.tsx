"use client";

import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";

export default function PublicDetailsLoading() {
  const translate = useTranslations("PublicGiveaway.details");
  return (
    <main className="flex min-h-full items-center justify-center px-5 py-16">
      <output className="inline-flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
        {translate("loading")}
      </output>
    </main>
  );
}
