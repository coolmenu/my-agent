const encoder = new TextEncoder();
const decoder = new TextDecoder();

function isContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/** Keep the longest prefix of s whose UTF-8 byte length is <= limitBytes. */
export function utf8SafePrefix(s: string, limitBytes: number): string {
  if (limitBytes <= 0) return "";
  const bytes = encoder.encode(s);
  if (limitBytes >= bytes.length) return s;
  let cut = limitBytes;
  while (cut > 0 && isContinuationByte(bytes[cut]!)) {
    cut -= 1;
  }
  return decoder.decode(bytes.subarray(0, cut));
}
