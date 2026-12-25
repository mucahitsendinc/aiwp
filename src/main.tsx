import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./themes.css";
import { applyTheme, getTheme } from "./themes";
applyTheme(getTheme());
document.documentElement.setAttribute("data-os", /Windows/i.test(navigator.userAgent) ? "windows" : /Mac/i.test(navigator.userAgent) ? "mac" : "other");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
