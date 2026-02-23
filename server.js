require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cron = require('node-cron');
const path = require('path');
const Session = require('./models/Session');
const { router: apiRouter, runCommit } = require('./routes/api');

const app = express();
const PORT = process.env.PORT || 3000;

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Routes
app.use('/api', apiRouter);

app.get('/', (req, res) => {
  res.render('index');
});

// ── Cron: every minute, check sessions that need a commit ──────────────────
cron.schedule('* * * * *', async () => {
  try {
    const now = new Date();

    // Expire sessions past their endTime
    await Session.updateMany(
      { active: true, endTime: { $lte: now } },
      { $set: { active: false }, $push: { logs: { type: 'info', msg: 'Session expired — end date reached.' } } }
    );

    // Find sessions due for a commit
    const due = await Session.find({
      active: true,
      nextCommitAt: { $lte: now }
    });

    for (const session of due) {
      runCommit(session._id).catch(console.error);
    }
  } catch (e) {
    console.error('[CRON] Error:', e.message);
  }
});

// ── Connect DB & Start ─────────────────────────────────────────────────────
mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    console.log('✅ MongoDB connected');
    app.listen(PORT, () => {
      console.log(`🚀 AutoCommiter running on http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('❌ MongoDB connection error:', err.message);
    process.exit(1);
  });
