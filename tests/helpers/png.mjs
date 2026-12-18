import { deflateSync } from 'node:zlib';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length); body.copy(result, 4);
  result.writeUInt32BE(crc32(body), result.length - 4);
  return result;
}
export function rgbPNG(width, height, animated = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * (width * 3 + 1) + 1 + x * 3 + 2] = 255;
  if (animated) {
    const animation = Buffer.alloc(8), control = Buffer.alloc(26);
    animation.writeUInt32BE(2);
    control.writeUInt32BE(width,4); control.writeUInt32BE(height,8); control.writeUInt16BE(25,20);
    const next = Buffer.from(control); next.writeUInt32BE(1);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('acTL',animation),
      chunk('fcTL',control),chunk('IDAT',deflateSync(pixels)),chunk('fcTL',next),
      chunk('fdAT',Buffer.concat([Buffer.from([0,0,0,2]),deflateSync(Buffer.alloc(pixels.length))])),chunk('IEND',Buffer.alloc(0))]);
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
