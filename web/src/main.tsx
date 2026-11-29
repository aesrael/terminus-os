import { render } from "preact";
import { App } from "./ui/App.tsx";
import "./styles.css";
import "./thread.css";
import { startTheme } from "./lib/theme.ts";

startTheme();
render(<App />, document.getElementById("root")!);
