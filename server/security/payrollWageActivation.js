'use strict';
// Staged source gates. No environment flag, API, UI or sweep may flip these.
// A separately reviewed owner release enables dual writes only after explicit
// wrapped payroll-key setup. Strict reads require complete authenticated
// shadow coverage and another owner-approved release. Do not drop plaintext.
module.exports = Object.freeze({ dualWrite: false, strictRead: false });
