import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut,
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';
import { setupPhoneOtp } from '/js/phone-otp.js';

const app = document.getElementById('loginApp');
const alertBox = document.getElementById('loginAlert');
const googleBtn = document.getElementById('googleBtn');

const config = JSON.parse(app.dataset.config);
const next = app.dataset.next || '/account';
const auth = getAuth(initializeApp(config));
auth.languageCode = document.documentElement.lang === 'hi' ? 'hi' : 'en';

// Firebase error codes, translated into something a customer can act on.
const MESSAGES = {
  'auth/popup-closed-by-user': 'The Google window was closed before signing in.',
  'auth/cancelled-popup-request': 'The Google window was closed before signing in.',
  'auth/popup-blocked': 'Your browser blocked the Google window. Please allow pop-ups for this site and try again.',
  'auth/network-request-failed': 'Network problem. Please check your connection and try again.',
  'auth/unauthorized-domain': 'Login isn\'t enabled for this website address yet. Please contact us.',
  'auth/operation-not-allowed': 'This login method isn\'t switched on yet. Please contact us.',
  'auth/invalid-api-key': 'Login isn\'t set up correctly yet. Please contact us.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'Login isn\'t set up correctly yet. Please contact us.',
};

function showError(err) {
  const message = (err && MESSAGES[err.code]) || (err && err.message) || 'Something went wrong. Please try again.';
  alertBox.textContent = message;
  alertBox.className = 'form-alert error';
  alertBox.hidden = false;
}

// Hand the verified Firebase identity to our server, which starts a normal
// 30-day login session. Firebase's own sign-in is then dropped so there is
// only one place the login lives.
async function finishLogin(user) {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/customer/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  let data = {};
  try { data = await res.json(); } catch (err) { /* non-JSON error page */ }
  await signOut(auth).catch(() => {});
  if (!res.ok) throw new Error(data.error || 'Could not sign you in. Please try again.');
  window.location.href = next;
}

googleBtn.addEventListener('click', async () => {
  alertBox.hidden = true;
  googleBtn.disabled = true;
  try {
    const { user } = await signInWithPopup(auth, new GoogleAuthProvider());
    await finishLogin(user);
  } catch (err) {
    showError(err);
    googleBtn.disabled = false;
  }
});

// The phone section is only on the page when phone login is switched on.
const otp = app.querySelector('[data-otp]');
if (otp) setupPhoneOtp(otp, { auth, onVerified: finishLogin });
