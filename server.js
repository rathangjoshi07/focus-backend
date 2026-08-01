// server.js
// Minimal personal reminder backend: weekly timetable + web push notifications.
// Storage is a single JSON file (db.json) acting as a "database" - fine for one user.

const fs = require('fs');
const path = require('path');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const webpush = require('web-push');

const DB_FILE = path.join(__dirname, 'db.json');
const PORT = process.env.PORT || 3000;

// ---------- Tiny JSON "database" helpers ----------

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    return { timetable: [], subscription: null, vapidKeys: null };
  }
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  return raw.trim() ? JSON.parse(raw) : { timetable: [], subscription: null, vapidKeys: null };
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---------- VAPID keys ----------
// VAPID keys identify this server to push services. They only need to be
// generated ONCE - if you regenerate them, every subscription saved by the
// frontend (which is tied to the old public key) becomes invalid and users
// must re-subscribe. So: prefer VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY from the
// environment (stable across restarts/deploys); only fall back to
// generating (and caching in db.json) for local dev convenience.

let db = loadDb();

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  db.vapidKeys = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
  };
  console.log('\nUsing VAPID keys from environment variables.\n');
} else if (!db.vapidKeys) {
  db.vapidKeys = webpush.generateVAPIDKeys();
  saveDb(db);
  console.log('\nGenerated new VAPID keys (saved to db.json). Keep the private key secret!\n');
} else {
  console.log('\nLoaded existing VAPID keys from db.json.\n');
}

console.log('VAPID_PUBLIC_KEY =', db.vapidKeys.publicKey);
console.log('VAPID_PRIVATE_KEY =', db.vapidKeys.privateKey, '\n');

webpush.setVapidDetails(
  'mailto:you@example.com', // replace with a real contact email/URL if you like
  db.vapidKeys.publicKey,
  db.vapidKeys.privateKey
);

// ---------- App ----------

const app = express();
app.use(cors());
app.use(express.json());

// Give the frontend the public key so it can subscribe via the Push API.
app.get('/api/vapid-public-key', (req, res) => {
  res.json({ publicKey: db.vapidKeys.publicKey });
});

// 1) Save the weekly timetable.
// Body: { timetable: [ { day: "Monday", time: "14:30", task: "Study" }, ... ] }
// "day" must be a full weekday name (Monday..Sunday), "time" must be 24h "HH:MM".
app.post('/api/timetable', (req, res) => {
  const { timetable } = req.body;

  if (!Array.isArray(timetable)) {
    return res.status(400).json({ error: 'timetable must be an array' });
  }

  const isValidEntry = (entry) =>
    entry &&
    typeof entry.day === 'string' &&
    typeof entry.time === 'string' &&
    /^([01]\d|2[0-3]):([0-5]\d)$/.test(entry.time) &&
    typeof entry.task === 'string' &&
    entry.task.trim().length > 0;

  if (!timetable.every(isValidEntry)) {
    return res.status(400).json({
      error: 'Each entry needs { day, time: "HH:MM", task }',
    });
  }

  db.timetable = timetable;
  saveDb(db);

  res.json({ message: 'Timetable saved', timetable: db.timetable });
});

// Handy: fetch the currently saved timetable.
app.get('/api/timetable', (req, res) => {
  res.json({ timetable: db.timetable });
});

// 2) Save the push subscription object sent from the frontend.
// Body: the raw PushSubscription object from `registration.pushManager.subscribe(...)`.
app.post('/api/subscribe', (req, res) => {
  const subscription = req.body;

  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return res.status(400).json({ error: 'Invalid push subscription object' });
  }

  db.subscription = subscription;
  saveDb(db);

  res.status(201).json({ message: 'Subscription saved' });
});

// 3) Check whether a task is due right now, and if so, push a notification.
// Intended to be hit once a minute (e.g. by a cron job or scheduler).
app.post('/check-and-notify', async (req, res) => {
  if (!db.subscription) {
    return res.status(200).json({ message: 'No subscription saved yet, nothing to notify' });
  }

  const now = new Date();
  const currentDay = now.toLocaleDateString('en-US', { weekday: 'long' }); // e.g. "Monday"
  const currentTime = now.toTimeString().slice(0, 5); // "HH:MM"

  const dueTasks = db.timetable.filter(
    (entry) => entry.day === currentDay && entry.time === currentTime
  );

  if (dueTasks.length === 0) {
    return res.json({ message: 'No task due right now', currentDay, currentTime });
  }

  const results = [];
  for (const task of dueTasks) {
    const payload = JSON.stringify({
      title: 'Reminder',
      body: task.task,
    });

    try {
      await webpush.sendNotification(db.subscription, payload);
      results.push({ task: task.task, status: 'sent' });
    } catch (err) {
      // A 410/404 usually means the subscription expired - clear it so we
      // stop trying to push to a dead endpoint.
      if (err.statusCode === 404 || err.statusCode === 410) {
        db.subscription = null;
        saveDb(db);
      }
      results.push({ task: task.task, status: 'failed', error: err.message });
    }
  }

  res.json({ message: 'Checked due tasks', currentDay, currentTime, results });
});

app.listen(PORT, () => {
  console.log(`Reminder backend running on http://localhost:${PORT}`);
});
