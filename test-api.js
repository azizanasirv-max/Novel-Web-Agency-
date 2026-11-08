
async function test() {
  const PORT = 3000;
  console.log(`Testing internal endpoints on port ${PORT}...`);

  async function check(url, method = 'GET', body = null) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}${url}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : null
      });
      console.log(`[${method}] ${url} -> ${res.status} ${res.headers.get('content-type')}`);
      if (res.status !== 200) {
        const text = await res.text();
        console.log(`Response: ${text.slice(0, 100)}`);
      }
    } catch (err) {
      console.error(`[${method}] ${url} -> ERROR: ${err.message}`);
    }
  }

  await check('/api/health');
  await check('/api/auth/ping', 'POST', { test: true });
  await check('/api/auth/request-magic-link', 'POST', { email: 'test@example.com' });
}

test();
