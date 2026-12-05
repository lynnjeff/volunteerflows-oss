"use client";

import { PoweredByCredit } from "@/components/PoweredByCredit";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 24, textAlign: "center" }}>
        <h1>Something went wrong</h1>
        <p>Please try again.</p>
        <button type="button" onClick={() => reset()}>Try again</button>
        <PoweredByCredit />
      </body>
    </html>
  );
}
