function configureAndroidLaunch() {
  const platform = navigator.userAgentData?.platform;
  if (platform !== 'Android' && !/Android/i.test(navigator.userAgent)) return;

  const root = document.documentElement;
  root.dataset.android = '';
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = './android.webmanifest';
  document.head.append(manifest);

  const isFullscreen = () => document.fullscreenElement || window.matchMedia('(display-mode: fullscreen)').matches;
  if (isFullscreen() || !document.fullscreenEnabled || !root.requestFullscreen) return;

  let waitingForTap = true;
  function stopWaiting() {
    waitingForTap = false;
    document.removeEventListener('click', firstTap, true);
  }
  async function enterFullscreen() {
    try {
      await root.requestFullscreen({navigationUI: 'hide'});
      stopWaiting();
    } catch {
      // An embedded browser may block fullscreen. Leave the normal game controls usable.
    }
  }
  function firstTap(event) {
    if (!event.isTrusted) return;
    stopWaiting();
    // The existing fullscreen button handles its own click, including any browser-specific help.
    if (!isFullscreen() && !event.target.closest?.('[data-action="toggle-fullscreen"]')) void enterFullscreen();
  }
  document.addEventListener('click', firstTap, true);

  // Some browser configurations already allow fullscreen without a gesture.
  async function enterIfPermitted() {
    if (!navigator.userActivation?.isActive) {
      try {
        const permission = await navigator.permissions?.query({name: 'fullscreen', allowWithoutGesture: true});
        if (permission?.state !== 'granted') return;
      } catch {
        return;
      }
    }
    if (waitingForTap && !isFullscreen()) await enterFullscreen();
  }
  void enterIfPermitted();
}

configureAndroidLaunch();
