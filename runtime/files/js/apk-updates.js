(() => {
  'use strict';

  const bridge = window.CoreNursingAndroid;
  const panel = document.getElementById('updatePanel');
  if (!panel || !nativeHasCapability('apk-channel-v1') ||
      typeof bridge?.checkForApkUpdate !== 'function' ||
      typeof bridge.installApkUpdate !== 'function') return;

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Download APK update';
  button.hidden = true;

  const status = document.createElement('p');
  status.className = 'note';
  status.setAttribute('role', 'status');
  status.hidden = true;
  panel.append(button, status);

  const originalCheck = checkForUpdates;
  checkForUpdates = function (manual) {
    if (manual) bridge.checkForApkUpdate();
    return originalCheck(manual);
  };

  button.addEventListener('click', () => {
    if (memory.exams?.active) {
      status.textContent = 'Finish your current exam before installing an APK update.';
      return;
    }
    bridge.installApkUpdate();
  });

  window.CoreNursingApkUpdate = {
    receive(event) {
      const available = typeof event.version === 'string' && Number.isSafeInteger(event.size);
      const busy = event.state === 'checking' || event.state === 'downloading';
      button.disabled = busy;
      button.hidden = !available;
      status.hidden = false;
      status.textContent = event.message || '';
      if (available) {
        const size = event.size >= 1024 * 1024
          ? (event.size / (1024 * 1024)).toFixed(1) + ' MB'
          : Math.ceil(event.size / 1024) + ' KB';
        button.textContent = 'Download APK ' + event.version + ' · ' + size;
        if (event.state === 'available') {
          status.textContent = event.patch
            ? 'A smaller APK patch is available. Android will ask you to confirm installation.'
            : 'Android will ask you to confirm installation.';
        }
      }
    }
  };
})();
