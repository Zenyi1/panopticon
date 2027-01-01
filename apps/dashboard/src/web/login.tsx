/** The login page of a hosted copy. Its own small bundle: strangers get this and nothing of the dashboard. */
import { StrictMode, useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@astryxdesign/theme-neutral/fonts.css";
import "./theme/panopticon.css";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/Layout";
import { Heading } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Theme } from "@astryxdesign/core/theme";
import { panopticonTheme } from "./theme/panopticon.js";
import { readMode } from "./lib.ts";

/** Only a finished Google or Meta sign-in comes back to a path; everywhere else in the app is behind the #. Never another site. */
function goTo(): string {
  const next = new URLSearchParams(location.search).get("next") ?? "", u = URL.canParse(next, location.origin) ? new URL(next, location.origin) : null;
  return u && u.origin === location.origin && u.pathname === "/connect/return" ? u.pathname + u.search : `/${location.hash}`;
}

function Login() {
  const [password, setPassword] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), form = useRef<HTMLFormElement>(null);
  // After a wrong try the next one starts at once.
  useEffect(() => { if (error && !busy) form.current?.querySelector<HTMLInputElement>("input[type=password]")?.select(); }, [error, busy]);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Some password managers fill the field without telling the page.
    const typed = String(new FormData(e.currentTarget).get("password") || password);
    if (busy) return;
    if (!typed) { setError("Enter the password"); return; }
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: typed }) });
      if (res.ok) { location.replace(goTo()); return; }
      setError((await res.json().catch(() => null) as { error?: string } | null)?.error ?? `The server answered ${res.status}`);
    } catch { setError("The server is not answering. Try again in a moment."); }
    setBusy(false);
  };
  return (
    <Center role="main" padding={6} minHeight="100vh" style={{ background: "var(--color-background-body)" }}>
      <form ref={form} method="post" onSubmit={(e) => void send(e)} style={{ width: "calc(var(--spacing-12) * 7)" }}>
        <VStack gap={5}>
          <Heading level={1}>Panopticon</Heading>
          {/* Password managers file a password under a name. */}
          <input type="text" name="username" autoComplete="username" value="owner" readOnly hidden />
          <TextInput label="Password" type="password" htmlName="password" autoComplete="current-password" hasAutoFocus size="lg" width="100%" value={password} onChange={setPassword} />
          {error && <Banner status="error" title={error} />}
          <Button label="Log in" variant="primary" type="submit" size="lg" isLoading={busy} />
        </VStack>
      </form>
    </Center>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><Theme theme={panopticonTheme} mode={readMode()}><Login /></Theme></StrictMode>);
