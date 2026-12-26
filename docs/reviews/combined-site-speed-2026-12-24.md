# Combined Messages, Support and website speed changes

This branch combines Messages #1398 and Support #1399 from the default branch.
It also corrects a date-dependent holiday fixture by taking the next Monday
from the test database clock. The production credit calendar is unchanged.

## Loading and actions

- The public entry starts the English fallback downloads early. The admin
  entry adds its own translation groups for the selected language and English.
  Only move labels to the admin list when the public app and its embedded
  workspaces do not use them.
- On fast connections the browser prepares one visible destination during
  idle time. This loads a code file without mounting the destination. Slow
  connections and Data Saver skip this work. When speed is unknown the
  existing link interactions can still prepare the destination.
- The personal inbox shares booking and payment reads across its two panes.
  Business conversations keep their separate identifiers. The Support
  composer releases after the server confirms the write while the list,
  case and customer information refresh independently.
- The quote form rejects repeated submissions while a request is pending.

## Evidence and deferred checks

Ran `npm run build` in the client with a temporary output directory. The
production build compiled. Summing the static JavaScript imports of the
public HTML entry in the build manifest gave 764,743 bytes, or 241,778 bytes
when each file was gzipped. The default branch limit remains 246,000 bytes.
These figures exclude dynamic downloads and do not measure page speed.

Local test suites, device checks and live timings were deferred. GitHub
checks remain enabled. When verification resumes, compare cold and repeat
Home to Jobs navigation, the inbox with its details pane open, Support case
replies, and quote submission with failure and retry. Measure visible feedback
separately from confirmed completion. Include Data Saver, a slow connection,
language switching and the Arabic layout.
