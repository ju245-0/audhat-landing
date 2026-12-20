// Deployment settings read from the environment (one place, so they can be tested without starting the server).

const truthy = (v) => ['1', 'true'].includes(String(v ?? '').trim().toLowerCase());

/**
 * Dev mode only when it is asked for explicitly (AUDHAT_DEV=1, set by `npm run server:start-dev`). A missing NODE_ENV is NOT dev mode.
 * NODE_ENV=production always wins: the dev flag is ignored there.
 */
export const isDevMode = (env = process.env) => truthy(env.AUDHAT_DEV) && env.NODE_ENV !== 'production';

export const MIN_PEPPER_LENGTH = 32;

/** Startup guard: null when fine, otherwise a message (Korean + English) that explains why the server must not start. */
export function startupProblem(env = process.env) {
  if (isDevMode(env)) return null;
  const pepper = env.AUDHAT_TOKEN_PEPPER ?? '';
  if (pepper.length < MIN_PEPPER_LENGTH) {
    return `AUDHAT_TOKEN_PEPPER가 비어 있거나 ${MIN_PEPPER_LENGTH}자보다 짧아서 서버를 시작하지 않아요. 길고 무작위인 값을 정해 환경변수로 주세요(한 번 정하면 바꾸지 마세요). `
      + `/ Refusing to start: AUDHAT_TOKEN_PEPPER is empty or shorter than ${MIN_PEPPER_LENGTH} characters. Set a long random value and never change it. (Local development only: AUDHAT_DEV=1.)`;
  }
  return null;
}

/** AUDHAT_HSTS=1 (or true) turns the Strict-Transport-Security header on. Default off. */
export const hstsEnabled = (env = process.env) => truthy(env.AUDHAT_HSTS);
export const HSTS_VALUE = 'max-age=31536000';
