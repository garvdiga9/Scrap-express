// Mobile number + OTP with Firebase phone sign-in, for the pieces drawn by
// views/partials/phone-otp.ejs: logging in, adding a mobile number to an
// account, and confirming an account deletion.
//   setupPhoneOtp(root, { auth, onVerified: async (user) => {...} })
// onVerified gets the signed-in Firebase user; if it throws, its message is
// shown and the customer can try again.
import { RecaptchaVerifier, signInWithPhoneNumber } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';

const WAIT_SECONDS = 30;

// Firebase error codes, translated into something a customer can act on.
export const OTP_MESSAGES = {
  'auth/invalid-phone-number': 'That mobile number doesn\'t look right. Please check it and try again.',
  'auth/too-many-requests': 'Too many attempts from this device. Please wait a few minutes and try again.',
  'auth/quota-exceeded': 'We can\'t send OTPs right now. Please try again later or log in with Google.',
  'auth/invalid-verification-code': 'That OTP is incorrect. Please check the code and try again.',
  'auth/code-expired': 'That OTP has expired. Please ask for a new code.',
  'auth/missing-verification-code': 'Please enter the 6-digit OTP.',
  'auth/network-request-failed': 'Network problem. Please check your connection and try again.',
  'auth/captcha-check-failed': 'The security check failed. Please try again.',
  'auth/operation-not-allowed': 'Mobile number login isn\'t switched on yet. Please log in with Google.',
  'auth/billing-not-enabled': 'Mobile number login isn\'t available yet. Please log in with Google.',
  'auth/unauthorized-domain': 'Login isn\'t enabled for this website address yet. Please contact us.',
};

export function setupPhoneOtp(root, { auth, onVerified }) {
  const q = (name) => root.querySelector(`[data-otp-${name}]`);
  const alertBox = q('alert');
  const phoneForm = q('phone');
  const codeForm = q('code');
  const numberInput = q('number');
  const codeInput = q('input');
  const sendBtn = q('send');
  const verifyBtn = q('verify');
  const resendBtn = q('resend');
  const waitNote = q('wait');
  const secondsOut = q('seconds');
  const recaptchaBox = root.querySelector('[id$="Recaptcha"]');
  const sendLabel = sendBtn.textContent;
  const verifyLabel = root.dataset.verifyLabel || verifyBtn.textContent;

  let recaptcha = null;
  let confirmation = null;
  let digits = '';
  let timer = null;

  function showError(err) {
    alertBox.textContent = (err && OTP_MESSAGES[err.code]) || (err && err.message) || 'Something went wrong. Please try again.';
    alertBox.className = 'form-alert error';
    alertBox.hidden = false;
  }

  function startWait() {
    clearInterval(timer);
    let left = WAIT_SECONDS;
    secondsOut.textContent = left;
    waitNote.hidden = false;
    resendBtn.hidden = true;
    timer = setInterval(() => {
      left -= 1;
      secondsOut.textContent = left;
      if (left <= 0) {
        clearInterval(timer);
        waitNote.hidden = true;
        resendBtn.hidden = false;
      }
    }, 1000);
  }

  // Invisible reCAPTCHA is Firebase's built-in protection against bots
  // sending paid SMS; it only shows a challenge if traffic looks suspicious.
  async function sendCode() {
    if (!recaptcha) recaptcha = new RecaptchaVerifier(auth, recaptchaBox, { size: 'invisible' });
    try {
      confirmation = await signInWithPhoneNumber(auth, `+91${digits}`, recaptcha);
    } catch (err) {
      // A used or failed reCAPTCHA can't be reused; start fresh next time.
      recaptcha.clear();
      recaptcha = null;
      throw err;
    }
    q('label').textContent = `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    startWait();
  }

  phoneForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    digits = numberInput.value.replace(/\D/g, '').slice(-10);
    if (!/^[6-9][0-9]{9}$/.test(digits)) {
      showError({ code: 'auth/invalid-phone-number' });
      numberInput.focus();
      return;
    }
    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending OTP…';
    try {
      await sendCode();
      phoneForm.hidden = true;
      codeForm.hidden = false;
      codeInput.focus();
    } catch (err) {
      showError(err);
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = sendLabel;
    }
  });

  codeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const code = codeInput.value.replace(/\D/g, '');
    if (code.length !== 6) {
      showError({ code: 'auth/missing-verification-code' });
      codeInput.focus();
      return;
    }
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Checking…';
    try {
      const { user } = await confirmation.confirm(code);
      clearInterval(timer);
      await onVerified(user);
    } catch (err) {
      showError(err);
      verifyBtn.disabled = false;
      verifyBtn.textContent = verifyLabel;
    }
  });

  resendBtn.addEventListener('click', async () => {
    alertBox.hidden = true;
    resendBtn.disabled = true;
    try {
      await sendCode();
      codeInput.value = '';
      codeInput.focus();
      alertBox.textContent = 'A new code is on its way.';
      alertBox.className = 'form-alert success';
      alertBox.hidden = false;
    } catch (err) {
      showError(err);
    } finally {
      resendBtn.disabled = false;
    }
  });

  q('change').addEventListener('click', () => {
    clearInterval(timer);
    confirmation = null;
    codeInput.value = '';
    codeForm.hidden = true;
    phoneForm.hidden = false;
    alertBox.hidden = true;
    numberInput.focus();
  });
}
