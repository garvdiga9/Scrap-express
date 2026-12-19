// Slows down password guessing on the admin login. Only failed attempts count,
// and a successful login clears them for that connection.
//  - per connection (IP): 5 wrong passwords in 15 minutes → locked for the
//    rest of that window.
//  - per username: 20 in 15 minutes from anywhere, so guesses spread over
//    many connections are capped too, while the real admin (on a different
//    connection) is rarely locked out by someone else's guessing.
// Kept in memory: the site runs as one server, and a restart only resets it.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 5;
const MAX_PER_USERNAME = 20;
const MAX_KEYS = 10000;

const failures = new Map(); // key → [timestamps]

function recent(key, now) {
  const times = (failures.get(key) || []).filter((t) => t > now - WINDOW_MS);
  if (times.length) failures.set(key, times); else failures.delete(key);
  return times;
}

const keysFor = (ip, username) => [`ip:${ip}`, `user:${String(username || '').trim().toLowerCase()}`];

// Seconds until another attempt is allowed, or 0 if it is allowed now.
function retryAfter(ip, username, now = Date.now()) {
  const [ipKey, userKey] = keysFor(ip, username);
  const waits = [[ipKey, MAX_PER_IP], [userKey, MAX_PER_USERNAME]].map(([key, max]) => {
    const times = recent(key, now);
    return times.length >= max ? times[times.length - max] + WINDOW_MS - now : 0;
  });
  return Math.ceil(Math.max(...waits) / 1000);
}

function recordFailure(ip, username, now = Date.now()) {
  if (failures.size > MAX_KEYS) failures.clear();
  keysFor(ip, username).forEach((key) => failures.set(key, [...recent(key, now), now]));
  const [ipKey, userKey] = keysFor(ip, username);
  if (recent(ipKey, now).length === MAX_PER_IP) suspicious(`${MAX_PER_IP} wrong passwords in a row from one connection (${ip}), last tried "${String(username).slice(0, 40)}". That connection is locked for 15 minutes.`, `ip:${ip}`, now);
  if (recent(userKey, now).length === MAX_PER_USERNAME) suspicious(`${MAX_PER_USERNAME} wrong passwords for the login "${String(username).slice(0, 40)}" in 15 minutes, from several connections. Someone may be trying to break in.`, userKey, now);
}

// Suspicious activity: logged, and an important alert to the owner (push
// notification and email), at most once an hour for the same connection or login.
const ALERT_GAP_MS = 60 * 60 * 1000;
const alerted = new Map();
function suspicious(what, key, now) {
  console.warn(`SECURITY: ${what}`);
  if (process.env.NODE_ENV === 'test') return;
  if (alerted.get(key) > now - ALERT_GAP_MS) return;
  alerted.set(key, now);
  if (alerted.size > 1000) alerted.clear();
  const push = require('./push'); // loaded here: push loads the database
  push.quietly(push.notifyAdmins({
    important: true, title: 'Login attempts blocked 🔒', body: what, url: '/admin.html', tag: `security-${key}`,
  }));
}

function recordSuccess(ip) {
  failures.delete(`ip:${ip}`);
}

module.exports = {
  retryAfter, recordFailure, recordSuccess, WINDOW_MS, MAX_PER_IP, MAX_PER_USERNAME,
};
