import { App } from "@/components/App";

// The page is a static shell; the app checks sign-in and loads the sheet from the browser,
// so it opens instantly from the home screen.
export default function Page() {
  return <App />;
}
