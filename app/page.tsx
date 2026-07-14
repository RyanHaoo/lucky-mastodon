import { ArrowRight, Gift, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-xl space-y-8 rounded-xl border bg-card p-8 shadow-sm">
        <div className="flex size-11 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Gift aria-hidden="true" className="size-5" />
        </div>
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Sparkles aria-hidden="true" className="size-4" />
            Next.js starter application
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">
            Lucky Mastodon
          </h1>
          <p className="max-w-md leading-7 text-muted-foreground">
            App Router, TypeScript, Biome, and shadcn/ui are configured and
            ready for development.
          </p>
        </div>
        <Button asChild>
          <a href="https://nextjs.org/docs" rel="noreferrer" target="_blank">
            Read the Next.js documentation
            <ArrowRight aria-hidden="true" />
          </a>
        </Button>
      </section>
    </main>
  );
}
