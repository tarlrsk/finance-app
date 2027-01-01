"use client";

import { useState } from "react";

/** Asks for a PDF's password: when attaching it, and when opening its copy later. */
export function PdfPasswordForm({
  wrong,
  onPassword,
}: {
  wrong: boolean;
  onPassword: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (password) onPassword(password);
      }}
    >
      <div className={wrong ? "text-danger" : "text-subtle"}>
        {wrong
          ? "Wrong password, try again."
          : "This PDF has a password (often your birth date or ID digits)."}
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
          aria-label="PDF password"
          placeholder="PDF password"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5"
        />
        <button
          type="submit"
          className="hover-fill rounded-lg bg-accent px-3 text-accent-foreground"
        >
          Open
        </button>
      </div>
      <div className="text-xs text-subtle">
        The password is used on this phone only and never sent or saved.
      </div>
    </form>
  );
}
