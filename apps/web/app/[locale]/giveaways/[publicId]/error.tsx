"use client";

import { CircleAlert, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function PublicDetailsError({ reset }: { reset: () => void }) {
  const translate = useTranslations("PublicGiveaway.details");
  return (
    <main className="flex min-h-full items-center justify-center px-5 py-16">
      <section className="w-full max-w-md space-y-4" role="alert">
        <CircleAlert aria-hidden="true" className="size-6 text-destructive" />
        <h1 className="text-xl font-semibold">{translate("errorTitle")}</h1>
        <p className="text-muted-foreground">{translate("errorDescription")}</p>
        <Button onClick={reset} type="button" variant="outline">
          <RotateCcw aria-hidden="true" />
          {translate("retry")}
        </Button>
      </section>
    </main>
  );
}
