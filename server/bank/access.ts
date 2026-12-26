import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/** Checks the token Cloudflare Access adds to every request it lets through. */
export function accessVerifier(teamDomain: string, audience: string, keys?: JWTVerifyGetKey) {
  const issuer = `https://${teamDomain}`;
  const jwks = keys ?? createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  return async (token: string | undefined): Promise<boolean> => {
    if (!token) return false;
    try {
      await jwtVerify(token, jwks, { issuer, audience, algorithms: ['RS256'] });
      return true;
    } catch {
      return false;
    }
  };
}
