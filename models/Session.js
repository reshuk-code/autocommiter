const mongoose = require('mongoose');

const logSchema = new mongoose.Schema({
  type: { type: String, enum: ['info', 'success', 'error'], default: 'info' },
  msg: String,
  time: { type: Date, default: Date.now }
}, { _id: false });

const sessionSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true, index: true },
  ghToken: { type: String, required: true },
  ghLogin: String,
  ghAvatar: String,
  repoFullName: { type: String, required: true },
  repoOwner: String,
  repoName: String,
  branch: { type: String, default: 'main' },
  topics: [String],
  intervalMs:  { type: Number, required: true },
  maxRetries:  { type: Number, default: 3, min: 1, max: 5 },
  startTime: { type: Date, default: Date.now },
  endTime: { type: Date, required: true },
  lastCommitAt: { type: Date, default: null },
  nextCommitAt: { type: Date, default: null },
  commits: { type: Number, default: 0 },
  files: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  logs: [logSchema]
}, { timestamps: true });

module.exports = mongoose.model('Session', sessionSchema);
