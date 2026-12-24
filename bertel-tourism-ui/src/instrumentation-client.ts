import { dispatchHistoryGuard } from './lib/navigation-guard';

// Window popstate listeners can run in registration order, including capture
// listeners. Install before Next handles traversal and unmounts the dirty form.
window.addEventListener('popstate', dispatchHistoryGuard, true);
