const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const MAX_MS = 5 * 60 * 1000;

/** Records the game canvas on the device. Nothing is uploaded. */
export class Recorder {
  static get supported() {
    return typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  }

  start(canvas) {
    this.chunks = [];
    this.stream = canvas.captureStream(30);
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.mr = new MediaRecorder(this.stream, { ...(type && { mimeType: type }), videoBitsPerSecond: 5_000_000 });
    this.mr.ondataavailable = (e) => { if (e.data?.size) this.chunks.push(e.data); };
    this.mr.start(1000);
    this.timer = setTimeout(() => this.mr?.state === 'recording' && this.mr.stop(), MAX_MS);
  }

  /** Resolves to a File, or null when nothing usable was captured. */
  async stop() {
    const { mr } = this;
    if (!mr) return null;
    clearTimeout(this.timer);
    if (mr.state !== 'inactive') {
      await new Promise((ok) => { mr.onstop = ok; setTimeout(ok, 3000); mr.stop(); });
    }
    this.stream.getTracks().forEach((t) => t.stop());
    this.mr = null;
    if (!this.chunks.length) return null;
    const type = (mr.mimeType || 'video/mp4').split(';')[0];
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = `籃球_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
    return new File(this.chunks, name, { type });
  }
}

/** iPad: the share sheet offers 儲存影片. Elsewhere: a normal download. */
export async function saveVideo(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
