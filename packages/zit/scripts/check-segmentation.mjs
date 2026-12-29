// Run after pnpm build or copy into a clean tarball consumer with the peer installed.
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { removeBackground } from '@takazudo/zudo-image-tweaker/product-photo';
globalThis.fetch = () => {
  throw new Error('Offline inference attempted a network request');
};
const w = 512,
  h = 448,
  n = w * h;
const subjects = {
  bottle:
    '<rect x="214" y="48" width="84" height="71" rx="8" fill="#223742"/><path fill="url(#blue)" d="M218 103H294V126Q294 140 320 150Q342 160 342 192V374Q342 395 321 395H191Q170 395 170 374V192Q170 160 192 150Q218 140 218 126Z"/><rect x="170" y="202" width="172" height="119" fill="#f7f5e5"/><circle cx="256" cy="262" r="37" fill="#bb4227"/>',
  mug: '<ellipse cx="358" cy="224" rx="66" ry="76" fill="none" stroke="#bc341b" stroke-width="26"/><path fill="#da4923" d="M100 116H342L328 332Q322 362 292 362H150Q120 362 114 332Z"/><ellipse cx="221" cy="116" rx="121" ry="26" fill="#82230d" stroke="#ed613d" stroke-width="9"/>',
  module:
    '<rect x="127" y="43" width="258" height="362" rx="8" fill="url(#gray)" stroke="#555" stroke-width="3"/>' +
    [175, 255, 335]
      .flatMap((x) =>
        [102, 200, 295].map(
          (y) =>
            `<circle cx="${x}" cy="${y}" r="30" fill="#333"/><circle cx="${x - 3}" cy="${y - 3}" r="25" fill="#222"/><path d="M${x} ${y} l-6 -21" stroke="white" stroke-width="4"/><circle cx="${x}" cy="${y + 44}" r="6" fill="#ae3211"/>`,
        ),
      )
      .join(''),
};
subjects.cable =
  '<rect x="92" y="112" width="195" height="224" rx="24" fill="#303241"/><path d="M280 215C430 203 377 301 460 330" fill="none" stroke="#111111" stroke-width="5"/>';
const backgrounds = { studio: '#fff', gradient: 'url(#gray)', clutter: 'url(#tile)' };
const svg = (s) =>
  Buffer.from(
    `<svg width="512" height="448" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="blue"><stop stop-color="#123a5a"/><stop offset=".3" stop-color="#42abc4"/><stop offset="1" stop-color="#133758"/></linearGradient><linearGradient id="gray" x2="1" y2="1"><stop stop-color="#fafafa"/><stop offset="1" stop-color="#979690"/></linearGradient><pattern id="tile" width="120" height="68" patternUnits="userSpaceOnUse"><rect width="120" height="68" fill="#d8cbbc"/><path d="M0 0H120V68H0Z" stroke="#84725a" fill="none" stroke-width="5"/></pattern></defs>${s}</svg>`,
  );
// Mean absolute alpha error within two pixels of a known silhouette.
function edge(mask, truth) {
  let sum = 0,
    count = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const adjacent = [truth[i - 2], truth[i + 2], truth[i - 2 * w], truth[i + 2 * w]];
      if (Math.max(...adjacent) - Math.min(...adjacent) > 128) {
        sum += Math.abs(mask[i] - truth[i]) / 255;
        count++;
      }
    }
  return sum / count;
}
function score(m, gt) {
  let intersection = 0,
    union = 0;
  for (let i = 0; i < n; i++) {
    const x = m[i] >= 128,
      y = gt[i] >= 128;
    intersection += x && y;
    union += x || y;
  }
  return intersection / union;
}
for (const [name, s] of Object.entries(subjects)) {
  const gt = await sharp(svg(s)).extractChannel(3).raw().toBuffer();
  for (const [bg, fill] of Object.entries(backgrounds)) {
    const rgb = await sharp(
      svg(
        `<rect width="512" height="448" fill="${fill}"/>${bg === 'clutter' ? '<path d="M0 320H512V448H0Z" fill="#957859"/>' : ''}${s}`,
      ),
    )
      .removeAlpha()
      .raw()
      .toBuffer();

    const image = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
      .png()
      .toBuffer();
    const start = performance.now();
    const cutout = await removeBackground(image);
    const ms = Math.round(performance.now() - start);
    const { data, info } = await sharp(cutout)
      .extractChannel(3)
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, w);
    assert.equal(info.height, h);
    if (name === 'cable') {
      // Score the exposed lead separately so a perfect body cannot mask a missing wire.
      let total = 0,
        retained = 0,
        spill = 0,
        sum = 0;
      for (let i = 0; i < n; i++) {
        if (i % w < 290) continue;
        if (gt[i] >= 128) {
          total++;
          sum += data[i];
          if (data[i] >= 128) retained++;
        } else if (data[i] >= 128) spill++;
      }
      const recall = retained / total;
      const precision = retained / (retained + spill);
      console.log(bg, { total, retained, spill, meanAlpha: (sum / total).toFixed(2) });
      assert(total > 1000, 'Missing exposed cable in reference');
      assert(recall >= 0.95, 'Lost more than 5% of exposed cable');
      assert(precision >= 0.95, 'Excess background near exposed cable');
      assert(sum / total >= 220, 'Cable faded despite mask overlap');
    }
    const iou = score(data, gt);
    const error = edge(data, gt);
    console.log(name, bg, { iou: iou.toFixed(3), edgeError: error.toFixed(3), ms });
    assert(iou >= 0.95, 'Foreground overlap below 95%');
    assert(error < 0.3, 'Excessive alpha error around true edges');
  }
}
