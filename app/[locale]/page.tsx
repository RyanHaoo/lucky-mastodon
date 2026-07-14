import { ArrowRight, Gift, Sparkles } from "lucide-react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { routing } from "@/i18n/routing";

type HomeProps = Readonly<{
  params: Promise<{ locale: string }>;
}>;

export default async function Home({ params }: HomeProps) {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  setRequestLocale(locale);

  const [common, homePage] = await Promise.all([
    getTranslations({ locale, namespace: "Common" }),
    getTranslations({ locale, namespace: "HomePage" }),
  ]);

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-xl space-y-8 rounded-xl border bg-card p-8 shadow-sm">
        <div className="flex size-11 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Gift aria-hidden="true" className="size-5" />
        </div>
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Sparkles aria-hidden="true" className="size-4" />
            {homePage("eyebrow")}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">
            {common("brandName")}
          </h1>
          <p className="max-w-md leading-7 text-muted-foreground">
            {homePage("description")}
          </p>
        </div>
        <Button asChild>
          <a href="https://nextjs.org/docs" rel="noreferrer" target="_blank">
            {homePage("documentationCta")}
            <ArrowRight aria-hidden="true" />
          </a>
        </Button>
      </section>
    </main>
  );
}
