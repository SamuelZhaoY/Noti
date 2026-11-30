import { createServer, type Server } from 'node:http';

const TEXT = `
  <h1>3. Data model</h1>
  <p id="first">Dictionaries preserve insertion order, meaning that keys will be produced in the
    same order they were added <b>sequentially</b> over the dictionary.</p>
  <p id="second">Replacing an existing key does not change the order.</p>
  <p>See <a id="link" href="/other">Dictionary displays</a> for details.</p>`;

const layout = (body: string, head = '') => `<!doctype html><html><head><meta charset="utf-8">
  <title>Data model</title><meta property="og:site_name" content="Python Docs">${head}
  <style>body { margin: 0; padding: 120px 40px 900px; font: 18px/1.6 sans-serif; }</style>
  </head><body>${body}</body></html>`;

const pages: Record<string, { html: string; headers?: Record<string, string> }> = {
  '/doc': { html: layout(TEXT) },
  '/other': { html: layout('<p id="first">This is another page with its own text.</p>') },
  '/strict': {
    html: layout(TEXT),
    headers: {
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-src 'none'; require-trusted-types-for 'script'",
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  },
  // Tries to take over the keyboard and to restyle everything.
  '/hostile': {
    html: layout(
      `${TEXT}<script>
        window.keys = [];
        for (const type of ['keydown', 'keypress', 'keyup']) {
          window.addEventListener(type, (e) => { window.keys.push(e.key); e.preventDefault(); }, true);
        }
      </script>`,
      '<style>* { color: red !important; } div, button, iframe { display: none !important; }</style>',
    ),
  },
  '/late': {
    html: layout(`<div id="root">Loading</div><script>
      setTimeout(() => { document.getElementById('root').innerHTML = ${JSON.stringify(TEXT)}; }, 1200);
    </script>`),
  },
  '/app': {
    html: layout(`<div id="root"></div><script>
      const views = { '/app': ${JSON.stringify(TEXT)}, '/app/two': '<p id="first">Second view text.</p>' };
      window.go = (path) => { history.pushState({}, '', path); draw(); };
      window.draw = () => { document.getElementById('root').innerHTML = views[location.pathname]; };
      window.addEventListener('popstate', draw);
      draw();
    </script>`),
  },
};
pages['/app/two'] = pages['/app'];

export async function startServer(): Promise<{ server: Server; port: number }> {
  const server = createServer((request, response) => {
    const page = pages[new URL(request.url!, 'http://localhost').pathname];
    response.writeHead(page ? 200 : 404, {
      'Content-Type': 'text/html; charset=utf-8',
      ...page?.headers,
    });
    response.end(page?.html ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return { server, port: (server.address() as { port: number }).port };
}
