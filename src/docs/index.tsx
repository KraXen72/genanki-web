import "../index.css";
import "./docs.css";
import { render } from "solid-js/web";
import { setupOffline } from "../pwa";
import { initializeTheme } from "../theme";
import { TemplateDocs } from "./TemplateDocs";

initializeTheme();
setupOffline();
render(() => <TemplateDocs />, document.getElementById("root")!);
