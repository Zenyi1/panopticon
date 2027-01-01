import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@astryxdesign/theme-neutral/fonts.css";
import "./theme/panopticon.css";
import "./graphics.css";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Theme } from "@astryxdesign/core/theme";
import { useToast } from "@astryxdesign/core/Toast";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import { panopticonTheme } from "./theme/panopticon.js";
import type { State } from "../server/data.ts";
import { IdeaDialog, type IdeaDraft } from "./idea.tsx";
import { act, bindToast, call, readMode, toast, type Mode, useData, useRoute } from "./lib.ts";
import { Accounts } from "./pages/accounts.tsx";
import { Activity } from "./pages/activity.tsx";
import { Channel } from "./pages/channel.tsx";
import { Channels } from "./pages/channels.tsx";
import { Schedule } from "./pages/schedule.tsx";
import { Today } from "./pages/today.tsx";
import { VideoPage, Videos } from "./pages/videos.tsx";
import { Icon, Loading, Page, ResumeDialog, Status, anyConsequence } from "./ui.tsx";

const NAV = [["", "Today"], ["schedule", "Schedule"], ["channels", "Channels"], ["videos", "Videos"], ["accounts", "Accounts"], ["activity", "Activity"]] as const;

function App() {
  const [mode, setMode] = useState(readMode);
  const cycle = () => { const t = ({ system: "light", light: "dark", dark: "system" } as const)[mode]; setMode(t); try { localStorage.setItem("theme", t); } catch { toast("The browser does not keep this choice"); } };
  return <Theme theme={panopticonTheme} mode={mode}><LayerProvider toast={{ position: "bottomStart", maxVisible: 3 }}><Shell mode={mode} cycle={cycle} /></LayerProvider></Theme>;
}

function Shell({ mode, cycle }: { mode: Mode; cycle: () => void }) {
  const route = useRoute(), page = route[0] ?? "", showToast = useToast();
  const { data: state, error } = useData<State>("/state", 8000);
  const [draft, setDraft] = useState<IdeaDraft | null>(null), [resuming, setResuming] = useState(false);
  const plain = useRef<() => void>(undefined);
  useEffect(() => bindToast((body, o) => {
    // A new message replaces the last plain one. Errors and "Undo" stay for their own time.
    plain.current?.(); plain.current = undefined;
    const close = showToast({ body, type: o.bad ? "error" : "info", isAutoHide: true, autoHideDuration: o.bad ? 9000 : o.undo ? 8000 : 5000, endContent: o.undo && <Button label="Undo" size="sm" variant="ghost" onClick={() => { o.undo!(); close(); }} /> });
    if (!o.bad && !o.undo) plain.current = close;
  }), [showToast]);
  useEffect(() => { document.title = state?.counts.ideas ? `(${state.counts.ideas}) Panopticon` : "Panopticon"; }, [state?.counts.ideas]);
  if (!state) return <Loading error={error} />;
  const running = state.runner && !state.paused, waiting = state.counts.ideas + state.counts.yours;
  const resume = () => { if (anyConsequence(state)) setResuming(true); else void act("POST", "/pause", { paused: false }, "Running"); };
  const p = { state, openIdea: setDraft };
  const nav = (
    <TopNav label="Main" heading={<TopNavHeading logo={<Icon name={running ? "on" : "off"} size="lg" color="accent" />} heading="Panopticon" headingHref="#/" />}
      startContent={NAV.map(([k, label]) => <TopNavItem key={k} label={label} href={`#/${k}`} isSelected={page === k}>{k === "" && waiting > 0 ? <HStack as="span" gap={1.5} vAlign="center">{label}<Badge label={waiting} /></HStack> : label}</TopNavItem>)}
      endContent={<HStack gap={2} vAlign="center">
        <Button label={{ system: "Theme: auto", light: "Theme: light", dark: "Theme: dark" }[mode]} variant="ghost" onClick={cycle} />
        <Button label="Add idea" icon={<Icon name="plus" />} onClick={() => setDraft({})} />
        <HStack paddingInline={2}><Status tone={running ? "good" : "quiet"} icon={running ? "ok" : state.paused ? "pause" : "dash"}>{state.paused ? "Paused" : state.runner ? "Running" : "Not running"}</Status></HStack>
        {state.paused ? <Button label="Resume" variant="primary" icon={<Icon name="play" />} onClick={resume} />
          : <Button label="Pause all" icon={<Icon name="pause" />} tooltip="Stops making, posting and automatic replies on every channel" onClick={() => void act("POST", "/pause", { paused: true }, "Paused. Nothing is made, posted or answered until you resume")} />}
        {state.hosted && <DropdownMenu button={{ label: "Log out", variant: "ghost" }} alignment="end" items={[{ label: "On this browser", onClick: () => void logOut(false) }, { label: "Everywhere", onClick: () => void logOut(true) }]} />}
      </HStack>} />
  );
  return (
    <AppShell topNav={nav} mobileNav={false} variant="section" banner={(error || state.configError) && <VStack>
      {error && <Banner container="section" status="error" title={error} description="What you see may be out of date." />}
      {state.configError && <Banner container="section" status="error" title={state.channels.length ? "A channel file has a mistake, so the last good settings are shown." : "A channel file has a mistake, so no channels could be read. Fix it and this page updates."} description={state.configError} />}
    </VStack>}>
      {page === "" ? <Today {...p} resume={resume} /> : page === "schedule" ? <Schedule {...p} /> : page === "channels" ? (route[1] ? <Channel key={route[1]} id={route[1]} {...p} /> : <Channels state={state} />)
        : page === "videos" ? (route[1] && route[1] !== "all" ? <VideoPage key={route[1]} id={route[1]} state={state} /> : <Videos key={route[2] ?? ""} state={state} channelId={route[2]} />)
        : page === "accounts" ? <Accounts returned={route[1] === "return"} /> : page === "activity" ? <Activity state={state} /> : <Page title="There is no such page"><Link href="#/">Go to Today</Link></Page>}
      {draft && <IdeaDialog state={state} draft={draft} onClose={() => setDraft(null)} />}
      {resuming && <ResumeDialog state={state} onClose={() => setResuming(false)} />}
    </AppShell>
  );
}
async function logOut(everywhere: boolean) {
  try { await call("POST", "/logout", { everywhere }); location.replace("/login"); } catch (e) { toast((e as Error).message, { bad: true }); }
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
