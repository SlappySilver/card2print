// Card lookup through TCGdex (api.tcgdex.net, assets.tcgdex.net): no key; both hosts send Access-Control-Allow-Origin: *,
// so a page can read the picture's pixels. Browser only (needs Image and a canvas).
const API = 'https://api.tcgdex.net/v2/en';

const getJSON = async (url) => {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'The card service did not answer within 20 s. Try again later.' : 'Could not reach the card service (TCGdex). Check the internet connection and try again.'); }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The card service answered with an error (${r.status}). Try again later.`);
  return r.json();
};

// "base1 4" or "base1-4" -> that card; "4" -> every card numbered 4; anything else -> cards whose name contains the text.
// A set+number that matches nothing falls back to a name search ("Pikachu 2" style names).
// Returns [{ id, name, set, number, imageUrl }]; cards the service has no picture for are left out.
export async function search(text) {
  const t = text.trim();
  if (!t) return [];
  let list = null;
  const sn = t.match(/^([a-z0-9.]+)[\s-]+(\d+)$/i);
  if (sn) {   // newer sets number their cards 001, 002...: "sv01 1" tries sv01-1, then sv01-001
    const c = await getJSON(`${API}/cards/${sn[1]}-${sn[2]}`) ?? (sn[2].length < 3 ? await getJSON(`${API}/cards/${sn[1]}-${sn[2].padStart(3, '0')}`) : null);
    list = c ? [c] : null;
  }
  if (!list) {
    const q = /^\d+$/.test(t) ? 'localId' : 'name';
    list = (await getJSON(`${API}/cards?${q}=${encodeURIComponent(t)}&pagination:page=1&pagination:itemsPerPage=20`)) || [];
  }
  return list.filter((c) => c.image).map((c) => ({
    id: c.id, name: c.name, number: c.localId, set: c.id.slice(0, c.id.length - String(c.localId).length - 1), imageUrl: c.image + '/high.png',
  }));
}

// The card's large picture as { width, height, data } (RGBA bytes). crossOrigin must be set before src, or getImageData throws.
export async function picture(match) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((ok, no) => {
    const late = setTimeout(() => { img.src = ''; no(new Error("The card's picture did not arrive within 20 s. Try again later or pick another card.")); }, 20000);   // same limit as the search
    img.onload = () => { clearTimeout(late); ok(); };
    img.onerror = () => { clearTimeout(late); no(new Error("The card's picture did not load (no connection, or the service has no picture for it). Try again or pick another card.")); };
    img.src = match.imageUrl;
  });
  const cv = document.createElement('canvas');
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const cx = cv.getContext('2d');
  cx.drawImage(img, 0, 0);
  const { data } = cx.getImageData(0, 0, cv.width, cv.height);
  return { width: cv.width, height: cv.height, data };
}
