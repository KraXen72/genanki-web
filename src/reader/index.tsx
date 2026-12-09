import "../index.css";
import "./reader.css";
import { render } from "solid-js/web";
import { setupOffline } from "../pwa";
import { initializeTheme } from "../theme";
import { Reader } from "./Reader";

initializeTheme();
setupOffline();
render(() => <Reader />, document.getElementById("root")!);
