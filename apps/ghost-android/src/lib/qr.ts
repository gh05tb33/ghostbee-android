/** QR matrix → one SVG path (`M x y h1 v1 h-1 z` per dark module), error correction M. */
import { create } from 'qrcode/lib/core/qrcode';

export function qrPath(text: string): { size: number; d: string } {
  const { size, data } = create(text, { errorCorrectionLevel: 'M' }).modules;
  let d = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (data[y * size + x]) d += `M${x} ${y}h1v1h-1z`;
  }
  return { size, d };
}
