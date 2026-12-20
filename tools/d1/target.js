// Which D1 database createAdmin.mjs talks to. Pure (the file reader is passed in) so it can be tested.
// --config <wrangler toml> : database name and AUDHAT_SCRYPT_* come from that file, and `-c <file>` is passed to wrangler.
// The production database ("audhat", the default) is refused unless --allow-production is given.
export const PRODUCTION_DB = 'audhat';

const tomlValue = (text, name) => new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, 'm').exec(text)?.[1];

export function resolveTarget({ argv = [], env = {}, readFile }) {
  const i = argv.indexOf('--config');
  const eq = argv.find((a) => a.startsWith('--config='));
  const config = eq ? eq.slice('--config='.length) : i >= 0 ? argv[i + 1] : undefined;
  if ((i >= 0 && (!config || config.startsWith('--'))) || (eq && !config)) throw new Error('--config 뒤에 wrangler 설정 파일 이름이 필요해요 (예: --config wrangler.demo.toml)');
  const file = config ?? 'wrangler.toml';
  const text = readFile(file);
  if (text == null) throw new Error(`설정 파일을 찾을 수 없어요: ${file}`);
  const dbName = config ? tomlValue(text, 'database_name') : (env.AUDHAT_D1_NAME ?? tomlValue(text, 'database_name') ?? PRODUCTION_DB);
  if (!dbName) throw new Error(`${file}에서 database_name을 찾을 수 없어요`);
  const scryptEnv = Object.fromEntries(['AUDHAT_SCRYPT_N', 'AUDHAT_SCRYPT_R', 'AUDHAT_SCRYPT_P'].map((k) => [k, env[k] ?? tomlValue(text, k)]));
  const production = dbName === PRODUCTION_DB;
  if (production && !argv.includes('--allow-production')) throw new Error(`운영 데이터베이스("${PRODUCTION_DB}")에는 실행하지 않아요. 데모는 --config wrangler.demo.toml, 정말 운영이면 --allow-production을 붙이세요`);
  return { dbName, configArgs: config ? ['-c', config] : [], scryptEnv, production };
}
