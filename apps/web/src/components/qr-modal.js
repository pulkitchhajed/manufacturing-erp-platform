import { openModal, closeModal, esc, toast } from './ui.js';

/**
 * Reusable Mandatory QR + Typed Quantity Modal (PRD v4.0 Q43/Q44/Q45).
 * Supports:
 *  - Wired USB / Bluetooth HID 2D scanner (instant focus)
 *  - Device camera via native BarcodeDetector API (tablet/phone PWA)
 *  - Damaged-label Supervisor Override (photo + reason mandatory)
 */
export function openQrScanModal({ title = 'Verify QR + Type Quantity', defaultQr = '', defaultQty = '', onConfirm }) {
  let stream = null;
  const html = `
    <div class="g">
      <div class="row" style="justify-content:space-between">
        <span class="tg ok">Mandatory Gate: QR + Typed Qty</span>
        <button class="btn sm" id="qr-cam-btn" type="button">Use Camera</button>
      </div>
      <video id="qr-video" class="hidden" autoplay playsinline style="width:100%;max-height:200px;border-radius:10px;background:#000"></video>
      <div><label>Scanned QR Payload (USB/BT scanner or camera)</label><input id="qr-in" value="${esc(defaultQr)}" placeholder="ERP1:LB-2612-00101:XXXXXXXX" autofocus /></div>
      <div><label>Typed Quantity Confirm (required)</label><input id="qr-qty" type="number" step="any" value="${esc(defaultQty)}" placeholder="Enter exact physical qty" /></div>
      <details style="border-top:1px solid var(--line);padding-top:10px">
        <summary class="sm mu" style="cursor:pointer;font-weight:600">Damaged / unreadable label? Supervisor Override</summary>
        <div class="g" style="margin-top:10px">
          <label><input type="checkbox" id="qr-ov" /> Request Supervisor Override (logged &amp; auto-reprint)</label>
          <div><label>Reason</label><input id="qr-ov-reason" placeholder="e.g., Oil-stained / torn sticker" /></div>
          <div><label>Photo Evidence</label><input id="qr-ov-photo" type="file" accept="image/*" capture="environment" /></div>
        </div>
      </details>
      <div class="row" style="justify-content:flex-end">
        <button class="btn" data-close>Cancel</button>
        <button class="btn p" id="qr-ok">Verify &amp; Confirm</button>
      </div>
    </div>`;

  const stopCam = () => {
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  };

  openModal(title, html, (modal) => {
    modal.querySelector('#qr-cam-btn').addEventListener('click', async () => {
      if (!('BarcodeDetector' in window)) {
        toast('Browser lacks native BarcodeDetector; use USB/BT HID scanner or paste payload.', true);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const vid = modal.querySelector('#qr-video');
        vid.srcObject = stream;
        vid.classList.remove('hidden');
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const loop = async () => {
          if (!stream) return;
          const codes = await detector.detect(vid);
          if (codes.length > 0) {
            modal.querySelector('#qr-in').value = codes[0].rawValue;
            toast('QR captured from camera!');
            stopCam();
            vid.classList.add('hidden');
            return;
          }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      } catch (e) {
        toast('Camera permission denied: ' + e.message, true);
      }
    });

    modal.querySelector('#qr-ok').addEventListener('click', async () => {
      const isOverride = modal.querySelector('#qr-ov').checked;
      const typedQty = Number(modal.querySelector('#qr-qty').value);
      const scannedPayload = modal.querySelector('#qr-in').value.trim();
      const overrideReason = modal.querySelector('#qr-ov-reason').value.trim();
      const file = modal.querySelector('#qr-ov-photo').files?.[0];
      const overridePhotoRef = file ? `photo://${file.name}:${file.size}` : '';
      stopCam();
      try {
        await onConfirm({ isOverride, typedQty, scannedPayload, overrideReason, overridePhotoRef });
        closeModal();
      } catch (e) {
        toast(e.message, true);
      }
    });
  });
}
