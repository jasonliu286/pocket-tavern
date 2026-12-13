export default async (req) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-access-password',
  };

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const requiredPassword = process.env.ACCESS_PASSWORD;
  if (requiredPassword) {
    const provided = req.headers.get('x-access-password') || '';
    if (provided !== requiredPassword) {
      return new Response(JSON.stringify({ error: '访问密码错误或未填写' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  try {
    const payload = await req.json();
    const { targetUrl, method = 'POST', headers = {}, body } = payload || {};

    if (!targetUrl || typeof targetUrl !== 'string' || !/^https?:\/\//i.test(targetUrl)) {
      return new Response(JSON.stringify({ error: '无效的目标接口地址' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 剥离可能导致上游拒绝的浏览器头
    const forwardHeaders = { ...headers };
    delete forwardHeaders['host'];
    delete forwardHeaders['origin'];
    delete forwardHeaders['referer'];

    const upstream = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });

    const responseHeaders = new Headers(corsHeaders);
    const contentType = upstream.headers.get('content-type');
    if (contentType) responseHeaders.set('Content-Type', contentType);
    responseHeaders.set('Cache-Control', 'no-cache, no-transform');

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : '代理请求失败',
      }),
      {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
};
