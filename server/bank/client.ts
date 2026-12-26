import { createSign } from 'node:crypto';

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Short-lived RS256 token that Enable Banking expects on every request. */
export function signJwt(appId: string, privateKey: string, now = Math.floor(Date.now() / 1000)): string {
  const data = `${b64({ typ: 'JWT', alg: 'RS256', kid: appId })}.${b64({
    iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp: now + 3600,
  })}`;
  return `${data}.${createSign('RSA-SHA256').update(data).sign(privateKey, 'base64url')}`;
}

export type Api = <T>(path: string, body?: object) => Promise<T>;

export function createApi(appId: string, privateKey: string, baseUrl = 'https://api.enablebanking.com'): Api {
  return async <T>(path: string, body?: object): Promise<T> => {
    const res = await fetch(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${signJwt(appId, privateKey)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Enable Banking ${res.status} on ${path.split('?')[0]}: ${(await res.text()).slice(0, 300)}`);
    return res.json() as Promise<T>;
  };
}
