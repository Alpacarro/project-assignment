// Shared across routes and the retrieval store so both agree on which hardware
// is in scope.
// SYSTEM = 'ALL' means the hardware isn't tied to one specific tester.
const BASE_WHERE = "SITE = 'THAILAND' AND WS_FT IN ('WS', 'CSP') AND SYSTEM <> 'ALL'";

module.exports = { BASE_WHERE };
