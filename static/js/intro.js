// Plays the Argus intro once per browser session, then shows the login page.
// Also wires the password show/hide button.
(function () {
  'use strict';

  var username = document.getElementById('username');

  /* ---------- login form helpers ---------- */
  var password = document.getElementById('password');
  var eye = document.getElementById('togglePassword');
  if (password && eye) {
    eye.addEventListener('click', function () {
      var show = password.type === 'password';
      password.type = show ? 'text' : 'password';
      eye.setAttribute('aria-pressed', show ? 'true' : 'false');
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  }

  /* ---------- intro splash ---------- */
  var intro = document.getElementById('intro');
  var video = document.getElementById('introVideo');
  var skip = document.getElementById('skipIntro');
  if (!intro || !video || !skip) { return; }

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seen = false;
  try { seen = sessionStorage.getItem('introSeen') === '1'; } catch (e) { /* storage blocked */ }

  var finished = false;
  function endIntro() {
    if (finished) { return; }
    finished = true;
    try { sessionStorage.setItem('introSeen', '1'); } catch (e) { /* ignore */ }
    intro.classList.add('fade-out');
    setTimeout(function () {
      intro.hidden = true;
      if (username) { username.focus(); }
    }, 400);
  }

  if (seen || reduceMotion) {
    if (username) { username.focus(); }
    return;
  }

  intro.hidden = false;
  skip.addEventListener('click', endIntro);
  video.addEventListener('ended', endIntro);
  video.addEventListener('error', endIntro);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { endIntro(); }
  });

  // If the video has not started within 4 seconds, do not block the login page.
  var started = false;
  video.addEventListener('playing', function () { started = true; });
  setTimeout(function () { if (!started) { endIntro(); } }, 4000);

  var attempt = video.play();
  if (attempt && attempt.catch) { attempt.catch(endIntro); }   // autoplay blocked
})();
