import { AlertCircle } from "lucide-react";

export function RenewalFeedback({
  kind,
  title,
  message,
}: {
  kind: "error" | "success";
  title: string;
  message: string;
}) {
  return (
    <main className="flex flex-1 justify-center px-5 py-10 sm:py-16">
      <section
        aria-describedby="renewal-feedback-description"
        aria-labelledby="renewal-feedback-title"
        className="w-full max-w-xl space-y-4 rounded-md border p-6"
        role={kind === "error" ? "alert" : "status"}
      >
        <AlertCircle aria-hidden="true" className="size-6 text-destructive" />
        <h1 className="text-xl font-semibold" id="renewal-feedback-title">
          {title}
        </h1>
        <p
          className="leading-7 text-muted-foreground"
          id="renewal-feedback-description"
        >
          {message}
        </p>
      </section>
    </main>
  );
}
