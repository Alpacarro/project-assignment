const express = require('express');
const path = require('path');
require('./db'); // loads .env before anything reads process.env
const routes = require('./routes');
const store = require('./entryStore');
const cases = require('./cases');
const flags = require('./flags');
const operators = require('./operators');

const app = express();
app.use(express.json());
app.use('/api', routes);
app.use(express.static(path.join(__dirname, '..', '..', 'client')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// Not PORT: the shared retrieval .env sets PORT=4000 for that site.
const PORT = Number(process.env.ACCU_PORT) || 4200;
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Hardware entry accumulation server running on http://127.0.0.1:${PORT}`);
  store.load();
  flags.load();
  operators.load();
  cases.load();
  cases.refresh();
  store
    .sync()
    .then(() => {
      if (operators.isStale()) return operators.rebuild(store.getRecords());
    })
    .catch((err) => console.error('Initial sync failed:', err.message));
  // The operator list has no manual rebuild in the UI, so refresh it here once it is a day old.
  setInterval(() => {
    const records = store.getRecords();
    if (records.length && operators.isStale()) {
      operators.rebuild(records).catch((err) => console.error('Operator rebuild failed:', err.message));
    }
  }, 3600 * 1000);
});
