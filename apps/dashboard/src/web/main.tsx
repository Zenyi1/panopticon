import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { State } from "../server/data.ts";
import { IdeaDialog, type IdeaDraft } from "./idea.tsx";
import { act, dismiss, toast, useData, useRoute, useToasts } from "./lib.ts";
import { Accounts } from "./pages/accounts.tsx";
import { Activity } from "./pages/activity.tsx";
import { Channel } from "./pages/channel.tsx";
import { Channels } from "./pages/channels.tsx";
import { Schedule } from "./pages/schedule.tsx";
import { Today } from "./pages/today.tsx";
import { VideoPage, Videos } from "./pages/videos.tsx";
import { Icon, Loading, Mark, ResumeDialog, anyConsequence } from "./ui.tsx";
import "./styles.css";

const NAV = [["", "Today"], ["schedule", "Schedule"], ["channels", "Channels"], ["videos", "Videos"], ["accounts", "Accounts"], ["activity", "Activity"]] as const;
type Theme = "auto" | "light" | "dark";
const readTheme = (): Theme => { try { const t = localStorage.getItem("theme"); return t === "light" || t === "dark" ? t : "auto"; } catch { return "auto"; } };
const applyTheme = (t: Theme) => { if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; };
applyTheme(readTheme());

function App() {
  const route = useRoute(), page = route[0] ?? "";
  const { data: state, error } = useData<State>("/state", 8000), toasts = useToasts();
  const [draft, setDraft] = useState<IdeaDraft | null>(null), [resuming, setResuming] = useState(false), [theme, setTheme] = useState(readTheme);
  useEffect(() => { document.title = state?.counts.ideas ? `(${state.counts.ideas}) Panopticon` : "Panopticon"; }, [state?.counts.ideas]);
  if (!state) return <main><Loading error={error} /></main>;
  const running = state.runner && !state.paused, waiting = state.counts.ideas + state.counts.yours;
  const resume = () => { if (anyConsequence(state)) setResuming(true); else void act("POST", "/pause", { paused: false }, "Running"); };
  const cycle = () => { const t = ({ auto: "light", light: "dark", dark: "auto" } as const)[theme]; setTheme(t); applyTheme(t); try { localStorage.setItem("theme", t); } catch { toast("The browser does not keep this choice"); } };
  const p = { state, openIdea: setDraft };
  return (
    <>
      <header className="bar">
        <a className="brand" href="#/"><Mark on={running} />Panopticon</a>
        <nav aria-label="Main">{NAV.map(([k, label]) => <a key={k} href={`#/${k}`} aria-current={page === k ? "page" : undefined}>{label}{k === "" && waiting > 0 && <span className="count">{waiting}</span>}</a>)}</nav>
        <button className="link" onClick={cycle} title="Change colours">{{ auto: "Theme: auto", light: "Theme: light", dark: "Theme: dark" }[theme]}</button>
        <button onClick={() => setDraft({})}><Icon name="plus" />Add idea</button>
        <span className={`power ${running ? "on" : ""}`}><span>{state.paused ? "Paused" : state.runner ? "Running" : "Not running"}</span>
          {state.paused ? <button className="primary" onClick={resume}><Icon name="play" />Resume</button> : <button title="Stops making, posting and automatic replies on every channel" onClick={() => void act("POST", "/pause", { paused: true }, "Paused. Nothing is made, posted or answered until you resume")}><Icon name="pause" />Pause all</button>}</span>
      </header>
      {error && <p className="notice bad" role="alert"><Icon name="warn" />{error} What you see may be out of date.</p>}
      {state.configError && <p className="notice bad" role="alert"><Icon name="warn" />{state.channels.length ? "A channel file has a mistake, so the last good settings are shown." : "A channel file has a mistake, so no channels could be read. Fix it and this page updates."} {state.configError}</p>}
      <main>
        {page === "" ? <Today {...p} resume={resume} /> : page === "schedule" ? <Schedule {...p} /> : page === "channels" ? (route[1] ? <Channel key={route[1]} id={route[1]} {...p} /> : <Channels state={state} />)
          : page === "videos" ? (route[1] && route[1] !== "all" ? <VideoPage key={route[1]} id={route[1]} state={state} /> : <Videos key={route[2] ?? ""} state={state} channelId={route[2]} />)
          : page === "accounts" ? <Accounts returned={route[1] === "return"} /> : page === "activity" ? <Activity state={state} /> : <p className="empty">There is no such page. <a href="#/">Go to Today</a></p>}
      </main>
      {draft && <IdeaDialog state={state} draft={draft} onClose={() => setDraft(null)} />}
      {resuming && <ResumeDialog state={state} onClose={() => setResuming(false)} />}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.bad ? "bad" : ""}>{t.bad && <Icon name="warn" />}<span>{t.text}</span>{t.undo && <button className="link" onClick={() => { t.undo!(); dismiss(t.id); }}>Undo</button>}<button className="plain" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="no" /></button></div>)}</div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
