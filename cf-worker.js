// Cloudflare Worker that serves site/ exactly like Vercel did (vercel.static.json: trailingSlash true, 404.html).
const CONFIG = {
  cleanUrls: false,
  trailingSlash: true,
  redirects: [],
  hidden: [],
  notFoundPage: '/404.html',
  headers: [{ source: /^\/assets\/(.*)$/, headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } }],
};

// Reproduces Vercel's static routing (cleanUrls, trailingSlash, redirects, headers, 404) on Workers static assets.
// Assets are served with html_handling "none" so this script decides every URL exactly like Vercel did.

const NOT_FOUND_TEXT = () => `The page could not be found\n\nNOT_FOUND\n\ncf::${crypto.randomUUID().slice(0, 18)}\n`;

function redirect(location, status = 308) {
  return new Response('Redirecting...\n', {
    status,
    headers: {
      'Content-Type': 'text/plain',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      Location: location,
      Refresh: `0;url=${location}`,
      'Strict-Transport-Security': 'max-age=63072000',
    },
  });
}

function lastSegmentHasDot(p) {
  const seg = p.replace(/\/+$/, '').split('/').pop();
  return seg.includes('.');
}

function normalize(path) {
  let p = path;
  if (CONFIG.trailingSlash === false && p !== '/' && p.endsWith('/')) p = p.replace(/\/+$/, '') || '/';
  if (CONFIG.cleanUrls) {
    if (p.endsWith('.html')) p = p.slice(0, -5);
    if (p === '/index' || p.endsWith('/index')) p = p.slice(0, -6) || '/';
  }
  if (CONFIG.trailingSlash === true) {
    if (p.endsWith('/') && p !== '/' && lastSegmentHasDot(p)) p = p.replace(/\/+$/, '');
    else if (!p.endsWith('/') && !lastSegmentHasDot(p)) p = p + '/';
  }
  return p;
}

function candidates(path) {
  if (CONFIG.cleanUrls) {
    if (path === '/') return ['/index.html'];
    return [path, path + '.html', path + '/index.html'];
  }
  if (path.endsWith('/')) {
    const c = [path + 'index.html'];
    if (CONFIG.trailingSlash == null && path !== '/') c.push(path.slice(0, -1));
    return c;
  }
  return CONFIG.trailingSlash == null ? [path, path + '/index.html'] : [path];
}

function hidden(path) {
  return CONFIG.hidden.some((re) => re.test(path));
}

// Vercel's Content-Type values (Workers assets differ: text/javascript, no charset, empty for unknown).
const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8', mjs: 'application/javascript; charset=utf-8', cjs: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8',
};

function vercelType(file, current) {
  const seg = file.split('/').pop();
  const ext = seg.includes('.') ? seg.split('.').pop().toLowerCase() : '';
  if (TYPES[ext]) return TYPES[ext];
  if (!current) return 'application/octet-stream';
  if (current.startsWith('text/') && !current.includes('charset')) return current + '; charset=utf-8';
  return current;
}

function applyHeaders(res, path, file) {
  const h = new Headers(res.headers);
  if (file && res.status !== 304) h.set('Content-Type', vercelType(file, h.get('Content-Type')));
  for (const rule of CONFIG.headers) if (rule.source.test(path)) for (const [k, v] of Object.entries(rule.headers)) h.set(k, v);
  h.set('Strict-Transport-Security', 'max-age=63072000');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // one address for every page: https, no www (http and www copies split rankings)
    if (url.hostname.endsWith('mydiaryjournal.com') && (url.protocol === 'http:' || url.hostname !== 'mydiaryjournal.com')) {
      return redirect('https://mydiaryjournal.com' + normalize(path) + url.search, 301);
    }

    const target = normalize(path);
    if (target !== path) return redirect(target + url.search);

    const r = CONFIG.redirects.find((x) => x.source === path);
    if (r) return redirect(r.destination, r.permanent ? 308 : 307);

    const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
    for (const c of candidates(path)) {
      if (hidden(c)) continue;
      const res = await env.ASSETS.fetch(new Request(url.origin + c, { method, headers: request.headers }));
      if (res.status === 404) continue;
      const out = applyHeaders(res, path, c);
      out.headers.set('Access-Control-Allow-Origin', '*');
      return out;
    }

    if (CONFIG.notFoundPage) {
      const res = await env.ASSETS.fetch(new Request(url.origin + CONFIG.notFoundPage, { method }));
      const base = new Headers(res.headers);
      base.set('Cache-Control', 'public, max-age=0, must-revalidate');
      const out = applyHeaders(new Response(res.body, { status: 404, headers: base }), path, CONFIG.notFoundPage);
      out.headers.set('Access-Control-Allow-Origin', '*');
      return out;
    }
    const body = method === 'HEAD' ? null : NOT_FOUND_TEXT();
    return applyHeaders(
      new Response(body, {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', 'X-Vercel-Error': 'NOT_FOUND' },
      }),
      path,
    );
  },
};
