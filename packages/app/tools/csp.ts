/**
 * Content Security Policy (plan section 3): only the app's own origin, plus 'wasm-unsafe-eval',
 * which WebAssembly needs. One definition for the dev server, the `_headers` file and the meta tag.
 */
export type CspTarget = 'header' | 'meta' | 'dev';

/** Vite adds this nonce to the inline scripts and styles that exist only in development. */
export const DEV_NONCE = 'aptio-dev';

export function cspDirectives(target: CspTarget): Record<string, string[]> {
  const own = ["'self'"];
  const dev = target === 'dev' ? [`'nonce-${DEV_NONCE}'`] : [];
  return {
    'default-src': ["'none'"],
    'script-src': [...own, "'wasm-unsafe-eval'", ...dev],
    'style-src': [...own, ...dev],
    'img-src': own,
    'font-src': own,
    'connect-src': own,
    'worker-src': own,
    'manifest-src': own,
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
    // Browsers ignore frame-ancestors in a meta tag and log an error for it.
    ...(target === 'meta' ? {} : { 'frame-ancestors': ["'none'"] }),
  };
}

export function cspText(target: CspTarget): string {
  return Object.entries(cspDirectives(target)).map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), payment=()',
};

/** Contents of `_headers`, the format Netlify, Cloudflare Pages and others read. */
export function headersFile(): string {
  const all = { 'Content-Security-Policy': cspText('header'), ...SECURITY_HEADERS };
  const lines = ['/*', ...Object.entries(all).map(([k, v]) => `  ${k}: ${v}`)];
  for (const path of ['/', '/index.html', '/sw.js']) lines.push(path, '  Cache-Control: no-cache');
  lines.push('/assets/*', '  Cache-Control: public, max-age=31536000, immutable');
  return lines.join('\n') + '\n';
}
