require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const hardwareRoutes = require('./routes/hardware');
const store = require('./retrievalStore');

const app = express();

app.use(cors());
app.use(express.json());
app.use('/api/hardware', hardwareRoutes);

// Serve the static frontend
app.use(express.static(path.join(__dirname, '..', '..', 'client')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error', detail: err.message });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Hardware retrieval lookup server running on http://localhost:${PORT}`);

  store.load();
  // Catch up on history in the background so restarts don't block page loads.
  store
    .sync()
    .then(() => {
      // Building the flattened transaction list takes seconds; do it now so the
      // first request for a transaction listing doesn't pay for it.
      store.getTransactionsData();
    })
    .catch((err) => console.error('Initial retrieval store sync failed:', err.message));
});
