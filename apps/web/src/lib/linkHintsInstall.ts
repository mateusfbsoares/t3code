// The main window's link hints, installed on import so they hear keys before later listeners.
import { startLinkHints } from "./linkHints";

const stop = startLinkHints();
import.meta.hot?.dispose(stop);
