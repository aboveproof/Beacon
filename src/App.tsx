import { CommandCenter } from "./components/CommandCenter";
import { ToastOverlay } from "./components/ToastOverlay";

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");

  if (view === "overlay") {
    return <ToastOverlay />;
  }

  return <CommandCenter />;
}
