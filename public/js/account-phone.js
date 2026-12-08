// "Log In With Your Mobile Number" on the My Account page: the customer
// proves the number with an OTP, and the server adds it to this account, so
// a later OTP login opens the same account as their Google login.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js';
import { getAuth, signOut } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';
import { setupPhoneOtp } from '/js/phone-otp.js';

const card = document.getElementById('phoneLinkCard');
const otp = card && card.querySelector('[data-otp]');

if (otp) {
  const auth = getAuth(initializeApp(JSON.parse(card.dataset.config), 'account-phone'));
  auth.languageCode = document.documentElement.lang === 'hi' ? 'hi' : 'en';
  setupPhoneOtp(otp, {
    auth,
    onVerified: async (user) => {
      const res = await fetch('/api/customer/link-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: await user.getIdToken() }),
      });
      const data = await res.json().catch(() => ({}));
      await signOut(auth).catch(() => {});
      if (!res.ok) throw new Error(data.error || 'Could not add the mobile number. Please try again.');
      window.location.reload();
    },
  });
}
