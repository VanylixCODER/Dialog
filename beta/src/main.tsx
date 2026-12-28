import "./lib/theme";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "framer-motion";
import "./styles/themes.css";
import "./styles/app.css";
import "./styles/settings.css";
import "./styles/servers.css";
import "./styles/medals.css";
import "./styles/xp.css";
import "./styles/buddy.css";
import "./call/engine";
import "./lib/native";
import "./lib/invite";
import "./lib/offline";
import { App } from "./views/App";
import { boot, useStore } from "./lib/store";
import { applyTheme, currentTheme, motionOff, userTokens } from "./lib/theme";

applyTheme(currentTheme(), userTokens());   // again now that the stylesheet is in: derived colours read from it
navigator.serviceWorker?.register("/sw.js").catch(() => {});
void boot(true);
createRoot(document.getElementById("root")!).render(<MotionConfig reducedMotion={motionOff() ? "always" : "user"}><App /></MotionConfig>);
if (import.meta.env.DEV) (window as any).store = useStore;
