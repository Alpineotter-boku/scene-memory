// Photos sent from a phone: the viewer shows a QR code, the phone opens send.html from it and sends pictures straight
// to this browser (WebRTC through PeerJS; its free public server only introduces the two, the photo goes peer to peer
// or through PeerJS's relay when networks block that). No server of ours.
// shortcut: relies on the free 0.peerjs.com server; run our own PeerServer if it is ever down or slow at a demo
const V = new URL('./vendor/peer/', import.meta.url).href;   // peerjs 1.5.4, qrcode-generator 1.4.4 (both MIT)
const loaded = {};
const script = (f) => loaded[f] ||= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = V + f; s.onload = ok; s.onerror = () => no(new Error(`${f}을 불러오지 못했습니다`));
  document.head.appendChild(s);
});

/** opens the QR box; every photo that arrives goes to onPhoto(blob). Returns nothing; the box closes itself with ✕ */
export async function openPhoneBox(root, onPhoto, toast) {
  const box = document.createElement('div');
  box.className = 'phone-box';
  box.innerHTML = '<div class="phone-card"><button class="phone-x" title="닫기">✕</button><b>휴대폰으로 사진 보내기</b>'
    + '<div class="phone-qr">연결 준비 중…</div><p class="phone-say">휴대폰 카메라로 QR 코드를 비추고, 열린 페이지에서 사진을 고르세요.</p></div>';
  root.appendChild(box);
  for (const t of ['keydown', 'keyup']) box.addEventListener(t, (e) => e.stopPropagation());
  const say = (t) => { box.querySelector('.phone-say').textContent = t; };
  let peer = null;
  const close = () => { peer?.destroy(); box.remove(); };
  box.querySelector('.phone-x').addEventListener('click', close);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });

  try { await Promise.all([script('peerjs.min.js'), script('qrcode.js')]); }
  catch (e) { say(e.message); return; }
  const id = 'scene-memory-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('');
  peer = new window.Peer(id);
  peer.on('open', () => {
    const link = new URL(`send.html?p=${id}`, location.href).href;
    const q = window.qrcode(0, 'M'); q.addData(link); q.make();
    box.querySelector('.phone-qr').title = link;
    box.querySelector('.phone-qr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
  });
  peer.on('error', (e) => say(`연결하지 못했습니다 (${e.type}). 인터넷 연결을 확인하고 다시 열어 주세요.`));
  peer.on('connection', (conn) => {
    conn.on('open', () => say('휴대폰이 연결되었습니다. 사진을 보내 주세요.'));
    conn.on('data', (d) => {
      const b = d?.buf;                         // PeerJS hands an ArrayBuffer back as a Uint8Array
      if (!(b instanceof ArrayBuffer || ArrayBuffer.isView(b))) return;
      conn.send({ ok: true });
      say('사진을 받았습니다. 더 보내도 됩니다.');
      toast('휴대폰에서 사진을 받았습니다');
      onPhoto(new Blob([b], { type: d.type || 'image/jpeg' }));
    });
  });
}
