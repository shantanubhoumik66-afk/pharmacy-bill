/* In-app document scanner: live camera preview with a guide frame, capture, a light
   "document" enhancement, and a Use / Retake step. Returns a Blob (the photo), or null if
   cancelled, or {error:'camera'} if the camera could not be opened (caller falls back). */
'use strict';

function scannerAvailable() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext); }

/* grayscale + gentle contrast so the bill reads like a scan (helps the AI and the eye) */
function enhanceDoc(ctx, w, h) {
  try {
    const im = ctx.getImageData(0, 0, w, h), d = im.data, contrast = 1.3, bright = -12;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let v = (g - 128) * contrast + 128 + bright;
      d[i] = d[i + 1] = d[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    ctx.putImageData(im, 0, 0);
  } catch (e) {}
}

function openScanner() {
  return new Promise(async resolve => {
    const ov = document.createElement('div');
    ov.className = 'scanov';
    ov.innerHTML = `
      <div class="scstage">
        <video id="scVid" playsinline autoplay muted></video>
        <canvas id="scShot" style="display:none"></canvas>
        <div class="scframe" id="scFrame"></div>
      </div>
      <div class="schint" id="scHint">Fit the whole bill inside the lines · flat · good light</div>
      <div class="scbar" id="scBar">
        <button class="scbtn ghost" id="scCancel">Cancel</button>
        <button class="scshutter" id="scCap" aria-label="Capture"></button>
        <label class="scenh"><input type="checkbox" id="scEnh" checked> Sharpen</label>
      </div>
      <div class="scbar" id="scBar2" style="display:none">
        <button class="scbtn ghost" id="scRetake">↺ Retake</button>
        <button class="scbtn use" id="scUse">✓ Use this</button>
      </div>`;
    document.body.appendChild(ov);
    let stream = null, done = false;
    const stop = () => { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } };
    const close = v => { if (done) return; done = true; stop(); ov.remove(); resolve(v); };
    const vid = ov.querySelector('#scVid'), shot = ov.querySelector('#scShot');

    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2400 }, height: { ideal: 2400 } }, audio: false });
    } catch (e) { ov.remove(); return resolve({ error: 'camera' }); }
    vid.srcObject = stream;
    try { await vid.play(); } catch (e) {}

    ov.querySelector('#scCancel').onclick = () => close(null);

    ov.querySelector('#scCap').onclick = () => {
      const w = vid.videoWidth || 1280, h = vid.videoHeight || 960;
      shot.width = w; shot.height = h;
      const cx = shot.getContext('2d');
      cx.drawImage(vid, 0, 0, w, h);
      if (ov.querySelector('#scEnh').checked) enhanceDoc(cx, w, h);
      vid.style.display = 'none'; shot.style.display = 'block';
      ov.querySelector('#scFrame').style.display = 'none';
      ov.querySelector('#scBar').style.display = 'none';
      ov.querySelector('#scBar2').style.display = 'flex';
      ov.querySelector('#scHint').textContent = 'Readable? Use it, or retake.';
    };
    ov.querySelector('#scRetake').onclick = () => {
      shot.style.display = 'none'; vid.style.display = 'block';
      ov.querySelector('#scFrame').style.display = 'block';
      ov.querySelector('#scBar2').style.display = 'none';
      ov.querySelector('#scBar').style.display = 'flex';
      ov.querySelector('#scHint').textContent = 'Fit the whole bill inside the lines · flat · good light';
    };
    ov.querySelector('#scUse').onclick = () => {
      shot.toBlob(b => close(b || { error: 'capture' }), 'image/jpeg', 0.92);
    };
  });
}

window.Scanner = { open: openScanner, available: scannerAvailable };
