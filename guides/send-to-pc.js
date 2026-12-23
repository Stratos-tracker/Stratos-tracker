/* "Send this to my PC": Stratos tracks from the PC that runs the simulator, and phone visitors aren't at it. */
document.querySelectorAll('[data-send-pc]').forEach(button => button.addEventListener('click', async () => {
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) { await navigator.share({ title: document.title, url }); return; }
    await navigator.clipboard.writeText(url);
    button.textContent = 'Link copied';
  } catch (error) {
    // Closing the share sheet is not a failure; an in-app browser (TikTok, Instagram) can have neither way.
    if (error.name !== 'AbortError') button.textContent = 'On your PC, open stratos-tracker.com';
  }
}));
